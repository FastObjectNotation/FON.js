#[cfg(feature = "web-threads")]
use orx_parallel_wasm_allocator::WasmParallelAllocator;
#[cfg(feature = "web-threads")]
use rayon::prelude::*;
use std::alloc::{alloc, dealloc, Layout};
#[cfg(feature = "web-threads")]
use std::collections::VecDeque;
use std::io::{self, Read, Seek, SeekFrom};
#[cfg(feature = "web-threads")]
use std::mem::MaybeUninit;
#[cfg(feature = "web-threads")]
use std::sync::mpsc::{sync_channel, Receiver};


const BLOCK: usize = 1 << 20;

// Parsing allocates per record. Keep the workers off a single global heap lock.
#[cfg(feature = "web-threads")]
#[global_allocator]
static ALLOCATOR: WasmParallelAllocator = WasmParallelAllocator::new();


#[cfg(feature = "web-threads")]
#[no_mangle]
pub extern "C" fn fon_wasm_thread_count() -> usize {
    rayon::current_num_threads()
}


#[link(wasm_import_module = "fon")]
extern "C" {
    fn read_blob(id: usize, offset: u64, out: *mut u8, len: usize) -> i32;
}


#[link(wasm_import_module = "fon_lifetime")]
extern "C" {
    fn release_blob(id: usize);
}


fn read_range(id: usize, offset: u64, buffer: &mut [u8]) -> io::Result<()> {
    let count: i32 = unsafe { read_blob(id, offset, buffer.as_mut_ptr(), buffer.len()) };
    if count != buffer.len() as i32 {
        return Err(io::Error::other("could not read the requested Blob range"));
    }
    Ok(())
}


// Each worker has its own heap. Growing shared memory a page at a time during
// parsing stalls other workers. Release one larger allocation back to each
// heap for reuse by the parser, with a bounded total for uneven workloads.
#[cfg(feature = "web-threads")]
pub fn prepare_parser(len: usize) {
    let reserve: usize = len.min(256 * BLOCK) / rayon::current_num_threads();
    if reserve >= BLOCK {
        rayon::broadcast(|_| {
            let mut storage: Vec<u8> = Vec::new();
            if storage.try_reserve_exact(reserve).is_ok() {
                std::hint::black_box(storage);
            }
        });
    }
}


/// Fill the caller's WASM input frame directly before deserializing an editable file.
/// The caller must supply an exclusive allocation of at least len bytes.
#[cfg(feature = "web-threads")]
#[no_mangle]
pub unsafe extern "C" fn fon_wasm_read_blob(id: usize, data: *mut u8, len: usize) -> bool {
    let buffer: &mut [MaybeUninit<u8>] = std::slice::from_raw_parts_mut(data.cast(), len);
    buffer.par_chunks_mut(BLOCK).enumerate().all(|(index, part)| {
        let count: i32 = read_blob(id, (index * BLOCK) as u64, part.as_mut_ptr().cast(), part.len());
        count == part.len() as i32
    })
}


/// Aligned storage for JS arguments. Rust-owned results use fon_buffer_free instead.
#[no_mangle]
pub extern "C" fn fon_wasm_alloc(size: usize) -> *mut u8 {
    let Ok(layout) = Layout::from_size_align(size, 8) else {
        return std::ptr::null_mut();
    };
    if size == 0 {
        return std::ptr::null_mut();
    }
    unsafe { alloc(layout) }
}


#[no_mangle]
pub unsafe extern "C" fn fon_wasm_free(data: *mut u8, size: usize) {
    if !data.is_null() {
        dealloc(data, Layout::from_size_align_unchecked(size, 8));
    }
}


/// The worker owns the immutable Blob. Only requested byte ranges enter WASM.
pub struct BlobReader {
    id: usize,
    length: u64,
    position: u64,
    #[cfg(feature = "web-threads")]
    pending: VecDeque<Receiver<io::Result<Vec<u8>>>>,
    #[cfg(feature = "web-threads")]
    scanned: bool,
}


impl BlobReader {
    pub fn new(id: usize, length: u64) -> Self {
        Self {
            id,
            length,
            position: 0,
            #[cfg(feature = "web-threads")]
            pending: VecDeque::new(),
            #[cfg(feature = "web-threads")]
            scanned: false,
        }
    }


    // Keep a bounded window of independent reads in flight during the initial scan.
    // Return blocks in file order and recycle each allocation after consumption.
    #[cfg(feature = "web-threads")]
    fn schedule(&mut self, offset: u64, mut buffer: Vec<u8>) {
        if offset >= self.length {
            return;
        }
        let id: usize = self.id;
        let size: usize = (self.length - offset).min(BLOCK as u64) as usize;
        let (sender, receiver) = sync_channel(1);
        self.pending.push_back(receiver);
        rayon::spawn(move || {
            buffer.resize(size, 0);
            let result: io::Result<Vec<u8>> = read_range(id, offset, &mut buffer).map(|()| buffer);
            let _ = sender.send(result);
        });
    }


    #[cfg(feature = "web-threads")]
    fn read_block(&mut self, target: &mut [u8]) -> io::Result<()> {
        if !self.scanned && self.position <= 3 && target.len() == BLOCK {
            self.scanned = true;
            for index in 0..rayon::current_num_threads().min(4) {
                self.schedule(self.position + (index * BLOCK) as u64, Vec::new());
            }
        }
        let expected: usize = (self.length - self.position).min(BLOCK as u64) as usize;
        if target.len() != expected {
            self.pending.clear();
        }
        let Some(next) = self.pending.pop_front() else {
            return read_range(self.id, self.position, target);
        };
        let bytes: Vec<u8> = next.recv().map_err(|_| io::Error::other("Blob reader stopped"))??;
        target.copy_from_slice(&bytes);
        self.schedule(self.position + ((self.pending.len() + 1) * BLOCK) as u64, bytes);
        Ok(())
    }
}


impl Read for BlobReader {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let remaining: u64 = self.length.saturating_sub(self.position);
        let size: usize = remaining.min(buffer.len() as u64).min(BLOCK as u64) as usize;
        if size == 0 {
            return Ok(0);
        }
        let target: &mut [u8] = &mut buffer[..size];
        #[cfg(feature = "web-threads")]
        self.read_block(target)?;
        #[cfg(not(feature = "web-threads"))]
        read_range(self.id, self.position, target)?;
        self.position += size as u64;
        Ok(size)
    }
}


impl Seek for BlobReader {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        #[cfg(feature = "web-threads")]
        self.pending.clear();
        self.position = match from {
            SeekFrom::Start(offset) => Some(offset),
            SeekFrom::Current(delta) => self.position.checked_add_signed(delta),
            SeekFrom::End(delta) => self.length.checked_add_signed(delta),
        }.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "invalid Blob offset"))?;
        Ok(self.position)
    }
}


impl Drop for BlobReader {
    fn drop(&mut self) {
        unsafe { release_blob(self.id) }
    }
}

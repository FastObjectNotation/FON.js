use std::alloc::{alloc, dealloc, Layout};
use std::io::{self, Read, Seek, SeekFrom};


#[link(wasm_import_module = "fon")]
extern "C" {
    fn read_blob(id: usize, offset: u64, out: *mut u8, len: usize) -> i32;
    fn release_blob(id: usize);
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
}


impl BlobReader {
    pub fn new(id: usize, length: u64) -> Self {
        Self { id, length, position: 0 }
    }
}


impl Read for BlobReader {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let remaining: u64 = self.length.saturating_sub(self.position);
        let size: usize = remaining.min(buffer.len() as u64).min(1024 * 1024) as usize;
        if size == 0 {
            return Ok(0);
        }
        let count: i32 = unsafe { read_blob(self.id, self.position, buffer.as_mut_ptr(), size) };
        if count != size as i32 {
            return Err(io::Error::other("could not read the requested Blob range"));
        }
        self.position += size as u64;
        Ok(size)
    }
}


impl Seek for BlobReader {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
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

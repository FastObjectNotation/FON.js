//! The native boundary owns query results so no pointer into a borrowed dump
//! or a read buffer can escape into a managed language.

use std::ffi::c_void;
use std::fs::File;
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::ops::Range;

use fon::{DeserializeOptions, FonCollection, FonValue, IndexedFile, RecordIndex, Select, Selection};

use crate::collection::collection_ref;
use crate::config::deserialize_options;
use crate::dump::{dump_mut, dump_ref};
use crate::error::{
    finish, handle_or_report, invalid, slice_arg, str_arg, to_i64, write_out, write_sized,
    Failure, FonError, FON_ERROR_FILE_NOT_FOUND, FON_ERROR_NOT_FOUND,
};


struct Rows {
    ids: Vec<u64>,
    values: Vec<Option<FonCollection>>,
}


trait ReadSeek: Read + Seek + Send {
}


impl<T: Read + Seek + Send> ReadSeek for T {
}


type Source = Box<dyn ReadSeek>;

include!("../fon-rust/ffi/lazy.rs");


struct Indexed {
    file: Option<IndexedFile<Source>>,
    detached: Option<RecordIndex>,
    length: u64,
    options: DeserializeOptions,
}


impl Indexed {
    fn file(&mut self) -> Result<&mut IndexedFile<Source>, Failure> {
        self.file.as_mut().ok_or_else(|| invalid("source is detached"))
    }


    fn index(&self) -> Result<&RecordIndex, Failure> {
        self.file.as_ref().map(IndexedFile::index).or(self.detached.as_ref())
            .ok_or_else(|| invalid("index is unavailable"))
    }
}


fn owned<T>(value: T) -> *mut c_void {
    Box::into_raw(Box::new(value)).cast()
}


unsafe fn release<T>(handle: *mut c_void) {
    if !handle.is_null() {
        drop(Box::from_raw(handle.cast::<T>()));
    }
}


unsafe fn query_ref<'a>(handle: *mut c_void) -> Result<&'a Select, Failure> {
    handle.cast::<Select>().as_ref().ok_or_else(|| invalid("query is null"))
}


unsafe fn rows_ref<'a>(handle: *mut c_void) -> Result<&'a Rows, Failure> {
    handle.cast::<Rows>().as_ref().ok_or_else(|| invalid("rows is null"))
}


unsafe fn indexed_mut<'a>(handle: *mut c_void) -> Result<&'a mut Indexed, Failure> {
    handle.cast::<Indexed>().as_mut().ok_or_else(|| invalid("indexed file is null"))
}


unsafe fn index_ref<'a>(handle: *mut c_void) -> Result<&'a RecordIndex, Failure> {
    handle.cast::<Indexed>().as_ref().ok_or_else(|| invalid("indexed file is null"))?.index()
}


fn missing() -> Failure {
    Failure::new(FON_ERROR_NOT_FOUND, "record not found")
}


#[no_mangle]
pub extern "C" fn fon_select_parse(sql: *const u8, len: i64, error: *mut FonError) -> *mut c_void {
    let result: Result<*mut c_void, Failure> = unsafe {
        str_arg(sql, len).and_then(|text| Ok(owned(Select::parse(text)?)))
    };
    unsafe {
        handle_or_report(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_select_free(query: *mut c_void) {
    unsafe {
        release::<Select>(query)
    }
}


#[no_mangle]
pub extern "C" fn fon_select_matches(
    query: *mut c_void,
    collection: *mut c_void,
    matched: *mut i32,
    error: *mut FonError
) -> i32 {
    let result: Result<(), Failure> = unsafe {
        query_ref(query).and_then(|select| {
            write_out(matched, i32::from(select.matches(collection_ref(collection)?)))
        })
    };
    unsafe {
        finish(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_dump_select(
    dump: *mut c_void,
    query: *mut c_void,
    max_threads: i32,
    ids_only: i32,
    error: *mut FonError
) -> *mut c_void {
    let result: Result<*mut c_void, Failure> = unsafe {
        query_ref(query).and_then(|select| {
            let selection: Selection<'_> = select.run(dump_ref(dump)?, max_threads);
            let values: Vec<Option<FonCollection>> = if ids_only == 0 {
                selection.rows().map(|row| Some(row.to_collection())).collect()
            } else {
                Vec::new()
            };
            Ok(owned(Rows { ids: selection.into_ids(), values }))
        })
    };
    unsafe {
        handle_or_report(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_dump_execute(
    dump: *mut c_void,
    sql: *const u8,
    len: i64,
    max_threads: i32,
    affected: *mut i64,
    error: *mut FonError
) -> i32 {
    let result: Result<(), Failure> = unsafe {
        dump_mut(dump).and_then(|records| {
            if affected.is_null() {
                return Err(invalid("affected is null"));
            }
            let count: usize = records.execute(str_arg(sql, len)?, max_threads)?;
            write_out(affected, to_i64(count))
        })
    };
    unsafe {
        finish(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_rows_free(rows: *mut c_void) {
    unsafe {
        release::<Rows>(rows)
    }
}


#[no_mangle]
pub extern "C" fn fon_rows_size(rows: *mut c_void) -> i64 {
    unsafe {
        rows_ref(rows).map_or(0, |result| to_i64(result.ids.len()))
    }
}


#[no_mangle]
pub extern "C" fn fon_rows_ids(
    rows: *mut c_void,
    buffer: *mut u64,
    capacity: i64,
    actual: *mut i64,
    error: *mut FonError
) -> i32 {
    let result: Result<(), Failure> = unsafe {
        rows_ref(rows).and_then(|set| write_sized(&set.ids, buffer, capacity, actual))
    };
    unsafe {
        finish(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_rows_take(rows: *mut c_void, position: i64, error: *mut FonError) -> *mut c_void {
    let result: Result<*mut c_void, Failure> = unsafe {
        rows.cast::<Rows>().as_mut().ok_or_else(|| invalid("rows is null")).and_then(|set| {
            usize::try_from(position).ok().and_then(|i| set.values.get_mut(i))
                .and_then(Option::take).map(owned).ok_or_else(missing)
        })
    };
    unsafe {
        handle_or_report(error, result)
    }
}


unsafe fn source_arg(data: *const u8, len: i64, is_path: i32) -> Result<(Source, u64), Failure> {
    #[cfg(target_arch = "wasm32")]
    if is_path == 2 {
        let length: u64 = u64::try_from(len).map_err(|_| invalid("invalid Blob length"))?;
        return Ok((Box::new(crate::wasm::BlobReader::new(data as usize, length)), length));
    }
    if is_path == 0 {
        let bytes: &[u8] = slice_arg(data, len)?;
        return Ok((Box::new(Cursor::new(bytes.to_vec())), bytes.len() as u64));
    }
    let path: &str = str_arg(data, len)?;
    let mut file: File = File::open(path)
        .map_err(|e| Failure::new(FON_ERROR_FILE_NOT_FOUND, format!("Cannot open '{path}': {e}")))?;
    let length: u64 = file.seek(SeekFrom::End(0))
        .map_err(|e| Failure::new(FON_ERROR_FILE_NOT_FOUND, e.to_string()))?;
    Ok((Box::new(file), length))
}


#[no_mangle]
pub extern "C" fn fon_indexed_open(
    source: *const u8,
    len: i64,
    is_path: i32,
    fields: *const u8,
    fields_len: i64,
    error: *mut FonError
) -> *mut c_void {
    let result: Result<*mut c_void, Failure> = unsafe {
        str_arg(fields, fields_len).and_then(|names| {
            let mut keys: Vec<&str> = Vec::new();
            if !names.is_empty() {
                for name in names.split('\n') {
                    if name.is_empty() || name.contains('\r') {
                        return Err(invalid("invalid index field name"));
                    }
                    keys.push(name);
                }
            }
            let (reader, length): (Source, u64) = source_arg(source, len, is_path)?;
            let options: DeserializeOptions = deserialize_options();
            let file: IndexedFile<Source> = IndexedFile::from_reader(reader, &keys, &options)?;
            Ok(owned(Indexed { file: Some(file), detached: None, length, options }))
        })
    };
    unsafe {
        handle_or_report(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_free(indexed: *mut c_void) {
    unsafe {
        release::<Indexed>(indexed)
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_size(indexed: *mut c_void) -> i64 {
    unsafe {
        index_ref(indexed).map_or(0, |index| to_i64(index.len()))
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_get(indexed: *mut c_void, id: u64, error: *mut FonError) -> *mut c_void {
    let result: Result<*mut c_void, Failure> = unsafe {
        indexed_mut(indexed).and_then(|handle| handle.file()?.get(id)?.map(owned).ok_or_else(missing))
    };
    unsafe {
        handle_or_report(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_select(
    indexed: *mut c_void,
    query: *mut c_void,
    max_threads: i32,
    error: *mut FonError
) -> *mut c_void {
    let result: Result<*mut c_void, Failure> = unsafe {
        indexed_mut(indexed).and_then(|handle| {
            let matches: Vec<(u64, FonCollection)> = handle.file()?.run_select(query_ref(query)?, max_threads)?;
            let (ids, values): (Vec<u64>, Vec<Option<FonCollection>>) =
                matches.into_iter().map(|(id, row)| (id, Some(row))).unzip();
            Ok(owned(Rows { ids, values }))
        })
    };
    unsafe {
        handle_or_report(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_execute(
    indexed: *mut c_void,
    text: *const u8,
    len: i64,
    is_field: i32,
    error: *mut FonError
) -> i32 {
    let result: Result<(), Failure> = unsafe {
        indexed_mut(indexed).and_then(|handle| {
            let sql: &str = str_arg(text, len)?;
            if is_field == 0 {
                handle.file()?.execute(sql)?;
            } else {
                handle.file()?.create_index(sql)?;
            }
            Ok(())
        })
    };
    unsafe {
        finish(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_range(
    indexed: *mut c_void,
    id: u64,
    start: *mut u64,
    end: *mut u64,
    error: *mut FonError
) -> i32 {
    let result: Result<(), Failure> = unsafe {
        index_ref(indexed).and_then(|index| {
            let range: Range<u64> = index.byte_range(id).ok_or_else(missing)?;
            write_out(start, range.start)?;
            write_out(end, range.end)
        })
    };
    unsafe {
        finish(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_lookup(
    indexed: *mut c_void,
    field: *const u8,
    len: i64,
    probe: *mut c_void,
    buffer: *mut u64,
    capacity: i64,
    actual: *mut i64,
    error: *mut FonError
) -> i32 {
    let result: Result<(), Failure> = unsafe {
        index_ref(indexed).and_then(|index| {
            let value: &FonValue = collection_ref(probe)?.get("value")
                .ok_or_else(|| invalid("missing lookup value"))?;
            let ids: &[u64] = index.lookup(str_arg(field, len)?, value)
                .ok_or_else(|| Failure::new(FON_ERROR_NOT_FOUND, "no usable index"))?;
            write_sized(ids, buffer, capacity, actual)
        })
    };
    unsafe {
        finish(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_detach(indexed: *mut c_void, error: *mut FonError) -> i32 {
    let result: Result<(), Failure> = unsafe {
        indexed_mut(indexed).and_then(|handle| {
            let file: IndexedFile<Source> = handle.file.take().ok_or_else(|| invalid("source is detached"))?;
            handle.detached = Some(file.into_parts().1);
            Ok(())
        })
    };
    unsafe {
        finish(error, result)
    }
}


#[no_mangle]
pub extern "C" fn fon_indexed_rebind(
    indexed: *mut c_void,
    source: *const u8,
    len: i64,
    is_path: i32,
    error: *mut FonError
) -> i32 {
    let result: Result<(), Failure> = unsafe {
        indexed_mut(indexed).and_then(|handle| {
            if handle.file.is_some() {
                return Err(invalid("detach the current source before rebinding"));
            }
            let (mut reader, length): (Source, u64) = source_arg(source, len, is_path)?;
            if length != handle.length {
                return Err(invalid("source length does not match the index"));
            }
            handle.index()?.verify(&mut reader)?;
            let index: RecordIndex = handle.detached.take().ok_or_else(|| invalid("index is unavailable"))?;
            handle.file = Some(IndexedFile::from_trusted_index(reader, index, &handle.options)?);
            Ok(())
        })
    };
    unsafe {
        finish(error, result)
    }
}

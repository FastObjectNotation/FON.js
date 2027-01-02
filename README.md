# FON for JavaScript and TypeScript

[![CI](https://github.com/FastObjectNotation/FON.js/actions/workflows/ci.yml/badge.svg)](https://github.com/FastObjectNotation/FON.js/actions/workflows/ci.yml)

Fast Object Notation (FON) is a text format for typed records. Each line is one record, and each
field uses `key=type:value`. A file can contain different kinds of records.

```text
id=i:42,name=s:"Ada",active=b:1
id=i:43,name=s:"Lin",active=b:0
```

Here `i` means a 32-bit integer, `s` a string, and `b` a boolean. FON also
supports other numeric types, nested records, arrays and binary data encoded
as Z85. Separate lines let Git merge edits to different records.

## Install

```sh
npm install fastobjectnotation
```

The package includes TypeScript declarations. Node.js 20.10+ loads a native
library on Windows x64, Linux x64 and macOS ARM64. Browser builds use the
same Rust core compiled to WebAssembly.

## Read and write a record

```js
import { FonCollection } from 'fastobjectnotation';


const record = FonCollection.deserialize('id=i:42,name=s:"Ada",active=b:1');
try {
    console.log(record.getString('name'));
    record.setBool('active', false);
    console.log(record.serialize());
} finally {
    record.free();
}
```

Use `FonDump.fromBytes(data)` to load an editable dump or
`FonIndexedFile.fromBytes(data, ['id'])` for selective reads. For large
browser files, `FonWorker.open(file)` builds the index off the UI thread and
can use multiple threads on cross-origin isolated pages.

Use `FonLazyFile.open(path)` in Node.js or `FonWorker.open(file, { mode: 'lazy' })`
in the browser to leave RAW fields on disk after an initial scan.
[Deferred fields](https://github.com/FastObjectNotation/FON.js/blob/master/guide/queries.md#deferred-fields)
can also be selected by name or size. Load them on demand and save edits
without loading the remaining values into memory.

## Documentation

- [Browser files, WebAssembly and workers](https://github.com/FastObjectNotation/FON.js/blob/master/guide/browser.md)
- [Reading, writing and editing records](https://github.com/FastObjectNotation/FON.js/blob/master/guide/records.md)
- [Queries and indexed reads](https://github.com/FastObjectNotation/FON.js/blob/master/guide/queries.md)
- [Format, API and build instructions](https://github.com/FastObjectNotation/FON.js/blob/master/guide/reference.md)

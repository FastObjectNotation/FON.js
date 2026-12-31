<img align="right" src="https://raw.githubusercontent.com/FastObjectNotation/.github/main/profile/icon.png" width="72" height="72" alt="FON">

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

The package includes TypeScript declarations and native libraries for
Windows x64, Linux x64 and macOS ARM64. Use Node.js 20.10 or later.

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

Use `FonDump.deserializeFromFile(path)` to load and edit a whole file.
For selective reads, `FonIndexedFile.open(path, ['id'])` builds an in-memory
index and leaves the file unchanged.

## Documentation

- [Reading, writing and editing records](https://github.com/FastObjectNotation/FON.js/blob/master/guide/records.md)
- [Queries and indexed reads](https://github.com/FastObjectNotation/FON.js/blob/master/guide/queries.md)
- [Format, API and build instructions](https://github.com/FastObjectNotation/FON.js/blob/master/guide/reference.md)

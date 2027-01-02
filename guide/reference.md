# FON reference for JavaScript and TypeScript

## Format

Each line is one record: a comma-separated list of `key=type:value` pairs. A
`.fon` file is a sequence of records, indexed by line number (0-based), so an
empty line is an empty record.

Parsing is strict: malformed text is an error, never a guess. An integer with
trailing characters, a bool other than `0` or `1`, a missing, doubled or
trailing comma, a repeated key and an unknown escape are all rejected, and an
error in a dump names the line (`line 12: ...`).

Values are stored as given or not at all: a string or key with a lone
surrogate and a bool that is not `true` or `false` throw `TypeError`, and a
finite number outside the 32-bit float range throws `RangeError`.

```
name=s:"John",age=i:30,balance=d:1234.56
scores=i:[95,87,92],tags=s:["admin","user"]
user=o:{id=i:42,name=s:"Bob",addr=o:{city=s:"NY",zip=i:10001}}
items=o:[{id=i:1,qty=i:5},{id=i:2,qty=i:3}]
blob=r:"0rJua"
```

### Type codes

| Code | JavaScript type | Example                      |
|------|-----------------|------------------------------|
| `e`  | `number`        | `count=e:255`                |
| `t`  | `number`        | `year=t:2024`                |
| `i`  | `number`        | `id=i:42`                    |
| `u`  | `number`        | `flags=u:12345`              |
| `l`  | `bigint`        | `ts=l:1700000000`            |
| `g`  | `bigint`        | `big=g:18446744073709551615` |
| `f`  | `number`        | `ratio=f:3.14`               |
| `d`  | `number`        | `pi=d:3.141592653589793`     |
| `s`  | `string`        | `name=s:"Hello"`             |
| `b`  | `boolean`       | `active=b:1`                 |
| `r`  | `Uint8Array`    | `data=r:"0rJua"`             |
| `o`  | `FonCollection` | `user=o:{id=i:1}`            |

Every primitive and string type also has an array form (`xs=i:[1,2,3]`), and `o`
supports both nested objects (`{...}`) and arrays of objects (`[{...},{...}]`).
Strings are double-quoted. The characters `"` and `\` and control characters are
escaped: `\n \r \t \b \f \" \\`, and other control characters as `\uXXXX`.

## Install

```bash
npm install fastobjectnotation
```

The package includes the native library for Windows x64, Linux x64 and macOS arm64.
For other Node.js platforms, see [Build and test](#build-and-test).
For the WebAssembly build, see [Browser files and workers](browser.md).

## API

### FonCollection

Each kind has `add<Kind>`, `set<Kind>` and `get<Kind>` methods. `add` requires the key to be absent,
`set` adds or replaces the field, and `get` is a typed read. `add` and `set` return the collection, so
calls can be chained. `Long` and `ULong` accept `bigint` or `number` and return `bigint`; `Raw` accepts a
`Uint8Array` and returns a `Uint8Array` in browsers or a `Buffer` in Node.js.

| Kind            | add                          | set                          | get                          |
|-----------------|------------------------------|------------------------------|------------------------------|
| Byte            | `addByte(key, value)`        | `setByte(key, value)`        | `getByte(key)`               |
| Short           | `addShort(key, value)`       | `setShort(key, value)`       | `getShort(key)`              |
| Int             | `addInt(key, value)`         | `setInt(key, value)`         | `getInt(key)`                |
| UInt            | `addUInt(key, value)`        | `setUInt(key, value)`        | `getUInt(key)`               |
| Long            | `addLong(key, value)`        | `setLong(key, value)`        | `getLong(key)`               |
| ULong           | `addULong(key, value)`       | `setULong(key, value)`       | `getULong(key)`              |
| Float           | `addFloat(key, value)`       | `setFloat(key, value)`       | `getFloat(key)`              |
| Double          | `addDouble(key, value)`      | `setDouble(key, value)`      | `getDouble(key)`             |
| Bool            | `addBool(key, value)`        | `setBool(key, value)`        | `getBool(key)`               |
| String          | `addString(key, value)`      | `setString(key, value)`      | `getString(key)`             |
| Raw             | `addRaw(key, bytes)`         | `setRaw(key, bytes)`         | `getRaw(key)`                |
| ByteArray       | `addByteArray(key, values)`  | `setByteArray(key, values)`  | `getByteArray(key)`          |
| ShortArray      | `addShortArray(key, values)` | `setShortArray(key, values)` | `getShortArray(key)`         |
| IntArray        | `addIntArray(key, values)`   | `setIntArray(key, values)`   | `getIntArray(key)`           |
| UIntArray       | `addUIntArray(key, values)`  | `setUIntArray(key, values)`  | `getUIntArray(key)`          |
| LongArray       | `addLongArray(key, values)`  | `setLongArray(key, values)`  | `getLongArray(key)`          |
| ULongArray      | `addULongArray(key, values)` | `setULongArray(key, values)` | `getULongArray(key)`         |
| FloatArray      | `addFloatArray(key, values)` | `setFloatArray(key, values)` | `getFloatArray(key)`         |
| DoubleArray     | `addDoubleArray(key, values)`| `setDoubleArray(key, values)`| `getDoubleArray(key)`        |
| BoolArray       | `addBoolArray(key, values)`  | `setBoolArray(key, values)`  | `getBoolArray(key)`          |
| StringArray     | `addStringArray(key, values)`| `setStringArray(key, values)`| `getStringArray(key)`        |
| Collection      | `addCollection(key, child)`  | `setCollection(key, child)`  | `getCollection(key)` (view)  |
| CollectionArray | `addCollectionArray(key, children)` | `setCollectionArray(key, children)` | `getCollectionArray(key)` (views) |

Other members:

| Member                           | Description |
|----------------------------------|-------------|
| `new FonCollection()`            | Creates an empty owned collection. |
| `FonCollection.deserialize(line)`| Parses one line into a new owned collection. |
| `size`                           | Number of fields. |
| `disposed`                       | `true` after `free()` or a transfer. |
| `has(key)`                       | `true` when the key is present. |
| `remove(key)`                    | Removes a field; returns `true` if it existed. |
| `kind(key)`                      | `{ type, array }`, where `type` is a name such as `int` or `string`; `null` when the key is absent. |
| `keys()`                         | Keys in insertion order. |
| `get(key)`                       | Dynamic typed read, chosen by the field's kind; throws `NOT_FOUND` when the key is absent. |
| `clone()`                        | Independent owned deep copy. |
| `serialize()`                    | The collection as one FON line. |
| `free()`                         | Releases an owned collection; does nothing on a view. |
| `assertAlive()`                  | Throws if the object cannot be used. |

### FonDump

| Member                                    | Description |
|-------------------------------------------|-------------|
| `new FonDump()`                           | Creates an empty owned dump. |
| `FonDump.deserialize(text, maxThreads)`   | Parses a multi-line FON string into a new owned dump. |
| `FonDump.fromBytes(data, maxThreads)`     | Parses a UTF-8 `Uint8Array` into an editable dump. |
| `FonDump.deserializeFromFile(path, maxThreads)` | Reads a dump from a file in Node.js. |
| `size`                                    | Number of live records. |
| `disposed`                                | `true` after `free()`. |
| `add(id, col)`                            | Adds a record; `ALREADY_EXISTS` if the id is present. Takes ownership of `col`. |
| `set(id, col)`                            | Adds or replaces a record. Takes ownership of `col`. |
| `replace(id, col)`                        | Replaces an existing record; `NOT_FOUND` if the id is absent. Takes ownership of `col`. |
| `remove(id)`                              | Removes a record; returns `true` if it existed. |
| `removeMany(ids)`                         | Removes several records; returns how many were removed. |
| `has(id)`                                 | `true` when the id is present. |
| `ids()`                                   | Live ids in ascending order. Ids above `Number.MAX_SAFE_INTEGER` are returned as `bigint`. |
| `select(query, maxThreads?)`              | Ordered pairs of IDs and owned projections. |
| `selectIds(query, maxThreads?)`           | Only matching IDs in query order. |
| `execute(sql, maxThreads?)`               | Apply an UPDATE or DELETE in memory. |
| `get(id)`                                 | Record view, or `null` when the id is absent. |
| `entries()` / `[Symbol.iterator]()`       | `[id, view]` pairs in ascending id order. |
| `serialize(maxThreads?)`                  | The whole dump as a multi-line string. `0` uses all cores. |
| `serializeToFile(path, maxThreads)`       | Writes the whole dump to a file in Node.js. |
| `free()`                                  | Releases the dump and invalidates its views. |
| `assertAlive()`                           | Throws if the dump was freed. |

### Module functions and exports

| Name                                             | Description |
|--------------------------------------------------|-------------|
| `nativeVersion()`                                | Version of the native library, e.g. `"0.8.0"`. |
| `setRawUnpack(value)`                            | Decodes raw blobs while parsing. Process-wide; off by default. |
| `setMaxDepth(depth)`                             | Maximum nesting depth while parsing. Process-wide; default 64, minimum 1, at most 128. |
| `deserializeDumpFromFile(path, maxThreads)`      | Same as `FonDump.deserializeFromFile`. |
| `FonError`                                       | Error with a `code` property; see Memory and lifetime for the codes. |

### FonLazyFile

[Examples and load policies](queries.md#deferred-fields) cover staged loading
and editing. Opening scans the entire source once. Only selected top-level
values are deferred. Each array or nested object is a single value.

| Operation | Behavior |
| --- | --- |
| `FonLazyFile.open(path)` | Defers RAW by default. Select by type, name or encoded size. |
| `get(id)` | Returns an independent snapshot of loaded fields. |
| `fields(id)` | Reports original byte ranges and types, plus loaded and dirty flags. |
| `load(id, key)` | Reads one field on demand and returns a one-field snapshot. |
| `unload(id, key)` | Releases a clean value. Existing snapshots remain valid. |
| `preload({ maxBytes: n })` | Loads matching deferred fields up to a per-value size limit and returns the count. |
| `update(id, changes)` | Replaces existing fields in memory. |
| `verify()` | Checks all source bytes against the original checksum. |
| `saveNew(path)` | Streams the complete document to a new path, preserving untouched bytes. |
| `serialize()` | Materializes the complete output in memory. |

Set `types` to an empty string to select only by field name or size.
`aboveBytes` defers values strictly above the threshold, including quotes or
brackets in the byte count. The application chooses when to preload.
Keep the source unchanged. Rebinding a detached record index now checks the
length and checksum before reusing offsets.

Call `free()` on owned collections and the file. Inspect `FonError.code` for
`SOURCE_UNAVAILABLE`, `SOURCE_MODIFIED` or `DATA_CORRUPTED`. In a browser,
[open a worker](browser.md#deferred-fields) with `{ mode: 'lazy' }` to read a
`File` or `Blob`. Path-based methods require Node.js.

## Build and test

Requires a stable Rust toolchain and Node.js 20.10 or later.

```bash
git submodule update --init --recursive
cargo build --release --manifest-path native/Cargo.toml
npm install
npm test
```

The native library is written to `native/target/release/`: `fon_native.dll` on
Windows, `libfon_native.so` on Linux, or `libfon_native.dylib` on macOS. The
package loads it from there, and `npm test` runs the test suite against that build.

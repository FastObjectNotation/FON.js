# Queries and indexed reads in JavaScript and TypeScript

An indexed source scans the input once and keeps record offsets and requested
scalar indexes in memory. Put grouping keys such as `groupId` before large binary fields
and specify them at open time. Equality and `IN` can then narrow the records read.
Projection skips unrequested values. Use a full parse to validate every field.
The library opens paths read-only and writes no index or cache files.

```js
import { FonDump, FonIndexedFile, FonSelect } from 'fastobjectnotation';


const data = Buffer.from('groupId=i:1,score=i:10\ngroupId=i:37,score=i:80\n');
const query = FonSelect.parse('SELECT score WHERE groupId = 37 ORDER BY score DESC LIMIT 10');
const records = FonIndexedFile.fromBytes(data, ['groupId']);
const dump = FonDump.deserialize(data.toString());
try {
    console.log(records.lookup('groupId', 37));
    for (const [id, record] of records.select(query)) {
        console.log(id, record.getInt('score'));
        record.free();
    }
    console.log(query.matches(dump.get(1)), dump.selectIds(query));
    dump.execute('UPDATE SET score = score + 10 WHERE groupId = 37');
    dump.execute('DELETE WHERE groupId = 1');
} finally {
    dump.free();
    records.free();
    query.free();
}
```

Use `FonIndexedFile.open(path, ['groupId', 'category'])` for a file on disk.
`fromBytes` stores a copy. `records.size` gives the record count.
`get(id)` returns an owned record and `byteRange(id)` returns the start and
exclusive end including the line ending. Both return `null` for an absent ID.
`lookup(field, value)` returns `null` without a usable index and `[]` for no matches.
Use `bigint` for integers above the safe range.
`createIndex('category')` and `execute('CREATE INDEX ON category')` add an index by scanning again.

Use `detach()` to release the source and keep offsets and lookups. Call
`rebindFile(path)` or `rebindBytes(data)` only with identical data. The library checks
the length and reads the source to verify its checksum. Rebuild the index if any bytes changed.

Both `select(query, maxThreads = 0)` methods accept SQL or a reusable `FonSelect`.
Each result is an array of original IDs paired with independently owned collections.
For an in-memory dump, `selectIds` avoids copying field values.
Use `free()` or `Symbol.dispose` to release resources.

Queries support comparisons, `AND`, `OR`, `IN`, inclusive `BETWEEN`, `EXISTS`,
`ORDER BY` and `LIMIT`. A projected path such as `meta.rank` becomes a literal key
in the result. Missing fields are omitted. Use `SELECT *` for full records.
`UPDATE` and `DELETE` require `WHERE` and return the affected count. A failed
arithmetic update leaves the original values intact.

## Deferred fields

Use `FonLazyFile` to open a document while leaving selected values on disk.
Opening scans all bytes once and keeps an in-memory directory of top-level
fields. A byte-array source is copied in full. Use a file path for bounded
input buffering. No index or cache files are created.

```ts
import { FonCollection, FonLazyFile } from 'fastobjectnotation';


using file = FonLazyFile.open('records.fon', { fields: ['history'], aboveBytes: 1_048_576 });
using first = file.get(0);
const loaded: number = file.preload({ maxBytes: 65_536 });
using payload = file.load(0, 'payload');
file.unload(0, 'payload');
using changes = FonCollection.deserialize('score=i:42');
file.update(0, changes);
file.saveNew('updated.fon');
```

This example uses Node.js and explicit resource management. In runtimes without
`using`, call `free()` on each returned collection and the file in a `finally`
block. For asynchronous browser use, see [worker mode](browser.md#deferred-fields).

The opening policy defers RAW by default. A matching type letter, a named
field or a size above the limit defers that field. Use an empty type string
to select by name or size alone. Arrays and nested objects load as a unit.
Sizes count encoded bytes, including quotes and brackets.

Preloading selects remaining fields by type or name, then applies the
inclusive size limit to each value. Omit both filters to select all types.
Call it again without a size limit to finish loading. Earlier successful
batches remain available if a later batch fails.

Use `fields` to inspect original offsets, sizes, types and current load
and edit flags. `get` returns a snapshot of loaded fields. Loading one field
returns a separate one-field snapshot. `update` replaces existing top-level
fields. Edited fields cannot be unloaded.

Keep the source unchanged. Range reads check file metadata and the selected
bytes. `verify` checks the full source checksum. A checksum detects changes
since opening. It cannot validate a payload that was already malformed.
Decoding errors may surface only on load. Reopen after a checkout or merge.

Use `saveNew` to stream the complete document to a new path. Unchanged bytes
are copied directly, including deferred values. Existing paths are refused.
Serializing the full document into memory allocates the complete output.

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
length alone. Rebuild the index after a save, checkout or merge.

Both `select(query, maxThreads = 0)` methods accept SQL or a reusable `FonSelect`.
Each result is an array of original IDs paired with independently owned collections.
For an in-memory dump, `selectIds` avoids copying field values.
Use `free()` or `Symbol.dispose` to release resources.

Queries support comparisons, `AND`, `OR`, `IN`, inclusive `BETWEEN`, `EXISTS`,
`ORDER BY` and `LIMIT`. A projected path such as `meta.rank` becomes a literal key
in the result. Missing fields are omitted. Use `SELECT *` for full records.
`UPDATE` and `DELETE` require `WHERE` and return the affected count. A failed
arithmetic update leaves the original values intact.

# Records in JavaScript and TypeScript

## A single record

```js
import { FonCollection, nativeVersion } from 'fastobjectnotation';

console.log(nativeVersion()); // e.g. "0.7.0"

const col = new FonCollection();
col.addInt('id', 42)
   .addString('name', 'Test Item')
   .addDouble('price', 99.99)
   .addBool('active', true)
   .addLong('timestamp', 1700000000n);

const line = col.serialize();
// id=i:42,name=s:"Test Item",price=d:99.99,active=b:1,timestamp=l:1700000000

const parsed = FonCollection.deserialize(line);
console.log(parsed.getInt('id'));         // 42
console.log(parsed.getString('name'));    // "Test Item"
console.log(parsed.getDouble('price'));   // 99.99
console.log(parsed.getBool('active'));    // true
console.log(parsed.getLong('timestamp')); // 1700000000n (bigint)

col.free();
parsed.free();
```

## Many records

```js
import { FonCollection, FonDump } from 'fastobjectnotation';

const dump = new FonDump();

for (let i = 0; i < 1000; i++) {
    dump.add(i, new FonCollection().addInt('id', i).addString('text', `row ${i}`));
}

const text = dump.serialize(); // one line per record; 0 uses all cores

const loaded = FonDump.deserialize(text);
console.log(loaded.size); // 1000

const row5 = loaded.get(5); // view: do not call free() on it
console.log(row5.getString('text')); // "row 5"

dump.free();
loaded.free();
```

## Nested objects and arrays of objects

```js
import { FonCollection } from 'fastobjectnotation';

const order = new FonCollection()
    .addInt('id', 7)
    .addCollection('customer', new FonCollection().addString('name', 'Bob').addString('city', 'NY'))
    .addCollectionArray('items', [
        new FonCollection().addInt('sku', 1).addInt('qty', 5),
        new FonCollection().addInt('sku', 2).addInt('qty', 3),
    ]);

const line = order.serialize();
// id=i:7,customer=o:{name=s:"Bob",city=s:"NY"},items=o:[{sku=i:1,qty=i:5},{sku=i:2,qty=i:3}]

const parsed = FonCollection.deserialize(line);

const customer = parsed.getCollection('customer'); // nested view
console.log(customer.getString('name')); // "Bob"

for (const item of parsed.getCollectionArray('items')) {
    console.log(item.getInt('sku'), item.getInt('qty'));
}

order.free();
parsed.free();
```

## Editing records

Fields: `set` replaces a field (or adds it when absent), `add` requires the key to be
absent, and `remove` returns whether the key existed.

```js
import { FonCollection } from 'fastobjectnotation';

const col = FonCollection.deserialize('name=s:"Ann",age=i:30');

col.setInt('age', 31);           // replaces the field
col.addBool('active', true);     // throws ALREADY_EXISTS if the key is present

console.log(col.remove('name')); // true
console.log(col.keys());         // ['age', 'active']
console.log(col.serialize());    // age=i:31,active=b:1

col.free();
```

Keys may not contain `=`, `"`, `{`, `}`, `[`, `]`, CR or LF; such a key raises
`INVALID_ARGUMENT`.

Records: `add` requires the id to be absent, `set` adds or replaces, `replace`
requires the id to exist (`NOT_FOUND` otherwise), `remove` returns whether the id
existed, and `removeMany` returns how many records were removed.

```js
import { FonCollection, FonDump } from 'fastobjectnotation';

const dump = new FonDump();
dump.add(10, new FonCollection().addString('name', 'a'));
dump.add(20, new FonCollection().addString('name', 'b'));
dump.add(30, new FonCollection().addString('name', 'c'));

dump.set(20, new FonCollection().addString('name', 'B'));
dump.replace(10, new FonCollection().addString('name', 'A'));

console.log(dump.remove(30));    // true
console.log(dump.removeMany([10, 99])); // 1: absent and duplicate ids are ignored
console.log(dump.ids());         // [20]

const rec = dump.get(20);        // record view
rec.setString('name', 'B2');     // a record view stays valid through its own edits
rec.setInt('count', 2);

console.log(dump.serialize());   // name=s:"B2",count=i:2 (ids are renumbered from 0 on save)

dump.free();
```

Ids are stable in memory. Serialization writes the records in ascending id order,
so the saved text numbers them 0 to n-1.

## Binary data and parse options

```js
import { FonCollection, setRawUnpack, setMaxDepth } from 'fastobjectnotation';

const col = new FonCollection().addRaw('blob', new Uint8Array([1, 2, 3, 4]));
const line = col.serialize(); // blob=r:"0rJua"

const parsed = FonCollection.deserialize(line);
console.log(parsed.getRaw('blob')); // <Buffer 01 02 03 04>

setRawUnpack(true); // decode blobs while parsing (default: decoded when read)
setMaxDepth(128);   // nesting limit while parsing (default 64, minimum 1, at most 128)

col.free();
parsed.free();
```

Both settings are process-wide.

## Memory and lifetime

- **Owned objects** are created by `new FonCollection()`, `new FonDump()`,
  `clone()`, `FonCollection.deserialize()`, `FonDump.deserialize()` and
  `deserializeDumpFromFile()`. Release them with `free()` (or `[Symbol.dispose]()`).
  An owned object that is garbage collected without `free()` is released by a
  finalizer, but do not rely on that for timely release.
- **Views** are returned by `dump.get(id)`, dump iteration (`entries()`, `for...of`),
  `getCollection()`, `getCollectionArray()`, and `get()` for object fields. A view
  never owns memory: `free()` on it does nothing, and it cannot be stored in another
  collection or dump. A view keeps its owner (the dump or the root collection) alive,
  so it stays readable after every other reference to the owner is gone.
- **Stale views.** A view throws `FonError` with code `STALE_VIEW` when the data it
  refers to has changed:
  - A record view goes stale when its record is removed or replaced. Edits made
    through the record view itself keep it valid.
  - A nested view goes stale after any change to its record, or to its root
    collection. Read it again with `getCollection()` or `getCollectionArray()` after
    editing.
- **Disposed owners.** After `free()` on a dump or an owned collection, every view of
  it throws an `Error`. Using an owned object after `free()` or after a transfer also
  throws an `Error`.
- **Ownership transfer.** `dump.add()`, `dump.set()`, `dump.replace()`,
  `addCollection()`, `setCollection()`, `addCollectionArray()` and
  `setCollectionArray()` take ownership of the owned collections passed in. On
  success those collections are unusable (`disposed` is `true`) and must not be
  freed. On failure, such as `ALREADY_EXISTS`, the caller still owns them and must
  free them.
  - A view cannot be stored (`INVALID_ARGUMENT`); call `clone()` first.
  - A collection cannot be stored inside itself or inside its own nested view, and the
    same collection cannot appear twice in one array (`INVALID_ARGUMENT`).
- **`clone()`** returns an independent owned deep copy. It also works on views.
- **Errors** are `FonError` objects with a `code` and the native message, which names
  the key or id: `NOT_FOUND`, `TYPE_MISMATCH`, `ALREADY_EXISTS`, `STALE_VIEW`,
  `INVALID_ARGUMENT`, `PARSE_FAILED`, `WRITE_FAILED` and `FILE_NOT_FOUND`.

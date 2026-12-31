# FON in a browser

The package selects the WebAssembly build for the `browser` export condition and
the native library for Node.js. Use `fastobjectnotation/browser` to request WASM
explicitly. Browser code needs modern ES modules with top-level await, WebAssembly
and BigInt. The module includes its WASM bytes and makes no additional download.

## Read a large file

Pass a `File` from an input or a file picker directly to a dedicated worker.
Importing the worker client alone keeps the parser off the main thread.

```ts
import { FonWorker } from 'fastobjectnotation/worker';


async function highScores(file: File, signal: AbortSignal): Promise<void> {
    const records: FonWorker = await FonWorker.open(file, { fields: ['groupId'], signal });
    try {
        const rows = await records.select('SELECT score WHERE groupId = 7 ORDER BY score DESC LIMIT 10');
        for (const [id, line] of rows) {
            console.log(id, line);
        }
    } finally {
        records.close();
    }
}
```

The default mode scans a `Blob` or `File` once, in reads of at most 1 MiB.
The worker keeps the original source, record offsets and requested scalar
indexes. It fetches candidate records on demand. Memory use also depends on
record length, selected fields and sorting. Put indexed fields before large
payloads. Indexing does not validate every field.

- `size` is the record count. `get(id)` returns a FON line or `null`.
- `select(sql)` returns pairs of original IDs and projected FON lines.
  This preserves exact integer types and nested values across the worker boundary.
  Limit the number of rows returned to the main thread.
- `lookup(field, value)` returns matching IDs, or `null` for an unavailable index.
- Each open call creates a dedicated worker. Reuse it for subsequent queries.
  Calling `close()` or aborting the supplied signal terminates the worker and
  rejects pending requests. An error from the parser carries its FON `code`.

Strings are FON text. A `Uint8Array` or `ArrayBuffer` is copied into the worker.
Pass a `File` or `Blob` for bounded reads. Filesystem paths are available only
in Node.js. No index or cache files are written.

## Load and edit a whole source

```ts
import { FonWorker } from 'fastobjectnotation/worker';


async function edit(file: File): Promise<Blob> {
    const records: FonWorker = await FonWorker.open(file, { mode: 'editable' });
    try {
        await records.execute('UPDATE SET score = score + 1 WHERE groupId = 7');
        await records.execute('DELETE WHERE active = false');
        return new Blob([await records.serialize()], { type: 'text/plain;charset=utf-8' });
    } finally {
        records.close();
    }
}
```

Editable mode materializes the whole dump in memory. The application decides
whether and where to save it. The original file remains unchanged.

## Use the synchronous API

For smaller inputs or a worker you manage, import `FonCollection`, `FonDump`,
`FonSelect` and `FonIndexedFile` from `fastobjectnotation`. The [query API](queries.md)
works with both builds. Use `FonDump.fromBytes(bytes)` for an editable dump and
`FonIndexedFile.fromBytes(bytes, fields)` for a read-only indexed copy.
Use `TextEncoder` for text and `Uint8Array` for binary values. Call `free()` when done.

Once imported, synchronous methods run on the calling thread. Each WASM instance
is single-threaded. The `maxThreads` parameter does not start more browser threads.
Keep large data in the worker when possible. Each WASM instance has a limited
32-bit address space.

## Build and test from source

Use a recursive checkout, stable Rust, Node.js 24 and Chrome.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run build:browser
npm run test:wasm
npm run test:browser
```

For direct ES module hosting, serve `prebuilds/browser.js`, `src/worker.js` and
`src/worker-entry.js` from the same origin, preserving the directory layout.
For bundled applications, enable module workers and preserve the worker URL
relative to its module. A restrictive content security policy must allow the
worker and WebAssembly compilation.

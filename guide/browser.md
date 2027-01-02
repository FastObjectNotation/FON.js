# FON in a browser

The package selects the WebAssembly build for the `browser` export condition and
the native library for Node.js. Use `fastobjectnotation/browser` to request WASM
explicitly. Browser code needs modern ES modules with top-level await, WebAssembly
and BigInt. Each build embeds its own WASM bytes.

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

## Run a query on multiple threads

`FonWorker.open` can use several workers for one source. Serve the application
over HTTPS or localhost and enable [cross-origin isolation](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated).
One configuration uses these HTTP response headers for the page and worker scripts.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Check that `crossOriginIsolated` is true in the page. With these headers,
cross-origin resources may need CORS or a compatible Cross-Origin-Resource-Policy.

```ts
import { FonWorker } from 'fastobjectnotation/worker';


async function lookup(file: File): Promise<void> {
    const records: FonWorker = await FonWorker.open(file, { fields: ['id'], maxThreads: 4 });
    try {
        console.log(records.threadCount, await records.select('SELECT name WHERE id = 42 LIMIT 1'));
    } finally {
        records.close();
    }
}
```

With `maxThreads` omitted or set to 0, the client chooses a pool size based on
the input size and `navigator.hardwareConcurrency`. Inputs below 4 MiB use one
thread. Larger inputs start with two threads and scale at one thread per
16 MiB, rounded up. Strings use their UTF-16 length as a size estimate.
A positive integer requests that many threads up to the browser's reported
CPU count. Set `maxThreads: 1` to skip pool startup.

`threadCount` reports the number of compute threads in the Rust pool. A value
of 1 means the dedicated worker runs the single-threaded build. The coordinator
stays off the UI thread in both cases. If shared memory is unavailable or the
pool fails to start, the client opens the source in a fresh single-threaded
worker. Errors while reading or parsing the file propagate to the caller.

The pool shares one WASM memory. During the initial index scan it reads up to
four 1 MiB blocks ahead, then builds offsets and scalar indexes in file order.
Subsequent reads fetch requested ranges. Large selections can parse batches
in parallel. A small lookup or a query with an early limit may use one thread.
Editable mode reads file blocks directly into WASM memory before parallel
parsing. Large edits and serialization can also use the pool. Reuse an open
worker to avoid paying the startup cost on every query.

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

Synchronous methods run on the calling thread. The synchronous browser entry
uses the single-threaded build. Use `FonWorker.open` to enable parallel work.
Both WASM builds have a limited 32-bit address space. The input, parsed data
and output buffers must fit in memory. Prefer indexed mode for very large files.

## Build and test from source

Use a recursive checkout, stable Rust, Node.js 24 and Chrome. The threaded
build uses a pinned nightly to rebuild the Rust standard library with atomics
and a matching wasm-bindgen CLI.

```sh
npm ci
rustup target add wasm32-unknown-unknown
rustup toolchain install nightly-2025-11-15 --profile minimal --component rust-src --target wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.132 --locked
npm run build:browser
npm run test:wasm
npm run test:browser
```

To build only the synchronous entry with stable Rust, run
`npm run build:browser -- --single`.

For direct ES module hosting, serve `prebuilds/browser.js`, `prebuilds/threaded.js`,
`prebuilds/rayon-worker.js`, `src/worker.js` and `src/worker-entry.js` from the same
origin, preserving the directory layout.
For bundled applications, enable module workers and preserve the worker URL
relative to its module. A restrictive content security policy must allow the
worker and WebAssembly compilation.

## Deferred fields

Open a `File` or `Blob` in lazy mode to retain the original source and read
individual top-level fields in the worker. The first scan reads the entire
source in bounded chunks. The browser retains ownership of the file.

```ts
import { FonWorker } from 'fastobjectnotation/worker';


async function inspect(file: File): Promise<void> {
    const worker: FonWorker = await FonWorker.open(file, {
        mode: 'lazy',
        defer: { types: 'r', fields: ['history'], aboveBytes: 1_048_576 }
    });
    try {
        console.log(await worker.get(0));
        await worker.preload({ maxBytes: 65_536 });
        console.log(await worker.fields(0));
        const payload: string = await worker.load(0, 'payload');
        console.log(payload.length);
        await worker.unload(0, 'payload');
        await worker.update(0, 'score=i:42');
        await worker.verify();
    } finally {
        worker.close();
    }
}
```

`get`, `fields` and `load` return FON text. `update` accepts a single line
with existing fields. `serialize()` returns the complete document as one
string, including untouched deferred fields. It can require substantial
memory. Schedule calls in priority order. Use indexed mode for SQL queries
and editable mode for SQL mutations.

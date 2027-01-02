import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';


const bundle = await build({
    stdin: {
        contents: "export * from 'fastobjectnotation';",
        resolveDir: process.cwd(),
    },
    platform: 'browser',
    format: 'esm',
    bundle: true,
    write: false,
    metafile: true,
});
assert.deepEqual(Object.keys(bundle.metafile.inputs).filter(path => path !== '<stdin>'), ['prebuilds/browser.js']);
const worker = readFileSync('src/worker-entry.js', 'utf8');
// Reject attempts to read a large Blob in one call, including reads from the Rayon pool.
const guard = [
    'const originalRead = FileReaderSync.prototype.readAsArrayBuffer;',
    'FileReaderSync.prototype.readAsArrayBuffer = function(blob) {',
    '    if (blob.size > 1024 * 1024) {',
    '        throw new Error("unbounded read");',
    '    }',
    '    return originalRead.call(this, blob);',
    '};',
].join('\n');
const files = new Map([
    ['/prebuilds/browser.js', bundle.outputFiles[0].text],
    ['/prebuilds/threaded.js', readFileSync('prebuilds/threaded.js', 'utf8')],
    ['/prebuilds/rayon-worker.js', [
        'const report = new BroadcastChannel("fon-range-reads");',
        'const workerId = crypto.randomUUID();',
        guard.replace('return originalRead', 'report.postMessage(workerId); return originalRead'),
        readFileSync('prebuilds/rayon-worker.js', 'utf8'),
    ].join('\n')],
    ['/src/worker.js', readFileSync('src/worker.js', 'utf8')],
    ['/src/worker-entry.js', guard + '\n' + worker],
]);
/** @type {number} */
let singleLoads = 0;
/** @type {number} */
let childLoads = 0;
const server = createServer((request, response) => {
    if (request.url !== '/') {
        response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    }
    if (request.url === '/' || request.url === '/isolated') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end('<!doctype html><link rel="icon" href="data:,"><title>FON browser tests</title>');
        return;
    }
    if (request.url === '/prebuilds/browser.js') {
        singleLoads++;
    }
    if (request.url === '/prebuilds/rayon-worker.js') {
        childLoads++;
    }
    const data = files.get(request.url);
    response.writeHead(data ? 200 : 404, { 'Content-Type': 'text/javascript' });
    response.end(data);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
/** @type {import('playwright-core').Browser | undefined} */
let browser;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;
try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage();
    page.on('pageerror', (error) => console.error(error));
    page.on('console', (message) => console.log(message.text()));
    timer = setTimeout(() => {
        void page.close();
    }, 90000);
    await page.goto('http://127.0.0.1:' + server.address().port);
    const actual = await page.evaluate(async () => {
        const { FonWorker } = await import('/src/worker.js');
        const file = new File([
            'group=i:1,body=s:"', 'a'.repeat(3 * 1024 * 1024), '"\r\n',
            'group=i:7,score=i:80\n',
            'group=i:8,score=i:bad',
        ], 'sample.fon');
        const indexed = await FonWorker.open(file, { fields: ['group'] });
        const indexedResults = await Promise.all([
            indexed.size,
            indexed.threadCount,
            indexed.lookup('group', 7),
            indexed.select('SELECT score WHERE group = 7 LIMIT 1'),
            indexed.get(1),
            indexed.get(9),
            indexed.get(2).catch((error) => error.code),
            indexed.execute('DELETE WHERE group = 7').catch((error) => error.code),
        ]);
        indexed.close();
        const editable = await FonWorker.open(new Blob(['id=i:1,x=i:2\nid=i:2,x=i:3']), { mode: 'editable' });
        const edits = await Promise.all([
            editable.execute('UPDATE SET x = x + 10 WHERE id = 1'),
            editable.execute('DELETE WHERE id = 2'),
            editable.get(0),
            editable.select('SELECT x WHERE id = 1'),
            editable.serialize(),
        ]);
        const size = editable.size;
        editable.close();
        const stopped = await editable.get(0).catch((error) => error.message);
        const controller = new AbortController();
        const opening = FonWorker.open(file, { signal: controller.signal });
        controller.abort();
        const cancellation = await opening.catch((error) => error.name);

        const { FonCollection, FonDump, FonIndexedFile } = await import('/prebuilds/browser.js');
        const data = new TextEncoder().encode('n=g:18446744073709551615,name=s:"🙂"');
        const dump = FonDump.fromBytes(data);
        const big = dump.get(0).getULong('n');
        const text = dump.get(0).getString('name');
        dump.free();
        const record = new FonCollection();
        const binary = new Uint8Array(1024 * 1024 + 7).fill(231);
        record.addRaw('payload', binary);
        const result = record.getRaw('payload');
        record.free();
        const raw = result instanceof Uint8Array && result.length === binary.length && result.every(v => v === 231);
        const failures = [];
        for (const op of [
            () => FonDump.deserializeFromFile('example.fon'),
            () => FonIndexedFile.open('example.fon'),
        ]) {
            try {
                op();
            } catch (error) {
                failures.push(error.code);
            }
        }
        return { indexedResults, edits, size, stopped, cancellation, big, text, raw, failures };
    });
    assert.deepEqual(actual.indexedResults, [
        3, 1, [1], [[1, 'score=i:80']], 'group=i:7,score=i:80', null, 'PARSE_FAILED', 'INVALID_ARGUMENT',
    ]);
    assert.deepEqual(actual.edits.slice(0, 4), [1, 1, 'id=i:1,x=i:12', [[0, 'x=i:12']]]);
    assert.equal(actual.edits[4].trim(), 'id=i:1,x=i:12');
    assert.equal(actual.size, 1);
    assert.match(actual.stopped, /closed/);
    assert.equal(actual.cancellation, 'AbortError');
    assert.equal(actual.big, 18446744073709551615n);
    assert.equal(actual.text, '🙂');
    assert.equal(actual.raw, true);
    assert.deepEqual(actual.failures, ['INVALID_ARGUMENT', 'INVALID_ARGUMENT']);
    console.log('Chromium passed browser imports, binary data, bounded File reads, worker queries, edits and cancellation.');

    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: 2 });
    await page.goto('http://127.0.0.1:' + server.address().port + '/isolated');
    const parallel = await page.evaluate(async () => {
        const { FonWorker } = await import('/src/worker.js');
        const reports = new BroadcastChannel('fon-range-reads');
        const readers = new Set();
        reports.onmessage = ({ data }) => readers.add(data);
        const file = new File([
            '\uFEFF', 'group=i:1,x=i:5,text=s:"', '🙂'.repeat(1024), '"\r\n',
            ('group=i:2,x=i:7,text=s:"' + 'a'.repeat(1024) + '"\r\n').repeat(8192),
            'group=i:3,x=i:9,text=s:"last"',
        ], 'parallel.fon');
        const index = await FonWorker.open(file, { fields: ['group'] });
        const query = 'SELECT x WHERE group = 2 AND x > 0';
        const indexed = [
            index.threadCount, index.size, await index.lookup('group', 3),
            (await index.select(query)).length, await index.get(8193), readers.size,
        ];
        index.close();
        readers.clear();
        const edit = await FonWorker.open(file, { mode: 'editable', maxThreads: 2 });
        const edited = [
            edit.threadCount, edit.size, await edit.execute('UPDATE SET x = x + 2 WHERE group = 2'),
            await edit.execute('DELETE WHERE group = 3'), (await edit.select(query)).length,
            (await edit.get(0)).includes('🙂'), (await edit.serialize()).includes('group=i:2,x=i:9'), readers.size,
        ];
        edit.close();
        reports.close();
        const single = await FonWorker.open(file, { maxThreads: 1 });
        const forced = [single.threadCount, await single.get(0)];
        single.close();
        const tiny = await FonWorker.open('x=i:1');
        const small = [tiny.threadCount, await tiny.get(0)];
        tiny.close();
        const invalid = await FonWorker.open('', { maxThreads: -1 }).catch(error => error.name);
        return { isolated: crossOriginIsolated, indexed, edited, forced, small, invalid };
    });
    assert.equal(parallel.isolated, true);
    assert.deepEqual(parallel.indexed, [2, 8194, [8193], 8192, 'group=i:3,x=i:9,text=s:"last"', 2]);
    assert.deepEqual(parallel.edited, [2, 8194, 8192, 1, 8192, true, true, 2]);
    assert.equal(parallel.forced[0], 1);
    assert.ok(parallel.forced[1].includes('🙂'));
    assert.deepEqual(parallel.small, [1, 'x=i:1']);
    assert.equal(parallel.invalid, 'RangeError');
    const lazy = await page.evaluate(async () => {
        const { FonWorker } = await import('/src/worker.js');
        const file = new File(['id=i:1,asset=r:"', '00000'.repeat(500000), '",v=i:03\r\nid=i:2,asset=r:"00000"'], 'file.fon');
        const results = [];
        for (const maxThreads of [1, 2]) {
            const doc = await FonWorker.open(file, { mode: 'lazy', maxThreads });
            try {
                results.push(doc.threadCount, await doc.get(0), await doc.preload({ maxBytes: 10 }), await doc.load(1, 'asset'));
                await doc.unload(1, 'asset');
                await doc.update(0, 'id=i:9');
                await doc.verify();
                results.push((await doc.serialize()) === (await file.text()).replace('id=i:1', 'id=i:9'));
            } finally {
                doc.close();
            }
        }
        return results;
    });
    assert.deepEqual(lazy, [1, 2].flatMap(n => [n, 'id=i:1,v=i:3', 1, 'asset=r:"00000"', true]));
    console.log('Chromium verified indexed, editable and lazy File reads and the thread limit.');
    const before = singleLoads;
    const errors = await page.evaluate(async () => {
        const { FonWorker } = await import('/src/worker.js');
        const invalid = await FonWorker.open('x=i:bad', { mode: 'editable', maxThreads: 2 }).catch(error => error.code);
        const controller = new AbortController();
        const worker = await FonWorker.open(new TextEncoder().encode('x=i:1'), {
            mode: 'editable', maxThreads: 2, signal: controller.signal,
        });
        const active = worker.select('SELECT *');
        controller.abort();
        const cancelled = await active.catch(error => error.name);
        const opening = new AbortController();
        const pending = FonWorker.open('x=i:1', { signal: opening.signal, maxThreads: 2 });
        opening.abort();
        return [invalid, worker.threadCount, worker.closed, cancelled, await pending.catch(error => error.name)];
    });
    assert.deepEqual(errors, ['PARSE_FAILED', 2, true, 'AbortError', 'AbortError']);
    assert.equal(singleLoads, before, 'a parse error or cancellation must not retry the file');
    const previousChildren = childLoads;
    files.delete('/prebuilds/rayon-worker.js');
    const fallback = await page.evaluate(async () => {
        const { FonWorker } = await import('/src/worker.js');
        const worker = await FonWorker.open('x=i:42', { maxThreads: 2 });
        const result = [worker.threadCount, await worker.get(0)];
        worker.close();
        return result;
    });
    assert.ok(childLoads > previousChildren);
    assert.deepEqual(fallback, [1, 'x=i:42']);
    console.log('Chromium verified pool startup fallback, parse errors and cancellation.');
} finally {
    clearTimeout(timer);
    await browser?.close();
    server.close();
}

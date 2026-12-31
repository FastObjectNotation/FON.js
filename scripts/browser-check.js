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
// Reject whole-file reads in the indexed test. Editable mode is tested separately.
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
    ['/src/worker.js', readFileSync('src/worker.js', 'utf8')],
    ['/src/worker-entry.js', guard + '\n' + worker],
]);
const server = createServer((request, response) => {
    if (request.url === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end('<!doctype html><link rel="icon" href="data:,"><title>FON browser tests</title>');
        return;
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
    }, 45000);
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
        3, [1], [[1, 'score=i:80']], 'group=i:7,score=i:80', null, 'PARSE_FAILED', 'INVALID_ARGUMENT',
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
} finally {
    clearTimeout(timer);
    await browser?.close();
    server.close();
}

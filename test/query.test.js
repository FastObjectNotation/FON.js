import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FonCollection, FonDump, FonError, FonIndexedFile, FonLazyFile, FonSelect, setRawUnpack } from 'fastobjectnotation';


const drawing = 'canvasId=i:37,x=i:10,y=i:5,meta=o:{z=i:1},layer=s:"ink"\r\n'
    + 'canvasId=i:2,x=i:25,y=i:8,layer=s:"paper"\r\n'
    + 'canvasId=i:37,x=i:20,y=i:9,meta=o:{z=i:9},layer=s:"ink"\r\n';
const sql = 'SELECT x, meta.z, absent WHERE canvasId IN (37, 99) AND x BETWEEN 10 AND 20 ORDER BY x DESC LIMIT 2';


test('compiled SELECT and independently owned projections', () => {
    const dump = FonDump.deserialize(drawing);
    const query = FonSelect.parse(sql);
    assert.equal(query.matches(dump.get(0)), true);
    assert.equal(query.matches(dump.get(1)), false);
    assert.deepEqual(dump.selectIds(query, 2), [2, 0]);
    assert.deepEqual(dump.selectIds('SELECT * LIMIT 0'), []);
    const rows = dump.select(query);
    assert.deepEqual(rows.map(([id]) => id), [2, 0]);
    rows[1][1].setInt('x', 123);
    assert.equal(dump.get(0).getInt('x'), 10);
    dump.free();
    query.free();
    query.free();
    assert.throws(() => query.matches(rows[0][1]), /freed/);
    assert.deepEqual(rows[0][1].keys(), ['x', 'meta.z']);
    assert.equal(rows[0][1].getInt('meta.z'), 9);
    for (const [, record] of rows) {
        record.free();
    }
});


test('UPDATE and DELETE check generations and preserve unmodified views', () => {
    const dump = FonDump.deserialize(drawing);
    const record = dump.get(0);
    const child = record.getCollection('meta');
    const other = dump.get(2).getCollection('meta');
    assert.throws(() => dump.execute('UPDATE SET x = x + 1, y = y / 0 WHERE canvasId = 37'), FonError);
    assert.equal(record.getInt('x'), 10);
    assert.equal(child.getInt('z'), 1);
    assert.equal(dump.execute('UPDATE SET x = x * 3, y = y - 1 WHERE x = 10', 2), 1);
    assert.equal(record.getInt('x'), 30);
    assert.equal(record.getInt('y'), 4);
    assert.throws(() => child.keys(), { code: 'STALE_VIEW' });
    assert.equal(other.getInt('z'), 9);
    assert.equal(dump.execute('DELETE WHERE x = 30'), 1);
    assert.throws(() => record.keys(), { code: 'STALE_VIEW' });
    assert.throws(() => dump.execute('DELETE'), FonError);
    dump.free();
});


test('SELECT preserves 64-bit ids and rejects invalid statements and freed plans', () => {
    const dump = new FonDump();
    const id = 2n ** 64n - 1n;
    dump.add(id, new FonCollection());
    assert.deepEqual(dump.selectIds('SELECT *'), [id]);
    const query = new FonSelect('SELECT *');
    query.free();
    assert.throws(() => dump.select(query), /freed/);
    assert.throws(() => dump.select('SELECT * WHERE x ='), FonError);
    dump.free();
    assert.throws(() => dump.select('SELECT *'), /freed/);
});


test('read-only file, retained index and reusable compiled SELECT', { skip: process.execArgv.includes('--conditions=browser') }, () => {
    const folder = mkdtempSync(join(tmpdir(), 'fon-index-'));
    const path = join(folder, 'canvas.fon');
    const data = Buffer.from(drawing);
    writeFileSync(path, data);
    const file = FonIndexedFile.open(path, ['canvasId']);
    const query = FonSelect.parse(sql);
    try {
        assert.equal(file.size, 3);
        assert.deepEqual(file.byteRange(0), [0, data.indexOf('\n') + 1]);
        assert.equal(file.byteRange(4), null);
        assert.equal(file.get(4), null);
        assert.deepEqual(file.lookup('canvasId', 37), [0, 2]);
        assert.deepEqual(file.lookup('canvasId', 300), []);
        assert.equal(file.lookup('layer', 'ink'), null);
        file.execute('CREATE INDEX ON layer');
        file.createIndex('x');
        assert.deepEqual(file.lookup('layer', 'ink'), [0, 2]);
        assert.deepEqual(file.lookup('x', 20), [2]);
        const rows = file.select(query, 2);
        assert.deepEqual(rows.map(([id]) => id), [2, 0]);
        file.detach();
        assert.deepEqual(file.lookup('canvasId', 37), [0, 2]);
        assert.throws(() => file.get(0), { code: 'INVALID_ARGUMENT' });
        assert.throws(() => file.rebindBytes(data.subarray(1)), { code: 'INVALID_ARGUMENT' });
        file.rebindBytes(data);
        assert.equal(file.select('SELECT x LIMIT 1')[0][1].getInt('x'), 10);
        file.detach();
        file.rebindFile(path);
        assert.equal(file.get(1).getString('layer'), 'paper');
        file.free();
        assert.equal(rows[0][1].getInt('meta.z'), 9);
        assert.throws(() => file.select(query), /freed/);
        assert.deepEqual(readdirSync(folder), ['canvas.fon']);
        assert.deepEqual(readFileSync(path), data);
    } finally {
        file.free();
        query.free();
        rmSync(folder, { recursive: true });
    }
});


test('one of fifty canvases can be projected without decoding an invalid asset', () => {
    const data = Buffer.from(Array.from(
        { length: 50 }, (item, index) => `canvasId=i:${index},x=i:5,image=r:"bad"\n`
    ).join(''));
    setRawUnpack(true);
    try {
        const source = FonIndexedFile.fromBytes(data, ['canvasId']);
        const rows = source.select('SELECT x, x WHERE canvasId = 37');
        assert.equal(rows.length, 1);
        assert.equal(rows[0][0], 37);
        assert.equal(rows[0][1].serialize(), 'x=i:5');
        assert.throws(() => source.select('SELECT image WHERE canvasId = 37'), { code: 'PARSE_FAILED' });
        source.free();
        rows[0][1].free();
    } finally {
        setRawUnpack(false);
    }
});


test('byte sources keep an owned copy and defer parsing unselected records', () => {
    const bytes = Buffer.from('canvasId=i:7,x=i:1\n'.repeat(350) + 'canvasId=i:9,x=i:oops');
    const file = FonIndexedFile.fromBytes(bytes, ['canvasId']);
    bytes.fill(0);
    assert.deepEqual(file.lookup('canvasId', 7), Array.from({ length: 350 }, (item, index) => index));
    assert.equal(file.select('SELECT x WHERE canvasId = 7').length, 350);
    assert.throws(() => file.get(350), { code: 'PARSE_FAILED' });
    assert.throws(() => file.execute('DELETE WHERE canvasId = 9'), FonError);
    file.free();
    assert.throws(() => FonIndexedFile.fromBytes(bytes, ['a\nb']), TypeError);
    const scalars = FonIndexedFile.fromBytes(Buffer.from('key=g:18446744073709551615,ok=b:1'), ['key', 'ok']);
    assert.deepEqual(scalars.lookup('key', 2n ** 64n - 1n), [0]);
    assert.deepEqual(scalars.lookup('ok', true), [0]);
    scalars.free();
});


test('deferred fields preserve original bytes and return independent snapshots', () => {
    const text = 'id=i:1,p=r:"00000",n=i:03\r\n';
    const file = FonLazyFile.fromBytes(Buffer.from(text), { fields: ['n'] });
    const row = file.get(0);
    assert.equal(row.serialize(), 'id=i:1');
    row.setInt('id', 2);
    assert.equal(file.serialize(), text);
    assert.equal(file.preload({ maxBytes: 2 }, 2), 1);
    assert.equal(file.preload({ maxBytes: 2 }, 2), 0);
    const value = file.load(0, 'p');
    file.unload(0, 'p');
    file.update(0, row);
    assert.throws(() => file.unload(0, 'id'), { code: 'INVALID_ARGUMENT' });
    file.verify();
    assert.equal(file.serialize(), text.replace('id=i:1', 'id=i:2'));
    file.free();
    assert.equal(value.serialize(), 'p=r:"00000"');
    value.free();
    row.free();
});


test('a rejected same-length replacement keeps the detached index reusable', () => {
    const bytes = Buffer.from('id=i:1');
    const file = FonIndexedFile.fromBytes(bytes, ['id']);
    file.detach();
    assert.throws(() => file.rebindBytes(Buffer.from('id=i:2')), { code: 'INDEX_INVALIDATED' });
    file.rebindBytes(bytes);
    assert.deepEqual(file.lookup('id', 1), [0]);
    file.free();
});

import { FonDump, FonError, FonIndexedFile } from '../prebuilds/browser.js';


/** @type {FonDump | FonIndexedFile} */
let records;


/** @param {Blob|ArrayBuffer|Uint8Array|string} source @param {string} mode @param {string[]} fields */
function openSource(source, mode, fields) {
    if (mode === 'indexed' && source instanceof Blob) {
        return new FonIndexedFile(source, fields);
    }
    if (typeof source === 'string') {
        source = new TextEncoder().encode(source);
    } else if (source instanceof Blob) {
        source = new FileReaderSync().readAsArrayBuffer(source);
    }
    const data = source instanceof ArrayBuffer ? new Uint8Array(source) : source;
    return mode === 'indexed' ? FonIndexedFile.fromBytes(data, fields) : FonDump.fromBytes(data);
}


/** @param {string} operation @param {Array} args */
function run(operation, args) {
    switch (operation) {
        case 'open':
            records = openSource(args[0], args[1], args[2]);
            return;
        case 'get': {
            const record = records.get(args[0]);
            try {
                return record?.serialize() ?? null;
            } finally {
                if (records instanceof FonIndexedFile) {
                    record?.free();
                }
            }
        }
        case 'select': {
            const rows = records.select(args[0]);
            try {
                return rows.map(([id, record]) => [id, record.serialize()]);
            } finally {
                for (const [, record] of rows) {
                    record.free();
                }
            }
        }
        case 'lookup':
            if (records instanceof FonIndexedFile) {
                return records.lookup(args[0], args[1]);
            }
            break;
        case 'execute':
            if (records instanceof FonDump) {
                return records.execute(args[0]);
            }
            break;
        case 'serialize':
            if (records instanceof FonDump) {
                return records.serialize();
            }
            break;
    }
    throw new FonError('INVALID_ARGUMENT', operation + ' is unavailable in this mode');
}


self.onmessage = ({ data: { id, operation, args } }) => {
    try {
        const result = run(operation, args);
        self.postMessage({ id, result, size: records.size });
    } catch (error) {
        self.postMessage({ id, error: { name: error.name, message: error.message, code: error.code } });
    }
};
self.postMessage({ id: 0, size: 0 });

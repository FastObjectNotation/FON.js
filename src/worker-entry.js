/** @typedef {import('./index.js')} FonApi */


/** @type {FonApi} */
let api;
/** @type {import('./index.js').FonDump | import('./index.js').FonIndexedFile | import('./index.js').FonLazyFile} */
let records;
/** @type {boolean} */
let threaded = false;


/** @param {number} count @param {Blob} [source] @returns {Promise<number>} */
async function initialize(count, source) {
    if (count === 1) {
        api = await import('../prebuilds/browser.js');
        return 1;
    }
    const runtime = await import('../prebuilds/threaded.js');
    const actual = await runtime.initializePool(count, source);
    if (actual !== count) {
        throw new Error('Failed to start the requested FON thread pool');
    }
    api = runtime;
    threaded = true;
    return actual;
}


/**
 * @param {Blob|ArrayBuffer|Uint8Array|string} source
 * @param {string} mode
 * @param {string[]} fields
 * @param {import('./index.js').FonDeferOptions} [defer]
 */
function openSource(source, mode, fields, defer) {
    const { FonDump, FonIndexedFile } = api;
    if (mode === 'indexed' && source instanceof Blob) {
        return new FonIndexedFile(source, fields);
    }
    if (typeof source === 'string') {
        source = new TextEncoder().encode(source);
    } else if (mode === 'editable' && source instanceof Blob && !threaded) {
        source = new FileReaderSync().readAsArrayBuffer(source);
    }
    const data = source instanceof ArrayBuffer ? new Uint8Array(source) : source;
    if (mode === 'lazy') {
        return new api.FonLazyFile(data, defer);
    }
    return mode === 'indexed' ? FonIndexedFile.fromBytes(data, fields) : FonDump.fromBytes(data);
}


/** @param {string} operation @param {Array} args */
function run(operation, args) {
    const { FonDump, FonError, FonIndexedFile, FonLazyFile } = api;
    if (records instanceof FonLazyFile) {
        switch (operation) {
            case 'fields':
            case 'load': {
                const row = operation === 'fields' ? records.fields(args[0]) : records.load(args[0], args[1]);
                try {
                    return row.serialize();
                } finally {
                    row.free();
                }
            }
            case 'preload':
                return records.preload(args[0]);
            case 'verify':
                return records.verify();
            case 'unload':
                return records.unload(args[0], args[1]);
            case 'update': {
                const changes = api.FonCollection.deserialize(args[1]);
                try {
                    return records.update(args[0], changes);
                } finally {
                    changes.free();
                }
            }
            case 'serialize':
                return records.serialize();
            case 'select':
                throw new FonError('INVALID_ARGUMENT', 'select is unavailable in lazy mode');
        }
    }
    switch (operation) {
        case 'open':
            records = openSource(args[0], args[1], args[2], args[3]);
            return;
        case 'get': {
            const record = records.get(args[0]);
            try {
                return record?.serialize() ?? null;
            } finally {
                if (records instanceof FonIndexedFile || records instanceof FonLazyFile) {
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


self.onmessage = async ({ data: { id, operation, args } }) => {
    try {
        const result = operation === 'initialize' ? await initialize(args[0], args[1]) : run(operation, args);
        self.postMessage({ id, result, size: records?.size ?? 0 });
    } catch (error) {
        self.postMessage({ id, error: { name: error.name, message: error.message, code: error.code } });
    }
};

/** @typedef {import('./worker.js').FonWorkerOptions} FonWorkerOptions */
/** @typedef {import('./worker.js').FonWorkerSource} FonWorkerSource */
/** @typedef {import('./index.js').FonId} FonId */


/** @param {FonWorkerSource} source @param {number} limit @returns {number} */
function availableThreads(source, limit) {
    if (!Number.isSafeInteger(limit) || limit < 0) {
        throw new RangeError('maxThreads must be a non-negative integer');
    }
    if (limit === 1 || !globalThis.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') {
        return 1;
    }
    const cores = navigator.hardwareConcurrency || 1;
    if (limit > 0) {
        return Math.min(cores, limit);
    }
    // Avoid encoding strings on the UI thread just to estimate the work.
    const size = typeof source === 'string' ? source.length : source instanceof Blob ? source.size : source.byteLength;
    if (size < 4 * 1024 * 1024) {
        return 1;
    }
    return Math.min(cores, Math.max(2, Math.ceil(size / (16 * 1024 * 1024))));
}


/** Dedicated client. Importing this entry does not initialize WASM on the UI thread. */
export class FonWorker {
    /** @type {Worker} */
    #worker;
    /** @type {Map<number, {resolve: Function, reject: Function}>} */
    #pending = new Map();
    #nextId = 0;
    #size = 0;
    #threadCount = 1;
    #closed = false;
    /** @type {AbortSignal | undefined} */
    #signal;
    #abort = () => {
        this.#stop(this.#signal.reason);
    };


    get size() {
        return this.#size;
    }


    get threadCount() {
        return this.#threadCount;
    }


    get closed() {
        return this.#closed;
    }


    /** @private @param {AbortSignal} [signal] */
    constructor(signal) {
        signal?.throwIfAborted();
        this.#worker = new Worker(new URL('./worker-entry.js', import.meta.url), { type: 'module' });
        this.#signal = signal;
        signal?.addEventListener('abort', this.#abort, { once: true });
        this.#worker.onerror = (event) => {
            this.#stop(new Error(event.message || 'Failed to load the FON worker'));
        };
        this.#worker.onmessageerror = () => {
            this.#stop(new Error('Failed to receive the FON worker response'));
        };
        this.#worker.onmessage = ({ data }) => {
            const request = this.#pending.get(data.id);
            if (!request) {
                return;
            }
            this.#pending.delete(data.id);
            if (data.error) {
                request.reject(Object.assign(new Error(data.error.message), data.error));
            } else {
                this.#size = data.size;
                request.resolve(data.result);
            }
        };
    }


    /** @param {FonWorkerSource} source @param {FonWorkerOptions} [options] @returns {Promise<FonWorker>} */
    static async open(source, options = {}) {
        const { mode = 'indexed', fields = [], signal, maxThreads = 0 } = options;
        if (!['indexed', 'editable', 'lazy'].includes(mode)) {
            throw new TypeError('Expected indexed, lazy or editable mode');
        }
        if (!Array.isArray(fields) || (mode !== 'indexed' && fields.length)) {
            throw new TypeError('Only indexed mode accepts an array of fields');
        }
        if (typeof source === 'string') {
            if (!source.isWellFormed()) {
                throw new TypeError('Invalid UTF-8 source');
            }
        } else if (!(source instanceof Blob || source instanceof Uint8Array || source instanceof ArrayBuffer)) {
            throw new TypeError('Expected FON text, a Blob, a Uint8Array or an ArrayBuffer');
        }
        const count = availableThreads(source, maxThreads);
        let client = new FonWorker(signal);
        try {
            if (count > 1) {
                // Limit only pool startup. Parsing a large file can legitimately take much longer.
                const timer = setTimeout(() => client.close(), 15000);
                try {
                    const file = source instanceof Blob ? source : undefined;
                    client.#threadCount = await client.#request('initialize', count, file);
                } catch {
                    client.close();
                    signal?.throwIfAborted();
                    client = new FonWorker(signal);
                } finally {
                    clearTimeout(timer);
                }
            }
            if (client.#threadCount === 1) {
                await client.#request('initialize', 1);
            }
            await client.#request('open', source, mode, fields, options.defer);
            return client;
        } catch (error) {
            client.close();
            throw error;
        }
    }


    /** @param {FonId} id @returns {Promise<string|null>} */
    get(id) {
        return this.#request('get', id);
    }


    /** @param {string} sql @returns {Promise<import('./worker.js').FonWorkerRow[]>} */
    select(sql) {
        return this.#request('select', sql);
    }


    /** @param {string} field @param {string|number|bigint|boolean} value @returns {Promise<FonId[]|null>} */
    lookup(field, value) {
        return this.#request('lookup', field, value);
    }


    /** @param {string} sql @returns {Promise<number>} */
    execute(sql) {
        return this.#request('execute', sql);
    }


    /** @returns {Promise<string>} */
    serialize() {
        return this.#request('serialize');
    }


    /** @param {FonId} id @returns {Promise<string>} */
    fields(id) {
        return this.#request('fields', id);
    }


    /** @param {FonId} id @param {string} field @returns {Promise<string>} */
    load(id, field) {
        return this.#request('load', id, field);
    }


    /** @param {FonId} id @param {string} field @returns {Promise<void>} */
    unload(id, field) {
        return this.#request('unload', id, field);
    }


    /** @param {FonId} id @param {string} line @returns {Promise<void>} */
    update(id, line) {
        return this.#request('update', id, line);
    }


    /** @param {import('./index.js').FonPreloadOptions} [options] @returns {Promise<number>} */
    preload(options) {
        return this.#request('preload', options);
    }


    /** @returns {Promise<void>} */
    verify() {
        return this.#request('verify');
    }


    close() {
        this.#stop(new Error('FON worker closed'));
    }


    [Symbol.dispose ?? Symbol.for('nodejs.dispose')]() {
        this.close();
    }


    /** @param {string} operation @param {...unknown} args @returns {Promise<any>} */
    #request(operation, ...args) {
        if (this.#closed) {
            return Promise.reject(new Error('FON worker closed'));
        }
        const id = ++this.#nextId;
        return new Promise((resolve, reject) => {
            this.#pending.set(id, { resolve, reject });
            try {
                this.#worker.postMessage({ id, operation, args });
            } catch (error) {
                this.#pending.delete(id);
                reject(error);
            }
        });
    }


    /** @param {unknown} reason */
    #stop(reason) {
        if (this.#closed) {
            return;
        }
        this.#closed = true;
        this.#signal?.removeEventListener('abort', this.#abort);
        this.#worker.terminate();
        for (const request of this.#pending.values()) {
            request.reject(reason);
        }
        this.#pending.clear();
    }
}

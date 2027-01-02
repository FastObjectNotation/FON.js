import { wasm } from '#wasm-instance';
import { registerBlob, release_blob } from './blob.js';


const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
export const hasFileSystem = false;


/** @param {Uint8Array} data @param {number} [start] @param {number} [end] @returns {string} */
export function decodeText(data, start, end) {
    const view = data.subarray(start, end);
    // TextDecoder requires an ordinary ArrayBuffer, including in an isolated worker.
    return decoder.decode(view.buffer instanceof ArrayBuffer ? view : view.slice());
}


export const bytes = {
    /** @param {number} size @returns {Uint8Array} */
    alloc(size) {
        return new Uint8Array(size);
    },

    /** @param {string|Uint8Array} value @returns {Uint8Array} */
    from(value) {
        return typeof value === 'string' ? encoder.encode(value) : new Uint8Array(value);
    },

    /** @param {Uint8Array[]} parts @returns {Uint8Array} */
    concat(parts) {
        const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
        let offset = 0;
        for (const part of parts) {
            result.set(part, offset);
            offset += part.length;
        }
        return result;
    },
};


// These constructors describe the scalar outputs and pointer arrays in the C ABI.
const types = {
    uint8: Uint8Array,
    int16: Int16Array,
    int32: Int32Array,
    uint32: Uint32Array,
    int64: BigInt64Array,
    uint64: BigUint64Array,
    float: Float32Array,
    double: Float64Array,
    'uint8 *': Uint32Array,
    'void *': Uint32Array,
};


export const ffi = {
    /** @param {keyof typeof types} type */
    out(type) {
        return types[type];
    },

    /** @param {string} type @returns {string} */
    output(type) {
        return 'out ' + type;
    },

    /** @param {keyof typeof types} type @param {number} count */
    alloc(type, count) {
        return new types[type](count);
    },

    // The typed arrays returned by alloc are owned by JS. Only the call frame enters WASM.
    free() {
    },

    /** @param {number|ArrayBufferView} data @param {keyof typeof types} type @param {number} count */
    decode(data, type, count) {
        if (typeof data === 'number') {
            return new types[type](wasm.memory.buffer, data, count);
        }
        return Array.from(data.subarray(0, count));
    },
};


/** @param {string} type @param {Array} values */
function arrayInput(type, values) {
    switch (type) {
        case 'int64 *':
            return new BigInt64Array(values);
        case 'uint64 *':
            return new BigUint64Array(values);
        case 'void **':
            return new Uint32Array(values);
        default:
            throw new TypeError('Unsupported array argument ' + type);
    }
}


/** @param {number} pointer @returns {string} */
function versionString(pointer) {
    const data = new Uint8Array(wasm.memory.buffer);
    return decodeText(data, pointer, data.indexOf(0, pointer));
}


// Allocate a single aligned frame per call. A Rust allocation can grow memory and
// detach existing JS views, so the views used for copying results are created last.
/** @param {Function} fn @param {Array<string|Function>} signature @param {Array} args */
function invoke(fn, signature, args) {
    let size = 0;
    const slots = [];
    for (let i = 0; i < signature.length; i++) {
        const type = signature[i];
        const value = args[i];
        if (value === null) {
            args[i] = 0;
            continue;
        }
        if (typeof value !== 'object') {
            continue;
        }
        // A threaded worker fills the input frame from the File without a JS copy of the entire file.
        if (fn === wasm.fon_deserialize_dump && i === 0 && lib.readsBlob && value instanceof Blob) {
            slots.push({ i, blob: value, offset: size });
            size += Math.ceil(value.size / 8) * 8;
            continue;
        }
        const scalar = typeof type === 'function';
        const output = scalar || type.startsWith('out ');
        const view = scalar ? new type(1) : Array.isArray(value) ? arrayInput(type, value) : value;
        if (!ArrayBuffer.isView(view)) {
            throw new TypeError('Invalid FON argument');
        }
        if (view.byteLength === 0) {
            args[i] = 0;
            continue;
        }
        const data = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        slots.push({ i, data, value, view, scalar, output, offset: size });
        size += Math.ceil(data.byteLength / 8) * 8;
    }
    if (size === 0) {
        return fn(...args);
    }
    const base = size <= 0x7fffffff ? wasm.fon_wasm_alloc(size) >>> 0 : 0;
    if (base === 0) {
        throw new RangeError('Input exceeds available WebAssembly memory');
    }
    try {
        const memory = new Uint8Array(wasm.memory.buffer);
        for (const slot of slots) {
            const ptr = base + slot.offset;
            args[slot.i] = ptr;
            if (slot.blob) {
                const id = registerBlob(slot.blob);
                try {
                    if (!wasm.fon_wasm_read_blob(id, ptr, slot.blob.size)) {
                        throw new Error('Failed to read the FON file');
                    }
                } finally {
                    release_blob(id);
                }
            } else if (slot.output) {
                memory.fill(0, ptr, ptr + slot.data.length);
            } else {
                memory.set(slot.data, ptr);
            }
        }
        const result = fn(...args);
        for (const slot of slots) {
            if (slot.output) {
                slot.data.set(new Uint8Array(wasm.memory.buffer, base + slot.offset, slot.data.length));
                if (slot.scalar) {
                    slot.value[0] = slot.view[0];
                }
            }
        }
        return result;
    } finally {
        wasm.fon_wasm_free(base, size);
    }
}


export const lib = {
    readsBlob: typeof wasm.fon_wasm_read_blob === 'function' && typeof FileReaderSync !== 'undefined',

    /** @param {string} name @param {string} resultType @param {Array<string|Function>} signature */
    func(name, resultType, signature) {
        const fn = wasm[name];
        if (typeof fn !== 'function') {
            throw new Error('Missing WASM export ' + name);
        }
        /** @param {...unknown} args */
        return (...args) => {
            let blobId = 0;
            if ((name === 'fon_indexed_open' || name === 'fon_lazy_open') && args[2] === 2) {
                if (typeof FileReaderSync === 'undefined') {
                    throw new TypeError('Index a Blob inside a dedicated worker using FonWorker');
                }
                blobId = registerBlob(args[0]);
                args[0] = blobId;
            }
            let result;
            try {
                result = invoke(fn, signature, args);
                if (resultType === 'const char *') {
                    return versionString(result >>> 0);
                }
                return resultType === 'void *' ? result >>> 0 : result;
            } finally {
                if (blobId && !result) {
                    release_blob(blobId);
                }
            }
        };
    },
};

/** @type {Map<number, Blob>} */
const blobs = new Map();
/** @type {WebAssembly.Memory} */
let memory;
/** @type {Blob | undefined} */
let workerSource;
/** @type {number} */
let nextBlob = 1;


/** @param {WebAssembly.Memory} shared @param {Blob} [source] */
export function bindMemory(shared, source) {
    memory = shared;
    // Each Rayon worker belongs to a single open source for its entire lifetime.
    workerSource = source;
}


/** @param {Blob} blob @returns {number} */
export function registerBlob(blob) {
    const id = nextBlob++;
    blobs.set(id, blob);
    return id;
}


/** @param {number} id */
export function release_blob(id) {
    blobs.delete(id);
}


/** @param {number} id @param {bigint} offset @param {number} target @param {number} size @returns {number} */
export function read_blob(id, offset, target, size) {
    try {
        const source = workerSource ?? blobs.get(id);
        const start = Number(offset);
        const chunk = new FileReaderSync().readAsArrayBuffer(source.slice(start, start + size));
        new Uint8Array(memory.buffer, target >>> 0, size).set(new Uint8Array(chunk));
        return chunk.byteLength;
    } catch {
        return -1;
    }
}

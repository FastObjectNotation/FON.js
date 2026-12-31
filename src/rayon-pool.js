/** @typedef {{numThreads(): number, receiver(): number, build(): void}} PoolBuilder */


/** @type {Worker[]} */
const workers = [];
/** @type {Blob | undefined} */
let source;


/** @param {Blob} [blob] */
export function setSource(blob) {
    source = blob;
}


/**
 * Implement wasm-bindgen-rayon's worker handshake with an explicit bundled entry.
 * Each child shares the compiled module, linear memory and immutable file.
 * @param {WebAssembly.Module} module
 * @param {WebAssembly.Memory} memory
 * @param {PoolBuilder} builder
 * @returns {Promise<void>}
 */
export async function startWorkers(module, memory, builder) {
    const receiver = builder.receiver();
    const ready = Array.from({ length: builder.numThreads() }, () => {
        return new Promise((resolve, reject) => {
            const worker = new Worker(new URL('./rayon-worker.js', import.meta.url), { type: 'module' });
            workers.push(worker);
            worker.onerror = (event) => {
                event.preventDefault();
                reject(new Error(event.message || 'Failed to load a Rayon worker'));
            };
            worker.onmessageerror = () => reject(new Error('Invalid Rayon worker response'));
            worker.onmessage = ({ data }) => {
                if (data === 'ready') {
                    worker.onerror = null;
                    resolve();
                }
            };
            worker.postMessage({ module, memory, receiver, source });
        });
    });
    try {
        await Promise.all(ready);
        builder.build();
    } catch (error) {
        for (const worker of workers) {
            worker.terminate();
        }
        throw error;
    } finally {
        source = undefined;
    }
}

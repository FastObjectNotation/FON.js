import init, { initThreadPool } from '../native/target/threaded/glue/core.js';
import binary from '../native/target/threaded/glue/core_bg.wasm';
import { bindMemory } from './blob.js';
import { setSource } from './rayon-pool.js';


export const wasm = await init({ module_or_path: binary });
bindMemory(wasm.memory);


/** @param {number} count @param {Blob} [source] @returns {Promise<number>} */
export async function initializePool(count, source) {
    setSource(source);
    await initThreadPool(count);
    return wasm.fon_wasm_thread_count();
}

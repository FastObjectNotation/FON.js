import binary from '../native/target/wasm32-unknown-unknown/release/fon_native.wasm';
import { bindMemory, read_blob, release_blob } from './blob.js';


const { instance } = await WebAssembly.instantiate(binary, {
    fon: { read_blob },
    fon_lifetime: { release_blob },
});
export const wasm = instance.exports;
bindMemory(wasm.memory);

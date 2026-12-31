import { initSync, wbg_rayon_start_worker } from '../native/target/threaded/glue/core.js';
import { bindMemory } from './blob.js';


/** @param {MessageEvent} event */
self.onmessage = ({ data: { module, memory, receiver, source } }) => {
    initSync({ module, memory });
    bindMemory(memory, source);
    self.postMessage('ready');
    wbg_rayon_start_worker(receiver);
};

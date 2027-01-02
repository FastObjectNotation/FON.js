import type { FonDeferOptions, FonId, FonPreloadOptions } from './index.js';


export type FonWorkerSource = Blob | Uint8Array | ArrayBuffer | string;
export type FonWorkerRow = [id: FonId, line: string];

export type FonWorkerOptions = {
    signal?: AbortSignal;
    /** 0 selects a pool by source size and CPU count. 1 forces single-threaded WASM. */
    maxThreads?: number;
} & (
    | { mode?: 'indexed'; fields?: readonly string[] }
    | { mode: 'editable'; fields?: never }
    | { mode: 'lazy'; defer?: FonDeferOptions; fields?: never }
);


/** A dedicated browser worker with an optional shared-memory Rayon pool. */
export class FonWorker {
    readonly size: number;
    /** Actual WASM compute threads, excluding the coordinator when a pool is active. */
    readonly threadCount: number;
    readonly closed: boolean;

    private constructor();

    /** A string contains FON data. A File or Blob supports bounded reads in indexed and lazy modes. */
    static open(source: FonWorkerSource, options?: FonWorkerOptions): Promise<FonWorker>;

    get(id: FonId): Promise<string | null>;
    /** Indexed or editable mode. */
    select(sql: string): Promise<FonWorkerRow[]>;

    /** Indexed mode only. */
    lookup(field: string, value: string | number | bigint | boolean): Promise<FonId[] | null>;
    /** Lazy mode only. */
    fields(id: FonId): Promise<string>;
    load(id: FonId, field: string): Promise<string>;
    unload(id: FonId, field: string): Promise<void>;
    update(id: FonId, line: string): Promise<void>;
    preload(options?: FonPreloadOptions): Promise<number>;
    verify(): Promise<void>;
    /** Editable mode only. */
    execute(sql: string): Promise<number>;
    /** Editable or lazy mode. */
    serialize(): Promise<string>;

    /** Stop immediately, including an in-flight query. */
    close(): void;
    [Symbol.dispose](): void;
}

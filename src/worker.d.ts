import type { FonId } from './index.js';


export type FonWorkerSource = Blob | Uint8Array | ArrayBuffer | string;
export type FonWorkerRow = [id: FonId, line: string];

export type FonWorkerOptions = {
    signal?: AbortSignal;
} & (
    | { mode?: 'indexed'; fields?: readonly string[] }
    | { mode: 'editable'; fields?: never }
);


/** One dedicated browser worker and one WASM instance per open source. */
export class FonWorker {
    readonly size: number;
    readonly closed: boolean;

    private constructor();

    /** A string contains FON data. A File or Blob supports bounded reads in indexed mode. */
    static open(source: FonWorkerSource, options?: FonWorkerOptions): Promise<FonWorker>;

    get(id: FonId): Promise<string | null>;
    select(sql: string): Promise<FonWorkerRow[]>;

    /** Indexed mode only. */
    lookup(field: string, value: string | number | bigint | boolean): Promise<FonId[] | null>;
    /** Editable mode only. */
    execute(sql: string): Promise<number>;
    /** Editable mode only. */
    serialize(): Promise<string>;

    /** Stop immediately, including an in-flight query. */
    close(): void;
    [Symbol.dispose](): void;
}

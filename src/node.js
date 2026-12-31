import koffi from 'koffi';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import { Buffer } from 'node:buffer';


// ==================== LIBRARY LOADING ====================

// Libraries shipped in the npm package, named by the release workflow. A library built in
// native/target/release takes precedence.
const PREBUILT_LIBS = {
    'win32-x64': 'fon_native-windows-x64.dll',
    'linux-x64': 'libfon_native-linux-x64.so',
    'darwin-arm64': 'libfon_native-macos-arm64.dylib',
};

function resolveLibPath() {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const repoRoot = path.resolve(currentDir, '..');
    const prebuilt = PREBUILT_LIBS[`${process.platform}-${process.arch}`];
    const candidates = [
        path.join(repoRoot, 'native', 'target', 'release', 'fon_native.dll'),
        path.join(repoRoot, 'native', 'target', 'release', 'libfon_native.so'),
        path.join(repoRoot, 'native', 'target', 'release', 'libfon_native.dylib'),
        ...(prebuilt ? [path.join(repoRoot, 'prebuilds', prebuilt)] : []),
    ];
    for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
            return candidate;
        }
    }
    const platform = `${process.platform}-${process.arch}`;
    const reason = prebuilt
        ? `The fon_native library for ${platform} is missing.`
        : `No fon_native library is shipped for ${platform} (shipped: ${Object.keys(PREBUILT_LIBS).join(', ')}).`;
    throw new Error(
        `${reason} Build it from a clone of the repository:\n  cargo build --release --manifest-path native/Cargo.toml\n\nSearched:\n${candidates.join('\n')}`
    );
}

function loadLibrary() {
    const libPath = resolveLibPath();
    try {
        return koffi.load(libPath);
    } catch (cause) {
        throw new Error(`Failed to load ${libPath} on ${process.platform}-${process.arch}: ${cause.message}`, { cause });
    }
}

export const lib = loadLibrary();


export const bytes = Buffer;
export const hasFileSystem = true;
export const ffi = {
    /** @param {string} type */
    out: (type) => koffi.out(koffi.pointer(type)),
    /** @param {string} type */
    output: (type) => type,
    alloc: koffi.alloc,
    decode: koffi.decode,
    free: koffi.free,
};


/** @param {Uint8Array} data @param {number} [start] @param {number} [end] */
export function decodeText(data, start, end) {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    return buffer.toString('utf8', start, end);
}

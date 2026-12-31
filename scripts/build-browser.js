import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { build } from 'esbuild';


const target = 'wasm32-unknown-unknown';
const cargo = ['build', '--release', '--locked', '--target', target, '--manifest-path', 'native/Cargo.toml'];
const threaded = 'native/target/threaded';
const flags = [
    '-Ctarget-feature=+atomics,+bulk-memory',
    '-Clink-arg=--shared-memory',
    '-Clink-arg=--max-memory=4294967296',
    '-Clink-arg=--import-memory',
    '-Clink-arg=--export=__wasm_init_tls',
    '-Clink-arg=--export=__tls_size',
    '-Clink-arg=--export=__tls_align',
    '-Clink-arg=--export=__tls_base',
];


/** @type {import('esbuild').BuildOptions} */
const options = {
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'browser',
    loader: { '.wasm': 'binary' },
    logLevel: 'info',
};
execFileSync('cargo', cargo, { stdio: 'inherit' });
await build({
    ...options,
    alias: { '#wasm-instance': './src/instantiate.js' },
    entryPoints: ['src/index.js'],
    outfile: 'prebuilds/browser.js',
});


if (!process.argv.includes('--single')) {
    execFileSync('cargo', [
        '+nightly-2025-11-15', ...cargo, '-Zbuild-std=std,panic_abort',
        '--target-dir', threaded, '--features', 'web-threads',
    ], {
        stdio: 'inherit',
        env: { ...process.env, RUSTFLAGS: flags.join(' ') },
    });
    execFileSync('wasm-bindgen', [
        '--target', 'web', '--no-typescript', '--out-dir', threaded + '/glue',
        '--out-name', 'core', threaded + '/' + target + '/release/fon_native.wasm',
    ], { stdio: 'inherit' });

    /** @type {import('esbuild').BuildOptions} */
    const shared = {
        ...options,
        alias: {
            '#wasm-instance': './src/instantiate-threaded.js',
            fon: './src/blob.js',
            fon_lifetime: './src/blob.js',
        },
        plugins: [{
            name: 'rayon-worker',
            setup(context) {
                context.onResolve({ filter: /\/workerHelpers\.js$/ }, () => ({
                    path: resolve('src/rayon-pool.js'),
                }));
            },
        }],
    };
    await build({
        ...shared,
        stdin: {
            contents: "export * from './src/index.js'; export { initializePool } from './src/instantiate-threaded.js';",
            resolveDir: process.cwd(),
        },
        outfile: 'prebuilds/threaded.js',
    });
    await build({
        ...shared,
        entryPoints: ['src/rayon-worker.js'],
        outfile: 'prebuilds/rayon-worker.js',
    });
}

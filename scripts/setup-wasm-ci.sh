#!/usr/bin/env bash
set -euo pipefail

rustup target add wasm32-unknown-unknown
rustup toolchain install nightly-2025-11-15 --profile minimal --component rust-src --target wasm32-unknown-unknown

version=0.2.132
archive="wasm-bindgen-$version-x86_64-unknown-linux-musl"
checksum=b541dbefbab6f8aa68dd86bc0f52a3877bd5ef042bc851639616536ead9bc630
cd "$RUNNER_TEMP"
curl --fail --location --retry 3 --output "$archive.tar.gz" \
    "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$version/$archive.tar.gz"
echo "$checksum  $archive.tar.gz" | sha256sum --check
tar -xzf "$archive.tar.gz" "$archive/wasm-bindgen"
echo "$RUNNER_TEMP/$archive" >> "$GITHUB_PATH"

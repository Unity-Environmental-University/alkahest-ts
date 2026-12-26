#!/bin/sh
# The loop is iterative. Temperatures and edges live in a separate heap
# allocation, so every prepared graph only needs a single stack page.
set -eu
exec "${WASM_LD:-wasm-ld}" "$@" -z stack-size=65536

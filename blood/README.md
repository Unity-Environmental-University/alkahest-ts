# Thermal diffusion in Blood

Use this optional entry point when you have many changelog ticks on a fixed
graph. The regular `thermalStep` remains available for changing graphs.
Compile the trusted module once, then prepare a separate stepper per graph.

```js
import { readFileSync } from "node:fs"
import { buildThermalGraph } from "alkahest"
import { prepareBloodThermal } from "alkahest/blood"

const bytes = readFileSync(new URL(import.meta.resolve("alkahest/thermal.wasm")))
const module = await WebAssembly.compile(bytes)
const graph = buildThermalGraph([{ id: "core", phase: "salt" }], [])
const step = prepareBloodThermal(module, graph)
step([{ nodeId: "core", kind: "fluid-recompile" }])
step() // cool for one tick
```

In a browser, supply the module from `WebAssembly.compileStreaming(fetch(url))`
with the file served as `application/wasm`. Re-prepare after changing the node
map, node identities, edge order, conductance or cross-cut flags. No checks
for topology changes run in the hot path. Temperatures can change freely.

The adapter packs endpoint IDs and directional conductances once. Each tick
uses the original event emitter, copies live temperatures in, runs all four
Euler substeps in Blood and writes back to the same nodes. Missing endpoints
share a zero-temperature slot that is never updated. The instance owns
16 × (nodes + 1) + 24 × edges bytes of workspace plus the Wasm runtime,
stack and page rounding. Each instance starts with two 64 KiB pages,
including one for the stack. Drop the stepper to release it to the GC.

## Reproduce

Run from the repository root with Node 24 and the checked-in module.

```sh
npm ci
npm test
npm run bench:blood
```

To rebuild on Linux or macOS, install [Blood](https://github.com/anomalyco/blood) 0.0.23,
Clang and wasm-ld (both 19.1.7 here). Use `BLOOD_CC` and `BLOOD_WASM_LD`
if the binaries are not on PATH under their standard names.

```sh
(cd blood && blood test && blood check && blood lint)
npm run build:blood
git diff --exit-code -- blood/thermal.wasm
```

The benchmark uses a synthetic graph with three outgoing edges per node,
one event per tick, 12 warmup batches and 39 timed batches per variant in
rotating order. Each batch performs 10,000 / node count ticks. It checks
all temperatures after every batch. Times include host copies and exclude
compilation, graph construction and preparation. Setup time includes
instantiation and packing, measured separately. The packed JavaScript
control isolates the benefit of indexing from that of compiling the loop.
Sizes count the minified consumer entry point and, for Blood, the separately
compressed Wasm resource. They exclude graph construction shared by both.

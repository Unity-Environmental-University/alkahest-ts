import { edgeConductance, emitHeat, type ChangelogEvent, type ThermalGraph } from "./thermal.js"

interface ThermalExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  __wasm_call_ctors(): void
  blood_alloc(bytes: number, alignment: number): number
  propagate(t: number, count: number, delta: number, scratchCount: number,
            ends: number, endpoints: number, weights: number, coefficients: number): void
}

/**
 * Prepare a stepper for a fixed topology. Re-prepare after changing nodes,
 * edges or conductances. Temperatures stay live on the original node objects.
 * Each stepper owns its instance and one allocation for its whole lifetime.
 */
export function prepareBloodThermal(module: WebAssembly.Module, graph: ThermalGraph) {
  const wasm = new WebAssembly.Instance(module).exports as ThermalExports
  wasm.__wasm_call_ctors()
  const nodes = [...graph.nodes.values()]
  const ids = new Map<string, number>()
  for (const id of graph.nodes.keys()) ids.set(id, ids.size)
  const n = nodes.length + 1 // sentinel for missing endpoints, always cold
  const m = 2 * graph.edges.length
  const bytes = 16 * n + 12 * m
  if (bytes > 0x7fff_ffff) throw new RangeError("Thermal graph exceeds wasm32 workspace")
  const base = wasm.blood_alloc(bytes, 16) >>> 0
  if (!base) throw new RangeError("Unable to allocate thermal workspace")
  const temperature = new Float64Array(wasm.memory.buffer, base, n)
  const delta = base + 8 * n
  const weights = new Float64Array(wasm.memory.buffer, delta + 8 * n, m)
  const ends = new Uint32Array(wasm.memory.buffer, weights.byteOffset + weights.byteLength, m)
  temperature[n - 1] = 0
  graph.edges.forEach((edge, i) => {
    ends[2 * i] = ids.get(edge.from) ?? n - 1
    ends[2 * i + 1] = ids.get(edge.to) ?? n - 1
    weights[2 * i] = edgeConductance(edge, true)
    weights[2 * i + 1] = edgeConductance(edge, false)
  })

  return function step(events: readonly ChangelogEvent[] = []): void {
    for (const event of events) emitHeat(graph, event.nodeId, event.kind)
    for (let i = 0; i < nodes.length; i++) temperature[i] = nodes[i].temperature
    wasm.propagate(base, n, delta, n, ends.byteOffset, m, weights.byteOffset, m)
    for (let i = 0; i < nodes.length; i++) nodes[i].temperature = temperature[i]
  }
}

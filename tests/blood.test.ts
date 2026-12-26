import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import { prepareBloodThermal } from "../src/blood.js"
import { buildThermalGraph, snapshot, thermalStep, type ChangelogEvent, type ThermalGraph } from "../src/thermal.js"

const wasm = new WebAssembly.Module(readFileSync(new URL("../blood/thermal.wasm", import.meta.url)))

function compare(graph: ThermalGraph, ticks: number) {
  const ref = structuredClone(graph)
  const step = prepareBloodThermal(wasm, graph)
  for (let tick = 0; tick < ticks; tick++) {
    const events: ChangelogEvent[] = tick % 4 === 0 ? [] : [
      { nodeId: "0", kind: "salt-type-change" },
      { nodeId: String(tick % 5), kind: "fluid-recompile" },
      { nodeId: "absent", kind: "fluid-recompile" },
    ]
    // A caller can still modify temperatures between ticks.
    if (tick === 3 && graph.nodes.has("0")) {
      graph.nodes.get("0")!.temperature = ref.nodes.get("0")!.temperature = 7.25
    }
    thermalStep(ref, events)
    step(events)
    expect(snapshot(graph, tick)).toEqual(snapshot(ref, tick))
  }
}

test("empty, isolated, self, parallel, cross-cut and dangling edges", () => {
  compare(buildThermalGraph([], []), 10)
  compare(buildThermalGraph([{ id: "0", phase: "salt" }], []), 10)
  const graph = buildThermalGraph([{ id: "0", phase: "glass" }, { id: "1", phase: "fluid" }], [])
  graph.edges.push(
    { from: "0", to: "0", conductance: 0.7 },
    { from: "1", to: "0", conductance: 1, crossCut: true },
    { from: "1", to: "0", conductance: 0.3 },
    { from: "absent", to: "0", conductance: 0.5 },
    { from: "1", to: "absent", conductance: 0.25 },
  )
  compare(graph, 80)
})

test("deterministic multigraphs preserve exact temperatures and phases", () => {
  let seed = 42
  const next = () => seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  for (const n of [1, 7, 32, 211]) {
    const nodes = Array.from({ length: n }, (_, i) =>
      ({ id: String(i), phase: "salt" as const, temperature: next() / 2 ** 28 }))
    const graph = buildThermalGraph(nodes, [])
    for (let i = 0; i < n * 4; i++) graph.edges.push({
      from: String(next() % n), to: String(next() % n),
      conductance: next() / 2 ** 32, crossCut: i % 11 === 0,
    })
    compare(graph, 30)
  }
})

test("two instances cannot overwrite one another, even after growth", () => {
  const small = buildThermalGraph([{ id: "0", phase: "salt", temperature: 1 }], [])
  const step = prepareBloodThermal(wasm, small)
  const large = buildThermalGraph(Array.from({ length: 100000 }, (_, i) =>
    ({ id: String(i), phase: "glass", temperature: 0 })), [])
  prepareBloodThermal(wasm, large)([{ nodeId: "0", kind: "salt-type-change" }])
  step()
  expect(small.nodes.get("0")!.temperature).toBeCloseTo(0.992 ** 4, 14)
  expect(large.nodes.get("0")!.temperature).toBeCloseTo(2.5 * 0.992 ** 4, 14)
})

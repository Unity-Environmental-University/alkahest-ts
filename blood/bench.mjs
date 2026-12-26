// Run via npm run bench:blood. Only graph construction and one-time setup
// are excluded from the step timings. No minimum speed is asserted.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { buildSync } from 'esbuild'
import { prepareBloodThermal } from '../dist/blood.js'
import { buildThermalGraph, thermalStep, emitHeat } from '../dist/thermal.js'

const bytes = readFileSync(new URL('./thermal.wasm', import.meta.url))
const start = performance.now()
const wasm = await WebAssembly.compile(bytes)
console.log(process.version, process.platform, process.arch, 'compile ms', performance.now() - start)

// Control for data layout. Same flat graph and temperature round trip as Blood.
function packed(graph) {
  const nodes = [...graph.nodes.values()]
  const id = new Map([...graph.nodes.keys()].map((key, i) => [key, i]))
  const n = nodes.length
  const t = new Float64Array(n + 1), d = new Float64Array(n + 1)
  const ends = new Uint32Array(graph.edges.length * 2), w = new Float64Array(ends.length)
  graph.edges.forEach((e, i) => {
    ends[2*i] = id.get(e.from) ?? n
    ends[2*i+1] = id.get(e.to) ?? n
    w[2*i] = e.crossCut ? 0.55 : e.conductance
    w[2*i+1] = e.crossCut ? 0.55 : e.conductance * 0.3
  })
  return events => {
    for (const e of events) emitHeat(graph, e.nodeId, e.kind)
    for (let i = 0; i < n; i++) t[i] = nodes[i].temperature
    for (let k = 0; k < 4; k++) {
      d.fill(0)
      for (let i = 0; i < ends.length; i += 2) {
        const a = ends[i], b = ends[i+1]
        const forward = w[i] * (t[a] - t[b]) * 0.1
        const backward = w[i+1] * (t[b] - t[a]) * 0.1
        d[b] += forward
        d[a] -= forward
        d[a] += backward
        d[b] -= backward
      }
      for (let i = 0; i < n; i++) t[i] = Math.max(0, t[i] + d[i] - 0.08 * t[i] * 0.1)
    }
    for (let i = 0; i < n; i++) nodes[i].temperature = t[i]
  }
}

function fixture(n) {
  return buildThermalGraph(
    Array.from({ length: n }, (_, i) => ({ id: 'node' + i, temperature: i % 9, phase: 'salt' })),
    Array.from({ length: n * 3 }, (_, i) => ({
      from: 'node' + (i % n), to: 'node' + ((i + 1 + Math.floor(i / n) * 7) % n),
    })),
  )
}

const rows = []
for (const n of [100, 1000, 10000]) {
  const batch = 10000 / n
  const input = Array.from({ length: batch }, (_, i) => [{ nodeId: 'node'+i, kind: 'fluid-recompile' }])
  const variants = [
    ['Map TS', graph => events => thermalStep(graph, events)],
    ['packed JS', packed],
    ['Blood', graph => prepareBloodThermal(wasm, graph)],
  ].map(([name, prepare]) => {
    const graph = fixture(n)
    const setup = []
    let step
    for (let i = 0; i < 9; i++) {
      const t = performance.now()
      step = prepare(graph)
      setup.push(performance.now() - t)
    }
    return { name, graph, step, setup: setup.sort((a,b) => a-b)[4], samples: [] }
  })
  for (let r = 0; r < 51; r++) {
    for (let k = 0; k < variants.length; k++) {
      const { step, samples } = variants[(r+k) % variants.length]
      const t = performance.now()
      for (const events of input) step(events)
      if (r >= 12) samples.push((performance.now() - t) / batch)
    }
    for (const v of variants.slice(1)) {
      for (const [id, node] of v.graph.nodes)
        assert.equal(node.temperature, variants[0].graph.nodes.get(id).temperature)
    }
  }
  for (const { name, setup, samples } of variants) {
    samples.sort((a,b) => a-b)
    rows.push({ nodes: n, edges: n*3, name, setupMs: +setup.toFixed(4),
      medianMs: +samples[19].toFixed(5), p95Ms: +samples[37].toFixed(5) })
  }
}
console.table(rows)

// Compare the two entry points a consumer would import, including emitHeat.
// The independent wasm resource is compressed separately.
function bundle(contents) {
  return buildSync({ stdin: { contents, resolveDir: process.cwd() },
    write: false, bundle: true, minify: true, format: 'esm', target: 'es2022' }).outputFiles[0].contents
}
function size(label, ...files) {
  const sum = fn => files.reduce((s, f) => s + fn(f).length, 0)
  return { label, bytes: sum(f => f), gzip: sum(f => gzipSync(f, { level: 9 })) }
}
const host = bundle('export { prepareBloodThermal } from "./dist/blood.js"')
console.table([
  size('thermalStep', bundle('export { thermalStep } from "./dist/thermal.js"')),
  size('Blood host', host), size('Wasm', bytes), size('Blood total', host, bytes),
])

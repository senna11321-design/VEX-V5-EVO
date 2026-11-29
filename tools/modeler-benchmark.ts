/**
 * Repeatable Part Lab kernel benchmark (ADR 0003 gate): rebuilds a
 * 260 × 130 × 3 mm plate with 200 Ø4.2 mm holes on the 0.5 in pitch.
 * Prints JSON with per-run times; target ≤ 500 ms per rebuild.
 * Usage: npm run modeler:benchmark
 */
import {
  createDefaultPartDesign,
  loadManifoldBackend,
  makeVexHalfInchPattern,
  meshMassProperties,
  rectangleSketch,
  type PartDesign,
} from "../packages/core/src/index.js";

const runs = 5;
const started = performance.now();
const backend = await loadManifoldBackend();
const init_ms = performance.now() - started;
const design: PartDesign = {
  ...createDefaultPartDesign(),
  sketches: [rectangleSketch("sketch-1", "Base", 0.26, 0.13)],
  features: [
    { id: "extrude-1", name: "Extrude", type: "extrude", sketchId: "sketch-1", depth_m: 0.003 },
    makeVexHalfInchPattern("holes", 20, 10, 0.0042),
  ],
};
const times_ms: number[] = [];
let volume_m3 = 0;
for (let run = 0; run < runs; run += 1) {
  const start = performance.now();
  const mesh = backend.buildMesh(design);
  times_ms.push(Math.round((performance.now() - start) * 10) / 10);
  volume_m3 = meshMassProperties(mesh, 1).volume_m3;
}
const host = (globalThis as { process?: { version: string; platform: string; arch: string } }).process;
// Hand check: 0.26 · 0.13 · 0.003 − 200 · π · 0.0021² · 0.003 = 9.30873e-5 m³
console.log(JSON.stringify({
  node: host?.version,
  platform: host === undefined ? undefined : `${host.platform}-${host.arch}`,
  kernel: backend.id,
  init_ms: Math.round(init_ms),
  rebuild_ms: times_ms,
  volume_m3,
  expectedVolume_m3: 0.26 * 0.13 * 0.003 - 200 * Math.PI * 0.0021 ** 2 * 0.003,
  targetRebuild_ms: 500,
}, null, 2));

# ADR 0003: CAD kernel

- Status: Accepted (Step 2, 2026-11-29). Supersedes the interim
  "no kernel selected" status.
- Decision: The adoption gate **failed** for the OpenCascade-based candidate on
  interactive rebuild time. The modeler uses the documented fallback:
  [manifold-3d](https://www.npmjs.com/package/manifold-3d) (Apache-2.0) for
  2D profile booleans and extrusion, lazy-loaded behind the kernel-neutral
  `PartGeometryBackend`. The existing Earcut `PolygonExtrusionBackend` remains
  a no-WASM fallback for plates with through-holes only. 3D edge fillets and
  STEP export are **not supported** (see `LIMITATIONS.md`).

## Options considered

| Option | Licence (npm metadata, checked 2026-11-29) | Notes |
|---|---|---|
| [replicad](https://www.npmjs.com/package/replicad) 1.2.1 over [replicad-opencascadejs](https://www.npmjs.com/package/replicad-opencascadejs) 1.2.1 | MIT wrapper; kernel build LGPL-2.1-only | Full B-rep: sketch, extrude, cut, fillet, STL, STEP. Maintained (published 2026-11-06). |
| [opencascade.js](https://www.npmjs.com/package/opencascade.js) 1.1.1 | LGPL-2.1-only | Last published 2023-03-23; 2.0 is still beta in the [repository](https://github.com/donalffons/opencascade.js). replicad ships a maintained custom build, so the raw package was not spiked separately. |
| [manifold-3d](https://www.npmjs.com/package/manifold-3d) 3.5.5 | Apache-2.0 | Mesh kernel with guaranteed-manifold booleans ([project](https://github.com/elalish/manifold)). Has 2D `CrossSection` booleans and extrusion. No fillets, no STEP. |
| CadQuery / build123d | Apache-2.0 | Python runtimes. They would need Pyodide or a server, so they were rejected for a web-first, offline-capable modeler without a spike. |

## Gate results

The criteria were approved in the Step 2 Phase A proposal. They were measured
on the development machine: Apple M4, 24 GB RAM, macOS 26.6, Node.js 24.22.3.
The scripts are reproduced in the Step 2 pull request description. A slower
mid-range laptop is expected to be slower still, so these numbers are a best
case.

| Criterion | Target | replicad + OCCT | manifold-3d |
|---|---|---|---|
| Licence compatible with Apache-2.0 app | yes | yes, with LGPL obligations (relinkable WASM, notice) | yes |
| Lazy chunk size (gzip -9) | ≤ 10 MB | 7.19 MB (`replicad_single.wasm`, 22.9 MB raw) | 0.21 MB (`manifold.wasm`, 0.54 MB raw) |
| Kernel init (Node, warm disk) | ≤ 5 s | 0.14 s | < 0.05 s |
| Rebuild 260 × 130 × 3 mm plate with 200 holes (0.5 in pitch) | ≤ 500 ms | **2.45–3.04 s** (one compound cut); 11.6 s via 2D profile booleans | **105–135 ms** |
| Sketch / extrude / cut / fillet | all | all; volume of a 28-hole filleted plate matched the hand calculation to 1e-9 | sketch/extrude/cut; corner fillets only as 2D sketch arcs |
| STL / 3MF / STEP | STL + 3MF required, STEP if possible | STL, STEP | mesh only (STL/3MF written by our exporters) |

Hand check for the OCCT fillet result: a 100 × 60 × 3 mm plate, minus 28
holes of r = 2.1 mm, minus a 20 × 4 mm slot with r = 2 mm ends, gives
16 558.529 mm³. Four r = 2 mm vertical fillets remove
4 · (r² − πr²/4) · t = 10.301 mm³. Expected 16 548.228 mm³; measured
16 548.228 mm³.

The manifold-3d 200-hole volume was 93 100.69 mm³. The exact-circle value is
93 087.35 mm³, a +0.014 % difference from 64-segment circles. The modeler
removes this bias with area-preserving polygons (see `LIMITATIONS.md`).

## Consequences

- All features are prismatic along the sketch normal: extrude, cut, hole,
  hole pattern, and corner fillets applied to sketch vertices. This covers
  plates, gussets, and spacers made from flat stock. It does not cover lofts,
  revolves, or 3D edge fillets.
- Saved documents stay kernel-neutral (`docs/MODELER.md`), so the OCCT path
  can be added later as an optional, worker-hosted backend for STEP export and
  3D fillets without migrating files. Revisit that if users need STEP, or if a
  faster OCCT build appears.
- The kernel WASM is fetched only when the modeler or the simulator part view
  needs geometry (dynamic `import()`).
- Kernel-specific types stay inside the backend module. The headless core and
  builder contracts never expose them.

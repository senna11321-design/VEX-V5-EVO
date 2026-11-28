# ADR 0003: CAD kernel

- Status: No B-rep CAD kernel selected; Step 2 starter backend is a limited
  polygon-extrusion mesh adapter pending the evaluation below.
- Decision: Keep `PartGeometryBackend` kernel-neutral. The initial app uses
  Earcut for flat polygon triangulation and fflate for 3MF packaging. Do not
  treat this starter mesh workflow as a general CAD kernel.

## Options considered

| Option | Benefits | Risks to resolve |
|---|---|---|
| OpenCascade.js | OpenCascade kernel capabilities can potentially run in a browser/WASM workflow and share the web-first deployment | Verify project maintenance, license, browser memory/performance, supported operations, and STEP/STL/3MF export coverage |
| CadQuery | High-level parametric API built around OpenCascade | Python runtime and browser integration boundary; verify packaging and interactive latency |
| build123d | Modern Python modeling API over OpenCascade | Python runtime and browser integration boundary; verify required operation/export support, maturity, and packaging |

## Rationale and acceptance gate

OpenCascade.js remains the first B-rep candidate because its published project
describes a JavaScript/WebAssembly port. Its repository currently identifies
the package as LGPL-2.1-only and a 2.0 beta; packaging and license obligations
need review before adoption. The current modeler does not depend on it. Verify
sketch/extrude/cut/fillet APIs, robust booleans, STL/3MF output, round-trip
loading, bundle size, and representative-laptop memory/performance first.
The current project and package facts are documented in the
[OpenCascade.js repository](https://github.com/donalffons/opencascade.js) and
[package metadata](https://github.com/donalffons/opencascade.js/blob/master/package.json).

The interim mesh backend deliberately implements only rectangular extrusion
and circular hole patterns. Earcut documents that polygon rings must be valid
and that triangulation is not guaranteed for invalid/self-crossing input; the
part validator rejects hole overlap and out-of-bound holes before meshing.
See the [Earcut project](https://github.com/mapbox/earcut) for its algorithm
scope. fflate provides the browser ZIP writer used for the 3MF package.

Kernel-specific geometry stays behind the modeler adapter; neither the headless
core nor builder data contracts should expose kernel-native types.

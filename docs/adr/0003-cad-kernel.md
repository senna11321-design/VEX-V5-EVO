# ADR 0003: CAD kernel

- Status: Accepted as a Step 2 evaluation direction; production adoption is
  conditional on a browser and export prototype.
- Decision: Evaluate OpenCascade.js first, behind a modeler-owned CAD adapter.
  No CAD dependency is added in Step 0.

## Options considered

| Option | Benefits | Risks to resolve |
|---|---|---|
| OpenCascade.js | OpenCascade kernel capabilities can potentially run in a browser/WASM workflow and share the web-first deployment | Verify project maintenance, license, browser memory/performance, supported operations, and STEP/STL/3MF export coverage |
| CadQuery | High-level parametric API built around OpenCascade | Python runtime and browser integration boundary; verify packaging and interactive latency |
| build123d | Modern Python modeling API over OpenCascade | Python runtime and browser integration boundary; verify required operation/export support, maturity, and packaging |

## Rationale and acceptance gate

OpenCascade.js is the first candidate because a browser-compatible kernel best
fits the web-first modeler. This is not a claim that the current binding
supports every requested operation or export. Before Step 2 adopts it, verify
license obligations, sketch/extrude/cut/fillet operations, robust booleans,
valid STL and 3MF output, round-trip loading, and a representative laptop
memory/performance budget. Revisit this ADR if it fails.

Kernel-specific geometry stays behind the modeler adapter; neither the headless
core nor builder data contracts should expose kernel-native types.

# ADR 0002: Physics engine

- Status: Accepted as a Step 1 evaluation direction; production adoption is
  conditional on the integration spike.
- Decision: Evaluate Rapier 3D through its JavaScript/WASM interface first,
  behind a narrow engine adapter. Do not add it to the Step 0 dependencies.

## Options considered

| Option | Benefits | Risks to resolve |
|---|---|---|
| Rapier (WASM) | Browser-oriented bindings and a TypeScript integration path; rigid-body and joint feature set | Verify contact stability, joint behavior, supported constraints, reproducibility, browser performance, and data interchange for this use case |
| MuJoCo | Robotics-oriented modeling and simulation capabilities | Verify TypeScript/browser bindings, WASM/native packaging, license, required contact behavior, and determinism |
| Bullet | Mature rigid-body engine with a broad ecosystem | C++/WASM integration and packaging; verify joints, contacts, reproducibility, and maintenance of the selected binding |
| Custom engine | Complete control over the desired abstractions | Highest implementation, validation, and maintenance burden; not preferred absent a demonstrated engine gap |

## Rationale and acceptance gate

Rapier's WASM path is the most direct candidate for a TypeScript web-first
application, but suitability has not been demonstrated. Before Step 1 commits
to it, run a small headless prototype covering fixed-step execution, a jointed
mechanism, stacked contacts, fastener removal, cross-platform repeatability,
and licensing/distribution. Compare measured results against hand-calculated
tests. If the prototype fails a required behavior, revise this ADR before
building the physics layer.

VEX-specific motor, gearing, sensor, fastener, and damage models remain
application-owned data and logic; an engine must not silently define those
semantics.

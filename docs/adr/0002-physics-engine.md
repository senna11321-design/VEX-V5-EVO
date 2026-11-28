# ADR 0002: Physics engine

- Status: Rapier 3D WASM selected for the Step 1 headless physics core. Revisit
  if the listed limitations block later product requirements.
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
application. The Step 1 headless prototype now covers fixed-step execution,
joint creation/removal, stable stacked contacts, an off-center toppling force,
local same-world snapshot repeatability, and hand-calculated motor, drivetrain,
wheel, battery, impulse, and momentum cases. Rapier is MIT/Apache-2.0 licensed;
the package is an ordinary npm dependency. The integration checks passed on
Ubuntu, Windows, and macOS in [CI run 46182724811](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46182724811).

The adapter deliberately treats VEX-specific behavior as application-owned data.
See [`PHYSICS.md`](../PHYSICS.md) for the equations and
[`LIMITATIONS.md`](../LIMITATIONS.md) for known limits, including joint-load
reporting not exposed by the JS binding.

VEX-specific motor, gearing, sensor, fastener, and damage models remain
application-owned data and logic; an engine must not silently define those
semantics.

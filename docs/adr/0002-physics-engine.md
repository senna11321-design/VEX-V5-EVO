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

## Cross-platform determinism (Step 1 deliverable, 2026-12-02)

- **Package:** `@dimforge/rapier3d-deterministic-compat` 0.21.0, the
  deterministic build of the same Rapier release as the
  `@dimforge/rapier3d-compat` 0.21.0 used before (same JavaScript API; only the
  import changed). Licence Apache-2.0, checked with `npm view` on 2026-12-02. It
  is pinned to an exact version because a Rapier upgrade changes every replay.
- **JavaScript maths:** Rapier's determinism guide
  (https://rapier.rs/docs/user_guides/javascript/determinism/) requires the
  inputs to come from deterministic operations and names `Math.sin`/`Math.cos`
  as not deterministic. Measured: V8 in Node 24.22.3 gives different bits for
  `sin`, `cos`, `tan`, `atan2`, `asin`, `acos`, `exp`, `log` and `pow` on arm64
  and x64 (`sqrt` and `hypot` agreed). The same robot recording diverged at tick
  746 on the two CPUs with the deterministic Rapier build alone. V8 ports
  fdlibm too; its arm64 build fuses multiply-adds, its x64 build does not. EVO
  therefore ports fdlibm's sin, cos, atan and atan2 to
  `packages/core/src/physics/det-math.ts` (exact `+ − × ÷` only). They equal
  V8's x64 results bit for bit (0 differences in 420 005 checked values), so
  results on x64, including every CI runner, are unchanged, and arm64 now
  matches them. ESLint bans the `Math` versions and `**` in simulation folders.
  With both, the full state is bit-identical on arm64 and x64.
- **Check:** `packages/core/test/determinism.test.ts`, run as its own CI step on
  all three OS (`.github/workflows/ci.yml`).

VEX-specific motor, gearing, sensor, fastener, and damage models remain
application-owned data and logic; an engine must not silently define those
semantics.

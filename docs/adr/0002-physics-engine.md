# ADR 0002: Physics engine

- Status: Proposed for Step 1 evaluation.
- Decision: Evaluate MuJoCo behind a narrow adapter.

## Alternatives considered

| Option | Advantages | Risks |
|---|---|---|
| Rapier | Rust-native; 2D/3D support | Robotics/contact behavior must be tested |
| MuJoCo | Robotics-oriented; headless; joint and contact support | Native integration and distribution must be verified |
| Bullet | Mature rigid-body ecosystem | C++ bindings and packaging add complexity |
| Custom engine | Full control | High correctness and maintenance cost |

## Rationale

MuJoCo is suitable for a robotics-oriented candidate, but no engine dependency is approved or installed in Step 0.

Before Step 1 relies on it, verify the license, native bindings, cross-platform builds, fixed-step behavior, determinism, contacts, joints, and test support.

VEX-specific motor, gear, fastener, and damage behavior must be separate from engine internals.

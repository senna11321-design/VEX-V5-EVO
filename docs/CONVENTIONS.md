# Conventions

## Coordinate system

Use a right-handed coordinate system:

- `+X`: field length direction
- `+Y`: field width direction
- `+Z`: up

A position is `(x, y, z)`. Rotations use right-handed radians about X, Y, and Z.

## Internal units

Internal values use SI units:

- Length: metres
- Mass: kilograms
- Time: seconds
- Force: newtons
- Torque: newton-metres
- Angle: radians
- Angular speed: radians per second

Convert to inches only in UI, import/export boundaries, or user-facing diagnostics.

## Fixed timestep

Physics uses a fixed step of `1 / 240` seconds by default. Rendering runs independently at a 60 Hz target and interpolates between snapshots.

## Approximations

Every approximation must be explicitly documented.

Use this comment format:

```rust
// APPROXIMATION:
// Description: Simplified physical behavior.
// Reason: Full physical model is not implemented.
// Impact: May affect simulation accuracy.
// TODO: Replace with validated implementation.

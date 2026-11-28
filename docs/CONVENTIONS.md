# Conventions

## Coordinate system and handedness

Use one right-handed world frame throughout the application:

- `+X`: field length direction
- `+Y`: field width direction
- `+Z`: vertically upward

Positions and directions are ordered `(x, y, z)`. Positive rotations follow the
right-hand rule. `rotation_xyz_rad` in serialized transforms means intrinsic
X-then-Y-then-Z Euler rotations, in radians; prefer quaternions internally
where interpolation or composition requires them. Define any format-specific
rotation mapping explicitly rather than inferring it from a library default.

## Internal units

Use SI units internally and in canonical data:

- Length: metres (`m`)
- Mass: kilograms (`kg`)
- Time: seconds (`s`)
- Force: newtons (`N`)
- Torque: newton-metres (`N m`)
- Angle: radians (`rad`)
- Angular speed: radians per second (`rad/s`)
- Stress/modulus: pascals (`Pa`)
- Current: amperes (`A`)
- Voltage: volts (`V`)
- Energy: joules (`J`)

Use unit suffixes in serialized property names. Convert to inches only at UI,
import/export, or user-facing diagnostic boundaries. Unit conversions must be
explicit and tested.

## Simulation and rendering timing

The default physics step is exactly `1/240 s`; the render target is 60 Hz and is
independent of physics. Render interpolation must not mutate authoritative
simulation state. The headless physics loop is implemented; a rendered
simulation loop remains future UI work.

## Data and numeric policy

Every persisted format includes an integer `schemaVersion`. Use finite values
and validate semantic relationships (for example kinetic friction must not
exceed static friction where the chosen model requires that relationship).
JSON Schema handles structural constraints; domain validators handle
cross-field and physical constraints.

## Approximation policy

Do not present an unvalidated model or measurement as exact. For every
approximation in implementation code, use this marker and list the behavior in
`docs/LIMITATIONS.md`:

```ts
// APPROXIMATION:
// Description: ...
// Reason: ...
// Impact: ...
```

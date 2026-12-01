# Physics core

## Scope and runtime

`packages/core/src/physics` is headless TypeScript over Rapier 3D's JavaScript/WASM
binding. It owns the 240 Hz stepping contract, SI-unit adapter, motor and
battery models, transmission math, wheel slip/friction, joints, connection/part
damage, sensors, and replay input validation. Rendering and browser/desktop APIs
are outside the core.

Run the interactive-free, headless V5-oriented scenario from the repository root:

```sh
npm ci
npm run physics:demo
```

The demo prints JSON with robot/pin travel, current, terminal voltage, motor
temperature, and contact events. Its model status is `synthetic-example`; it is
for exercising the engine, not a calibrated prediction of a physical robot.

Modeled parts feed data-driven mass properties through the kernel-neutral
modeler bridge. Rapier keeps the part origin separate from its world-space
center of mass and accepts diagonal inertia values. The current modeler exports
an analytic hole-adjusted inertia diagonal, while collision still uses its
rectangular bounding box. See the modeler limitations for the consequences.

## V5 Classroom Super Kit data

`packages/core/data/v5-classroom-super-kit.json` contains sourced product facts
used by Step 1: six V5 Smart Motors; approximate 100, 200, and 600 RPM motor
cartridge speeds; a 2.1 N m stall torque for the 100 RPM cartridge; 2.5 A motor
stall-current limit; the three motor encoder resolutions; the 12.8 V, 20 A V5
battery; and the wheel, gear, sprocket, and sensor choices listed for the kit.
The source URLs are stored alongside the data. The motor speed is explicitly
approximate in VEX's specification. [Kit contents](https://www.vexrobotics.com/v5-classroom-super-kit.html),
[V5 Smart Motor specifications](https://kb.vex.com/hc/en-us/articles/360044325872-Understanding-V5-Smart-Motor-11W-Performance),
[V5 battery specifications](https://kb.vex.com/hc/en-us/articles/360060529912-Understanding-the-V5-Robot-Battery).

VEX describes its battery/Brain system as preserving motor output at low charge.
The kit profile therefore uses the data-driven `regulated` battery mode by
default. A separate `thevenin` mode models voltage sag for other measured battery
systems using `V = V_nominal - I R_internal`; it must be configured with measured
resistance and a solver iteration count.

The motor's official stall torque, current limit, voltage, and approximate speed
do not provide a complete machine-readable torque/current curve or thermal
constants. The runnable fixture uses explicit synthetic values for the missing
curve and thermal/electrical parameters and labels them as such. A user's
calibrated data can replace that fixture without changing the engine.

## Equations and assumptions

### Motors and battery

- The supplied torque/speed table is linearly interpolated between its points.
  Requested torque is `command × curveTorque(|ω|) × min(1, V_bus / V_nominal)`.
- Current is estimated from the configured stall values:
  `I = min(I_limit, |τ| × I_stall / τ_stall)`. This is a configurable
  approximation, not a measured V5 motor current curve.
- Thermal state uses one lumped temperature node and explicit Euler integration:
  `T_next = T + Δt × (I² R_w - (T - T_ambient) / R_th) / C_th`.
  Temperature/current derating levels are data; the fixture uses synthetic
  thresholds. The VEX-published derating percentages are represented as model
  data, but threshold temperatures require measurement.
- The regulated battery mode holds the configured nominal bus voltage and
  proportionally limits motor outputs when total current exceeds the configured
  pack limit. The Thevenin mode iterates a data-configured number of times over
  `V_bus = max(V_min, V_nominal - R_internal × min(I_total, I_pack_limit))`.

### Gearing and wheels

- For motor-to-output ratio `r`, `ω_output = ω_motor / r` and
  `τ_output = τ_motor × r × efficiency`.
- Gear and chain ratios are driven teeth divided by driving teeth. Belt ratio is
  driven pitch diameter divided by driving pitch diameter.
- Wheel surface speed is `v_surface = radius × angularSpeed`; slip is
  `v_slip = v_surface - v_ground`. Friction force is limited by the configured
  material-pair coefficient times normal load. Static friction applies while
  sticking; kinetic friction applies after the model reports slip.
- Mecanum inverse kinematics uses configured wheel signs, radius, and yaw lever
  arm. It assumes ideal rollers; roller wear, uneven load, and slip need
  calibration.

### Damage, sensors, and replay

- Impulse loads convert to average tick load as `F = J / Δt` and
  `τ = angularImpulse / Δt`. A connection breaks when tension, shear, or torque
  reaches its configured strength threshold. Part state changes at supplied
  stress and bend-moment thresholds.
- Rapier contact-force events are returned in the step report. The JavaScript
  API does not expose impulse-joint reaction impulses, so callers must submit
  derived/measured connection loads with `recordConnectionLoad`. The engine does
  not claim to infer structural stress from CAD geometry.
- Motor encoder angles are quantized to configured ticks/revolution. Gyro drift
  and distance noise use data-configured uniform noise and a seeded integer PRNG;
  no calibrated V5 noise distribution is claimed. The Super Kit's listed
  sensors do not include an inertial sensor, so gyro is an optional generic model.
- Replay inputs are ordered by fixed tick and carry a seed. Rapier documents
  cross-platform determinism when initialization data and operation order match
  and the initial values themselves come from deterministic operations; it warns
  that `Math.sin` and `Math.cos` are not
  ([Rapier determinism](https://rapier.rs/docs/user_guides/javascript/determinism/)).
  EVO uses Rapier's deterministic build (ADR 0002) and `physics/det-math.ts`
  (fdlibm sin/cos/atan/atan2 in exact `+ − × ÷`) for every angle in simulation
  code; ESLint enforces it.
- **State hash.** `hashPoses` rounds each body's position to 1 µm and each
  quaternion component to 1e-6 (q and −q folded so w ≥ 0), sorts by id, and
  takes a 64-bit FNV-1a hash. `OverrideFieldSim.stateHash()` hashes every robot,
  Pin and Cup. `test/determinism.test.ts` plays a fixed input recording (the red
  robot pushes three Pins, turns and drives on, 4 s) and compares the hash after
  each simulated second with `test/golden/determinism-replay.json`; CI runs it as
  its own step on Ubuntu, Windows and macOS.

Every simplification that changes physical behavior is marked `// APPROXIMATION:`
in code and summarized in [`LIMITATIONS.md`](./LIMITATIONS.md). The runnable
scenario and its values are in `packages/core/data/physics-demo.json`.

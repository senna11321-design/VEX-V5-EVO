# Limitations

## Step 1 physics core

- The V5 Classroom Super Kit profile records sourced catalog facts, but the
  runnable robot, chassis, pin, and floor fixture is synthetic and is not a
  calibrated prediction of a real classroom robot.
- The V5 motor torque/current curve, winding resistance, and thermal constants
  are not available as measured data in the fixture. The code linearly
  interpolates supplied motor points, estimates current from stall values, and
  uses a single thermal node. The fixture's curve and thermal thresholds are
  synthetic.
- Wheel friction is Coulomb-limited with one traction direction per wheel.
  The runnable scenario applies summed wheel traction at the chassis center;
  it does not model wheel spin, load transfer, suspension, or chassis pitch.
- VEX's published thermal derating percentages are represented as data, but
  the threshold temperatures are synthetic pending measurement.
- Rapier's JavaScript API does not expose impulse-joint reaction loads. Joint
  damage requires caller-supplied or measured loads through
  `recordConnectionLoad`; CAD geometry does not yet produce stress estimates.
- Sensor noise is seeded uniform noise. No calibrated V5 sensor noise
  distributions are claimed; gyro is an optional generic model because the
  Classroom Super Kit contents do not list an inertial sensor.
- Replay uses fixed ticks, explicit initialization and a seeded PRNG. Identical
  local snapshots and the project test suite pass on Ubuntu, Windows, and macOS
  in [CI run 46182724811](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46182724811).
  Cross-platform numerical identity remains subject to Rapier/WASM/runtime
  changes and ongoing regression checks.
- No VEX controller connection, VEXcode VR synchronization, WebSerial, WebHID,
  real-world calibration workflow, CAD kernel, or production installer is
  implemented.

## Remaining platform and product work

- The desktop platform adapter defines a restricted preload bridge contract;
  no Electron shell or preload implementation exists.
- JSON Schemas are published and tested against fixtures, but runtime schema
  validation is not yet wired into the application.
- `actions/checkout@v4` and `actions/setup-node@v4` currently pass on Node.js 24
  despite their existing major versions. Update those actions separately if
  GitHub deprecates them.

All code sites marked `// APPROXIMATION:` are represented above. Replace the
synthetic values as measured VEX data becomes available.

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
  real-world calibration workflow, or production installer is implemented.

## Step 2 part modeler (in progress)

- The separate Part Lab app currently supports a centered rectangular sketch,
  linear extrusion, and circular through-hole patterns. General sketch curves,
  arbitrary cuts, fillets, STEP export/import, assemblies, and B-rep editing are
  not implemented yet.
- STL and 3MF exports are triangulated meshes. Circular holes use polygon
  tessellation, so their edges are faceted. The modeler does not yet ingest or
  export a native CAD-kernel document.
- Calculated mass, center of mass, and inertia diagonals account for modeled
  holes with uniform density. Products of inertia are not passed into Rapier.
  Collision uses the full rectangular bounding box, filling holes; contact can
  therefore differ until kernel-derived collision geometry is added.
- Physics clients that provide a center-of-mass offset without explicit inertia
  get a box-based inertia approximation.
- PLA/PETG/nylon material profiles and the starter plate are illustrative,
  editable examples, not measured print or VEX part properties. Strength also
  depends on print orientation, infill, manufacturer, and settings.
- Print checks cover an adjustable extrusion thickness threshold and hole-edge
  clearance. Overhang analysis reports `not-analyzed`; slicer-specific support,
  bridges, screw clearance, and machine settings are not modeled.
- One-click simulator import transfers compact parametric JSON in a URL
  fragment. Configure `VITE_MODELER_URL` and `VITE_SIMULATOR_URL` for deployment.
  Oversized payloads use the simulator's `.evopart.json` file import control.
  The simulator stores imported parts locally but does not yet assemble them
  into a robot.
- The modeler and simulator are independently built web apps. No desktop
  installer or offline/PWA package is included yet.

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

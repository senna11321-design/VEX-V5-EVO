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
- Replay uses fixed ticks, explicit initialization and a seeded PRNG. Rapier is
  the cross-platform deterministic build (`@dimforge/rapier3d-deterministic-compat`),
  and simulation code uses `physics/det-math.ts` instead of `Math.sin`/`cos`/`atan2`
  (V8 gives different last bits on arm64 and x64). CI checks a replay state hash
  on Ubuntu, Windows and macOS (`test/determinism.test.ts`). Limits:
  - The hash covers one scenario (Head-to-Head field, one robot pushing Pins,
    4 s). Code paths it does not reach can still hold a platform-dependent
    operation; ESLint bans the known ones (transcendental `Math` functions and
    `**`) in `packages/core/src/{physics,game,code}`.
  - All CI runners are x64 (macOS arm64 runners were unavailable, see ci.yml).
    arm64 was checked locally against x64 (Node 24.22.3 under Rosetta): the full
    state was bit-identical for every tick.
  - Only Node 24 (V8) is tested. `Math.sqrt`, `Math.hypot`, `+ − × ÷` are exact
    in every engine; `Math.hypot` is not required to be exact by the language
    standard, so a browser engine other than V8 could still differ there.
  - A replay matches only on the same EVO version: any change to physics code or
    data changes the hash (the golden is updated in the same pull request).
  - `det-math.ts` matches fdlibm (under 1 ulp) for |x| up to about 8e5 rad;
    larger arguments stay deterministic but lose accuracy (no large-argument
    reduction).
  - Before this change, tuned outcomes (the scripted opponent's 60 s score, the
    Record test's turn angle) were measured on x64 CI and differed on Apple
    silicon. det-math reproduces the x64 results, so those tests now hold on
    both.
- No VEX controller connection, VEXcode VR synchronization, WebSerial, WebHID,
  real-world calibration workflow, or production installer is implemented.

## Step 2 part modeler

- **Kernel scope (ADR 0003).** The OpenCascade gate failed on rebuild time,
  so Part Lab uses manifold-3d. Every feature is prismatic along +Z: extrude,
  through or blind cut, hole, hole pattern, and sketch-corner fillet.
  - Not supported: revolves, lofts, sweeps, 3D edge fillets or chamfers,
    drafts, and shells.
  - Not supported: STEP import or export, and B-rep editing.
  - Not supported: sketches on planes other than XY.
- **No-WASM fallback.** If the manifold kernel fails to load, the Earcut
  fallback supports only one extrude with through holes and through cuts. The
  app shows a warning.
- **Arc tessellation.** APPROXIMATION in `sketch.ts`: arcs are meshed with 48
  chords per full turn. A region loses at most the sagitta r(1 − cos(π/48)),
  about 0.2 % of r, per chord.
- **Circle tessellation.** APPROXIMATION in `sketch.ts`: circles are meshed as
  48-sided area-preserving polygons.
  - Volume and mass are exact.
  - Second moments differ from a true circle by under 0.1 %.
  - The boundary deviates by at most r(√(θ/sin θ) − cos(θ/2)), θ = 2π/48,
    about 0.16 % of r.
- **Float32 vertices.** The kernel returns float32 vertices, so mesh-derived
  properties carry a relative error of about 1e-7. Tests use a stated 1e-6
  relative tolerance.
- **Collision shape.** APPROXIMATION in `physics-bridge.ts`: Rapier receives
  the part's bounding box, so holes and cuts are filled for contact.
- **Inertia products.** APPROXIMATION in `physics-bridge.ts`: only the inertia
  diagonal is passed to Rapier; products of inertia are dropped.
- **Box-based inertia.** APPROXIMATION in `rapier-world.ts`: physics clients
  that give a centre-of-mass offset without explicit inertia get a box-based
  inertia.
- **Damage limits.** APPROXIMATION in `damage-bridge.ts`: the damage model's
  bending limit uses M = σ_y · b t² / 6 over an estimated weakest plate
  section.
  - Ignored: notches, fillets, layer adhesion, in-plane bending, and hole
    bearing/tear-out.
  - Real printed parts can fail earlier. FEA is out of scope.
- **Illustrative values.** These are editable examples, not measured print or
  VEX part properties:
  - the PLA/PETG/nylon profiles
  - the 45° overhang and 1.2 mm wall/web defaults
  - the #8-32 clearance-hole diameter (from a secondary drill chart, not
    checked against ASME B18.2.8)

  Strength also depends on print orientation, infill, manufacturer, and
  settings. The #8-32 thread diameter is sourced from the VEX Library.
- **Print checks.** The overhang check uses mesh face normals for three fixed
  orientations. It does not model bridges, supports, first-layer squish, or
  slicer settings.
- **Sketch solver.** The solver is numeric. Redundancy and degrees of freedom
  come from the numeric Jacobian rank, which can misjudge nearly singular
  sketches. Over-constrained sketches that still solve are accepted with a
  warning.
- **Sketch editing UI.** Geometry is placed with numeric fields and the
  keyboard. There is no freehand mouse drawing or point dragging yet; clicking
  a point in the view selects it.
- **Simulator hand-off.** One-click import sends compact parametric JSON in a
  URL fragment. Configure `VITE_MODELER_URL` and `VITE_SIMULATOR_URL` for
  deployment. Oversized payloads use the simulator's `.evopart.json` import
  control. The simulator stores imported parts locally but does not yet
  assemble them into a robot (Step 3).
- **Packaging and accessibility checks.** The modeler and simulator are
  independently built web apps; no desktop installer is included yet. The
  simulator's offline support (Step 6) also covers Part Lab pages once they
  have been opened online. Automated axe checks run in jsdom, so colour contrast and
  screen-reader behaviour still need the manual pass planned for Step 6.

## Step 3 robot builder

- **Box geometry.** APPROXIMATION in `builder/library.ts`: library parts are
  unions of axis-aligned boxes. Holes are not carved, and bends have sharp
  corners. Interference near bends and around shafts is conservative; shafts
  linked through a part are exempt from the overlap check.
- **Custom part shape.** APPROXIMATION in `builder/assembly.ts`: a Part Lab
  part is its bounding box for size and interference. Material inside
  cut-outs can be over-reported.
- **Tipping estimate.** APPROXIMATION in `builder/outputs.ts`: static, for a
  rigid robot on flat ground. It ignores suspension, wheel compliance, and
  dynamic load transfer, so real robots can tip earlier under jerky driving.
- **Expansion checks.** APPROXIMATION in `builder/checks.ts`: SG2/SG3 are
  checked at the starting pose, at user-declared poses, and across every
  joint's range. Moving mechanisms that have no joint are checked only at the
  declared poses.
- **Joint sampling.** APPROXIMATION in `builder/joints.ts`: revolute joints are
  sampled every 15° (`jointSampleStep_rad`), so a part can reach up to
  r·(1 − cos 7.5°) ≈ 0.9 % of its radius further between samples. Above
  4096 combinations (`maxJointSweepStates`) each joint is swept on its own
  with the others at their limits, and the checker says so.
- **Turned part boxes.** APPROXIMATION in `builder/joints.ts`: a part turned by
  a joint to an angle that isn't a multiple of 90° is represented by the
  axis-aligned box around it. Size can be over-estimated by up to √2 in the
  turned plane, so the checks err towards reporting a problem. Interference
  between parts is checked at the stored joint positions only.
- **Placeholder part data.** Values without a published source are marked
  `placeholder` in `data/parts/v5-parts.json`, and the checker lists every
  part that uses one. Main gaps:
  - **11 W motor:** net mass and body size (only a 0.35 lb shipping weight,
    including packaging, is published), plus its mounting-hole and output
    positions
  - **Hardware:** standoff, spacer, and shaft cross-sections; nut heights;
    screw and hardware masses
  - **Wheels and gears:** wheel widths, gear pitch diameters, and the 3.25 in
    traction wheel mass
  - **Radio:** size
  - **License plate:** dimensions
  - **Mounting holes:** every electronic part's mount uses one placeholder
    threaded socket on the 0.5 in grid

  Results that depend on these values are estimates; the sample robot's mass
  is about 32 % placeholder. **Measure and replace these values.**
- **Derived masses.** These are calculated rather than published:
  - 1x2x1x15 and 1x2x1x25 steel C-channels: the published 1x2x1x35 mass
    scaled by length
  - 2x2x20 steel angle: the published 2x2x25 mass scaled by length
  - 2x2x2x20 steel U-channel and 1x1x25 steel angle: areal steel mass derived
    from the 1x5x1x25 C-channel; applied to the 2x2x25 angle, this method is
    10 % above its published mass
- **Kit motors.** The kit list says "V5 Smart Motors" without a wattage; they
  are modelled as 11 W (276-4840). The 5.5 W motor (276-4842) and license
  plates are offered as extras outside the kit.
- **Mechanism drive.** APPROXIMATION in `builder/mechanisms.ts`: generated
  arms, flippers, lifts and strikers are direct drive on the motor shaft, with
  the shaft carried by the motor alone. Gear reductions need measured gear
  pitch diameters, and far-side bearings need flat-bearing geometry. Real arms
  usually add both, so generated mechanisms are valid but weaker than typical
  designs. Four-bar and linear-slide lifts, chain conveyors and pneumatics are
  not generated yet. The elastic striker counts its rubber bands but does not
  simulate band force.
- **Claw and intake roller.** The V5 Claw and the intake roller are in the
  library with placeholder sizes and masses until they are measured.
- **Parts not yet in the library.** Many kit lines have no geometry yet, so
  they are not offered in the builder, for example:
  - gussets, bearing blocks, sprockets and chain
  - slides
  - lead screw, turntables, sensors
  - the 2x2x14x20 angle
  - cables
  - in the competition kits: high-strength shafts, bearings and spacers,
    7/8 in and longer screws, setscrews, shaft collars and the 36:1 cartridge
- **Competition kits (276-7130, 276-7140).**
  - Line items are mapped to the 276-7120 part ids when the page names the
    same part differently: "v2" high-strength gears, "anti-static" wheels,
    shafts named by pitch, nylon spacers. If VEX changed the part as well as
    the name, the geometry here is the older part's.
  - The 276-7140 page lists the battery as "11 00mAh"; it is read as 1100 mAh.
  - The Super Kit has #64 rubber bands and no #32 bands. Elastic mechanisms
    are modelled with #32 bands only, so they show a kit error on that kit.
  - Quick Build only builds with the 276-7120 kit: its chassis needs the
    15x30 base plate, which the competition kits do not include. An
    aluminum C-channel chassis is not built yet.
  - Nylock nut height is a placeholder (4.8 mm) until it is measured.
- **Pneumatics (276-8750).**
  - Cylinder lengths, bore, pressure, force, masses of the cylinders and tank,
    and cycles per tank are published. Cylinder body diameter, tank, gauge and
    solenoid sizes, gauge and solenoid masses, and mount positions are
    placeholders until measured.
  - Parts can be placed and are checked against R25 (at most two tanks, at
    least one tank) and R26 (gauge present). R25's 100 psi limit and "air only
    drives pneumatic devices" are not geometric, so the builder does not check
    them; R26's "readable without moving parts" is not checked.
  - Tubing, fittings and the regulator are not placed or routed.
  - The pneumatic arm is a cylinder lying on a plate that pushes a paddle
    (a 1x25 bar cut to 5 holes, screwed to the rod end) out by its stroke: a
    linear joint, checked over its travel like other joints. The tank, gauge
    and solenoid go on the first free plate holes. The rod-end position is a
    placeholder. On the field the cylinder extends over a placeholder stroke
    time (0.2 s, not published).
- **Arm presets.** Each preset adds its mechanisms at the first mount spot
  that fits. On the Quick Build 15x30 chassis the front only has room for the
  arm and one more tower, so "Basic arm with flippers" adds the arm and the
  rear flipper and reports the front flipper as left out.
- **Rule coverage.**
  - Rules checked automatically: R3, SG2, SG3, R4, R6, R10, R11 (power and
    subsystem tags), R12, R16, R18, R22, R24, R25 (air tank count), R26, R28.
  - R7 and the R11 rule that drive motors only power the base are manual
    inspection items.
  - R16 relies on the library's `v5Legal` flag; the official V5 Legal Parts
    List is not imported.
  - No official Q&A rulings are applied.
  - Rule data comes from manual v2.1 and must be updated when VEX publishes a
    new version.
- **Fastener tolerances.** Screw grip checks use placeholder nut heights. Hole
  alignment allows 0.5 mm (`builder-defaults.json`).
- **Detailed part models.** APPROXIMATION in `builder/visual.ts`: the 3D view
  draws our own models (holes, gear teeth, wheel rollers, screws, nuts) built
  from `data/parts` and the appearance-only values in
  `data/builder-visuals.json`. They are for appearance only: mass,
  interference, hole alignment, rule checks and physics still use the box
  geometry. Gear tooth tips (one module), standoff hex corners, mecanum roller
  ends and electronics decals may sit up to a few millimetres outside the
  checked boxes. Gears are drawn at the library's placeholder pitch diameter
  (not yet the published 1.5 / 2.5 / 3.5 in) so they match the checked size;
  this updates with the Step 3 completion data. Screw heads, nut size and
  roller counts are drawn proportions, not measurements. "Detailed parts"
  in the toolbar switches back to the simple boxes.
- **3D view.** The view needs WebGL; without it, every action still works from
  the lists and inspector. Outline thickness may render as one pixel on some
  GPUs, so selection is also shown in the placed-parts list and the inspector.
- **Drag-and-drop (audit P2).** Parts can be dragged from the library onto
  the 3D view; pressing the part in the list (keyboard or a single tap) still
  adds it above the robot. A dropped part is unrotated, and its hole nearest
  its own origin snaps to the 0.5 in lattice through the robot's nearest
  vertical hole. It rests on the highest box under its footprint (or on the
  floor), so it can land on a tall part such as a motor or the license plate;
  move it with the inspector or keys, then attach. The drag uses the browser's
  HTML drag-and-drop, which mobile Safari and Chrome on touch screens do not
  start from a list, so touch users add parts by tapping. Placed parts are not
  dragged within the view yet; they move with the inspector or keys.
- **Help tour (audit P2).** The builder, play and code pages each have a
  short first-run tour, reopened with Help or the `?` key. It is dismissed
  for good the first time it is closed, by any route, and the "seen" flag is
  kept per browser through the storage port. There is no Part Lab tour yet.

## Step 4 game engine (Override)

- **Debug overlay wheel mounts.** APPROXIMATION in `game/field-sim.ts`
  (`debugInfo`): the field robot is one rigid box with no fastener joints, so the
  play page's debug overlay treats each wheel's mount as one connection loaded by
  that wheel's contact force (shear) and motor torque. Wall and object impacts are
  not included, nothing breaks on the field, and the strength
  (`override-sim.json` `wheelMount`) is a synthetic placeholder.

- **Field positions.** Goal, Toggle, Loader and starting-object positions
  were transcribed by hand from the Appendix A drawings
  (`data/games/override-v2.1.json` records each source). The Midfield tape
  width (0.76 in) is an APPROXIMATION in `game/layout.ts`, derived from the
  34.05 in dimension. Load Zone size is an APPROXIMATION recorded in the
  game data (measured from drawing pixels, about ±0.3 in); no code uses it
  yet.
- **Scoring input.** APPROXIMATION in `game/override.ts`: scoring works on
  nesting relations (which Pin Half is inside which Goal or Cup half) and
  Toggle settings already judged against SC4. Turning 3D poses into those
  relations is the field physics' job (next pull request).
- **Referee calls.** Judgement rules (SG6 Possession, SG7 crossing the
  Autonomous Line, SG9/SG10 protected Goals, SG13 Load Zones, GG17 Holding)
  are not detected. Violations are entered as records and feed SC7, SC8 and
  Disqualification ranking rules.
- **Playable field.** APPROXIMATION in `game/field-sim.ts` and
  `data/games/override-sim.json`:
  - A robot is one rigid box (its assembly bounds) that slides without
    friction; each wheel adds motor torque traction and sideways grip at its
    contact point. Omni wheels resist sideways motion at 10 % of the friction
    limit (a stated guess), separately from drive grip, because their rollers
    turn. A solid tyre shares one friction limit between drive and sideways
    grip (friction circle); when it slides, the force points against the
    contact's slip. That is what lets a traction-wheel robot turn in place.
  - Motors use a straight-line torque–speed curve for the 18:1 (200 rpm)
    cartridge, derived from VEX's published 100 rpm stall torque.
  - A loose Pin has its real double-cone shape (convex hull of the flange and
    end circles), so a lying Pin rests tilted on its flange and one end and
    rolls in a circle. Cups and stacked units are cylinders; a lying Cup rolls
    straight, as its symmetric shape does. Rapier has no rolling resistance:
    objects get the damping below instead.
  - Pins and Cups that sit together move as one rigid cylinder. A robot holds
    one at a hold point in front of it (no intake mechanism is simulated);
    releasing it over a Goal adds it to that Goal's stack and records the
    nesting for exact SC2–SC8 scoring. Goal stacks cannot be taken apart.
  - Toggles flip to the Alliance of a robot that runs its mechanism next to
    them; there is no Toggle hinge physics.
  - Pin and Cup masses, wheel–tile and object–tile friction are placeholders.
  - APPROXIMATION: velocity damping stands in for rolling resistance, tile
    compliance and air drag (objects 0.6 / 1.5 s⁻¹ linear / angular; robots none, because the wheel
    and motor model already brakes them), with object restitution 0.02, 8 solver iterations (12 made
    drive_for travel 9 % short through the chassis–floor contact) and
    continuous collision detection on objects and robots
    (`override-sim.json` "damping"). The values are tuned, not measured. In
    the tested cases (a dropped Pin, a rolled Pin, a robot pushing a Pin) the
    behaviour was already settled before these values, so they change it only
    slightly.
  - Robot–robot contact, a separate bumper collider, and sideways grip at the
    wheel contact height (so hard turns can tip a tall robot) are not done yet.
  - One red robot only; no opponents or partner yet. Match Loads and Preloads
    are not handed in yet. Skills scoring uses Head-to-Head rules.
- **Robot Skills scoring** (RSC rules) is not implemented yet; Skills
  matches run with the correct timing only.
  - Mechanisms move on the field: a motor-driven joint (arm, lift, flipper)
    turns at the motor's unloaded speed and stops hard at its limits; a
    pneumatic arm extends or retracts over its stroke time. APPROXIMATION:
    arms carry no load (no gravity or inertia on the arm), and moving parts
    do not touch Pins, Cups or Goals yet (the robot collides as one box; grab
    and release still use the hold point). R/F drive every arm motor
    together; the gamepad and the V5 Python Pneumatics API do not drive
    mechanisms yet.
  - Opponent (Audit P5): an optional scripted blue robot (the sample drive
    base) plays once a Match starts. It fetches loose single Pins (none with a
    red half) and Cups, stacks them in the order Goals accept (Pin, Cup, Pin…)
    in blue Quadrant Goals and the Midfield, routes around Goals and Loaders,
    and backs off when stuck. It does not defend, use Toggles on purpose, or
    plan autonomous routes.
  - 2 v 2 (Opponents: "2 v 2"): you drive red1; red2, blue1 and blue2 are
    scripted robots (the sample drive base) on example start poses
    (`startPoses.red2` / `blue2`, not from SG1 drawings). Partners do not
    coordinate: each picks the nearest object and Goal on its own.
  - Replay (after a Match on the play page): the field recorded at 30 frames
    per second of Match time (about 8 MB for a 2:00 Match), played at 0.5–4×
    with a time slider and the free orbit camera. It is kept until the field
    is reset or the next Match starts; it is not saved with runs yet.
  - Match statistics (after a Match on the play page): the live field score
    sampled every 0.5 s (no Autonomous Bonus) and each robot's grabs, stacks,
    releases and Toggles. No damage report yet.
  - One driver robot (red1); opponents are not available in Skills Matches,
    which have one Robot. Match Loads and Preloads are not handed
    in yet.
- **Robot Skills** (RSC rules). Skills Matches score by RSC3 (all points to
  the one Team; red and blue halves only in their own colour's Quadrant or
  the Midfield; yellow Ownership by matching Toggle or a Robot in the
  Midfield) and start with every Goal empty (RSC4). The floor objects are
  the Head-to-Head layout without the Goal Pins, an approximation of
  Figure RSC4-1, which is a drawing without coordinates. Skills Match Loads
  (RSC4), the red/yellow Preload (RSC2), the GPS strip and Skills Stop Time
  (RSC5) are not simulated yet.
- **Automatic referee** (play page, `FaultDetector`).
  - Applied at once (certain from the simulation): SG7 crossing the
    Autonomous Line in Autonomous (Major), SG9 stacking in an opposing
    Alliance Goal (Major, each stack).
  - Flagged for the referee to confirm or dismiss: SG2 and SG3 size (with
    mechanisms as they are, checked every 0.25 s), SG6 Possession, SG9
    contact with an opposing Alliance Goal, SG13 staying in an opposing Load
    Zone past a moment (3 s), GG17 Holding past a 3-count (contact without
    2 ft of separation or movement).
  - Counted faults (applied or confirmed) feed SC7 and SC8. Disqualification
    stays the Head Referee's call: Major faults are listed, not enforced.
  - Not detected: SG10 (Placed objects cannot be removed in the simulation),
    SG11 (Match Loads are not simulated), SG13's protected-robot contact and
    Load Zone accumulation, intent ("Defensive" autonomous play, strategic
    covering). Thresholds are stated interpretations in `override-sim.json`
    "referee", not VEX values. Contact uses the robot's body box, not its
    mechanisms.
- **Tournament simulation** (`#/tournament`, `qualificationSchedule`,
  `QualificationMatchRunner`).
  - Qualification only: no Alliance Selection, Elimination bracket or
    Finals yet.
  - The schedule is a seeded greedy pairing (equal counted Matches per
    Team, fewest repeat partners and opponents, avoids back-to-back Matches
    where it can). It is not the official Tournament Manager algorithm, and
    there is no minimum gap between a Team's Matches.
  - All robots are the scripted sample drive base. "Strength" (60–100% drive
    speed, seeded) is a stand-in so results differ; it is not a skill
    rating. The builder robot and programs are not used yet.
  - The referee's applied Violations count (SG7, SG9). Flagged faults have
    no one to confirm them and are ignored; nobody is Disqualified.
  - Matches run headless in the page one after another (about 15 s of
    computer time per full Match on a laptop). Results are not saved; a
    reload loses them. "Short practice" Matches (0:05 + 0:20) are not the
    rules length.
- **Q&A.** No official Q&A rulings are applied.

## Delta System (run comparison)

- **Segments are defined by splits.** Phase boundaries become segments
  through automatic `phase-*` splits. A run that skipped a split has no time for the segment after it,
  so its time between the two neighbouring splits is not counted towards the
  best segments; the frankensplit can then miss a faster combined segment.
- **Incomplete runs** get no time Δ; they are compared by score at equal time
  only.
- **Capture on the play page.** Practice runs have no end condition, so they
  are always saved incomplete and never ranked. Use a Driving Skills or
  Head-to-Head match for ranked times. Only grab, release, stack and Toggle
  actions come from the field, because there is no intake or flipper
  mechanism in the field simulation yet. Drive start/stop and turn actions
  are derived from the drive commands with fixed thresholds (APPROXIMATION in
  `runs/recorder.ts`), so an analog stick held right at a threshold can log
  repeated actions.
  On the code page, program runs record controller inputs but no drive
  actions (a program sets motors, not left/right drive commands), and the
  score is sampled every 0.1 s, so a change between samples is timed to the
  next sample unless a field action caused it. On the play page, **Start match does not reset the
  field**, so a run started without pressing Reset field first begins where
  the last one ended; reset first for comparable runs. Run ids come from the browser
  (`crypto.randomUUID`).
- **Runs page.** The timeline shows two runs at a time (the baseline and one
  chosen run). Export writes the comparison only; there is no import of runs
  or comparisons yet. Runs are kept in this browser's storage only.
- **Action matching** pairs the k-th occurrence of each `(action, target)`
  pair; it does not detect reordered routines (a different first target
  shifts every later match).

## Coding (V5 Python, Step 5)

- **Interpreter.** Programs run on CPython 3.14 (Pyodide); the V5 Brain runs
  MicroPython. Code that works here may use features the Brain lacks.
- **Timing.** APPROXIMATION in `code/v5-bridge.ts`: simulated time advances
  only inside API calls (`wait`, motor, controller and screen calls). A loop
  that never calls the API pauses the simulation; one that calls it without
  `wait` advances one step every 200 calls. A real Brain time-slices threads.
- **Motor control.** APPROXIMATION: velocity and position loops are a
  feed-forward plus proportional controller with stated gains
  (`override-sim.json` "program"), not VEX firmware. Drive motors use a
  linear DC model (torque = stall × (command − speed/free speed)).
  Mechanism motors have no simulated load (first-order lag).
- **Not simulated yet.** AI Vision, Vision, Distance, Optical, Rotation,
  GPS, Gyro, Pneumatics, SD card, VEXlink, partner controller; they raise a
  clear `NotImplementedError`.
- **Callbacks are cooperative.** APPROXIMATION in `apps/web/src/code/vex.py`:
  Pyodide has one thread and no portable stack switching, so callbacks and
  Event functions run to completion inside `wait()` and blocking commands
  (every 10 ms of simulated time) instead of in their own threads. Edges are
  recorded every 1/240 s step, so presses are not missed. A callback that never
  returns blocks the program. `Thread` raises an error explaining this.
- **Drivetrain.** `DriveTrain.turn_for` uses the encoders and the configured
  track width (turning in place); `SmartDrive` turns use a proportional
  heading loop with stated tuning (`override-sim.json` "program.smartTurn"),
  not VEX firmware. `externalGearRatio` is taken as motor turns per wheel turn.
- **Inertial Sensor.** APPROXIMATION in `code/v5-bridge.ts`: integrates the
  robot's yaw rate with seeded placeholder bias, drift and noise
  (`override-sim.json` "sensors.inertial"; `physics/sensors.ts`). The field is
  flat, so pitch and roll read 0; acceleration and collision are not simulated.
  Calibration waits 2 s and restarts heading and rotation at 0.
- **Range Finder and Bumper.** APPROXIMATION in `game/field-sim.ts`
  (`distanceAhead`): both sit on the robot's front; a flat 2D ray sees walls,
  Goals and Loaders as their square collision boxes and loose Pins/Cups as
  circles, all as if tall enough; other robots are not seen. Range (0.03–3.0 m)
  and noise are placeholders. Out of range, `distance()` returns `None`.
- **Potentiometer.** APPROXIMATION: reads the shaft angle of the motor chosen in
  the Ports table, clamped to 0–250° (V2: 0–330°, from the reference page).
- **Record → code.** APPROXIMATION in `core/src/code/record.ts`: exact
  replay reproduces the recorded run only in the simulator (same seed); a
  position move (`spin_for`) is recorded as its measured velocity. Readable
  steps classify motion with stated thresholds (`override-sim.json`
  "recording"): arcs become a drive or a turn, and mechanism moves become
  sequential `spin_for` steps. Both drift on a real robot; the page warns.
- **Export check.** The MicroPython check reads the text only: it flags imports
  outside the modules VEX lists and some syntax newer than Python 3.4. It
  cannot find library functions or behaviour that differ between CPython and
  MicroPython.
- **Battery** reads a fixed 12.8 V and 100 %.
- **Isolation.** Python needs a cross-origin-isolated page; on static
  hosting a service worker provides it after one reload (ADR 0005). If the
  browser blocks it, Python is unavailable on that browser.
- **Hardware.** Exported programs are not verified on a real robot.
- **Monte Carlo test.** APPROXIMATION (`override-sim.json` "monteCarlo"):
  - The variations are stated values, not measured robot spread:
    - start ±10 mm and ±1°;
    - motor strength ±3 %;
    - sensor-noise seed.
  - Battery, wheel wear and field differences are not varied.
  - "Ends near run 1" measures consistency, not whether run 1 did the right thing.
  - With few runs the confidence interval is wide; the page says so.
- **Expert physics.** Values can be set anywhere inside sanity limits
  (`data/expert-params.json`), including values a real robot cannot have.
  - They apply to the code page's simulations only; the play page is unchanged.
  - The time step (1/240 s) and program timing values are fixed.
- **Lessons** check the end pose, the furthest distance from the start, the
  program text and the Brain screen. They cannot judge everything a learner
  might do differently.

## Input device support matrix

**Key:**
- *verified:* tested on that setup, with the evidence given.
- *untested:* not tried yet.
- *unsupported:* not available there.

**Columns:**
- **Win** = Windows, **mac** = macOS, **Linux** = Linux.
- *Chromium* means Chrome or Edge.
- *Desktop app* means EVO's desktop wrapper, which does not exist yet (see below).

| Device | Win Chromium | Win Firefox | mac Chromium | mac Safari | mac Firefox | Linux Chromium | Linux Firefox | Desktop app |
|---|---|---|---|---|---|---|---|---|
| Keyboard + mouse | untested | untested | verified ¹ | untested | untested | untested | untested | unsupported ⁴ |
| Xbox controller (Gamepad API) | untested ² | untested ² | untested ² | untested ² | untested ² | untested ² | untested ² | unsupported ⁴ |
| PlayStation controller (Gamepad API) | untested ² | untested ² | untested ² | untested ² | untested ² | untested ² | untested ² | unsupported ⁴ |
| VEX V5 Controller (USB) | untested ³ | untested ³ | untested ³ | untested ³ | untested ³ | untested ³ | untested ³ | unsupported ⁴ |

1. **Keyboard and mouse, verified 2026-12-01** in the Claude desktop app's
   built-in browser (Chromium) on macOS, on the dev server, using real key
   presses and clicks:
   - running programs;
   - driving with keys;
   - rebinding L1 on the Controls tab;
   - touching the Brain screen;
   - switching tabs with arrow keys.
   Also covered by jsdom tests on CI (Ubuntu, Windows, macOS), which are not a
   browser check.
2. **Gamepads:** the mapping, dead zone and rebinding are tested with
   simulated pad readings (`controls.test.ts`, `code-page.test.ts`), but no
   physical Xbox or PlayStation pad has been tried.
3. **V5 Controller:** see [`INPUT-DEVICES.md`](./INPUT-DEVICES.md) for what VEX
   documents and the owner test.
   - No WebSerial or WebHID path is built, because nothing shows it is needed.
   - Safari and Firefox have no WebSerial or WebHID in any case.
4. **Desktop app:** there is no desktop app yet (see below).

## Calibration mode (Step 6)

See [`CALIBRATION.md`](CALIBRATION.md) for the procedure.

- **This browser only.** Measured values are saved through the StoragePort in
  one browser. They are not exported or shared, and the data files still ship
  the placeholder values for everyone else.
- **Robot weight** replaces only the total mass of the user's builder robot.
  The centre of mass and inertia still come from the part layout, so a robot
  whose real weight sits somewhere else than the model's parts behaves
  differently. The sample drive base and the scripted opponent keep their
  part-sum mass.
- **Motor values** apply to the 18:1 cartridge the field simulation models,
  for every motor on the robot. Per-motor differences, other cartridges,
  battery voltage sag and heating are not calibrated.
- **One coefficient for Pins and Cups.** The simulation uses one friction
  coefficient for both, and the field's floor, walls and Goals use the same
  value; the procedure averages the Pin and Cup readings.
- **Wheel friction** is one pair of coefficients for all wheels; omni-wheel
  sideways grip (`omniLateralScale`) is not calibrated.
- **Not checked against each other.** The page checks each value against
  sanity limits only. It does not warn when, for example, sliding friction is
  higher than static friction.

## Offline / installable app (Step 6)

The simulator ships a web app manifest and one service worker (`sw.js`, built
from `apps/web/src/offline/sw.js`). The same worker adds the cross-origin
isolation headers Python needs (ADR 0005).

- **First visit must be online.** The worker installs on the first visit and
  caches the app shell (about 11 MB: the scripts, Rapier and Manifold). Until
  that finishes, nothing works offline.
- **Python offline only after one online use.** Pyodide (about 13 MB) is not
  cached at install, to keep the first visit light. It is cached the first time
  the code page loads it.
- **Part Lab** (`modeler/`) is not cached at install. Its pages and files are
  cached when they are opened online; a page never opened online shows an
  "offline" message that says to reconnect and reload.
- **Updates.** Pages are fetched from the network first, so an online visit
  always gets the latest page; a new release's worker replaces the old one and
  deletes the old cache. Scripts already running keep their version until the
  page reloads.
- **Storage.** Browsers may delete cached files under storage pressure, and
  Safari can clear a site's data after weeks without a visit. The app then
  needs one online visit again.
- **Install prompt.** The manifest has one SVG icon. Chromium browsers accept
  it; iOS uses a screenshot of the page for the home-screen icon because it
  needs a PNG `apple-touch-icon`, which is not provided yet. Firefox desktop
  does not install web apps.
- **Development.** `npm run dev` does not register the worker; test offline
  behaviour with a production build served as static files.
- **Private browsing.** Some browsers block service workers there. The app
  then works online only, and the code page says Python is unavailable.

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

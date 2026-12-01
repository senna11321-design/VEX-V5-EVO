# Roadmap

- [x] Step 0 — Architecture and scaffold (complete; Ubuntu, Windows, and macOS CI passed in [run 46179006096](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46179006096))
- [x] Step 1 — Physics core (complete; Ubuntu, Windows, and macOS CI passed in [run 46182724811](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46182724811))
- [x] Step 2 — Part modeler (complete; merged in PR #4; Ubuntu, Windows, and macOS CI passed in [run 46271329323](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46271329323))
- [ ] Step 3 — Robot assembly and buildability (merged in PR #6; realistic part models in PR #8; joints, mechanisms, Quick Build, arm presets, competition kits 276-7130/7140 and the 276-8750 pneumatics kit in PRs #16–#32. Left: gussets, sprockets and chain, bearings, sensors and Brain wiring in the library, and the owner's part measurements)
- [ ] Step 4 — Data-driven game platform (engine PR #9, field PR #11, field fixes and arm motion PRs #31 and #33, Robot Skills scoring PR #34, scripted opponent PR #35. Left: red partner robot, referee Violation detection, replay with a free camera, match statistics, tournament simulation)
- [ ] Step 5 — Coding API and controls (C1–C3 and D merged in PRs #12, #21, #24, #30. Left: the owner's V5 Controller, gamepad and real-Brain checks)
- [ ] Step 6 — Calibration, packaging, and distribution (licensing and `NOTICE`, PWA/offline service worker and calibration mode in PR #37. Next: Electron wrapper with secure defaults, installers for Windows/macOS/Linux with a signing and update plan, and the 60 fps performance benchmark; then sharing/mods and the manual accessibility pass)

### Audit plan (P0–P7)

- [x] P0 docs and schemas (PR #13), P1 one source of truth for instructions (PR #14)
- [x] P2 UI: help tour, drag-and-drop builder, builder app split (PR #38)
- [x] P3 physics feel (PR #29: object damping, restitution, CCD; robot damping and 12 solver iterations measured and left out)
- [ ] P4 templates (not started)
- [ ] P5 AI opponents (scripted blue opponent in PR #35; no defence or planning yet)
- [ ] P6 fault system (not started)
- [ ] P7 test hardening (deterministic Rapier and a cross-OS replay hash in progress in a separate session)

### Delta System (run comparison, see [`RUNS.md`](./RUNS.md))

- [x] Run record format, delta maths, JSON/CSV comparison export (core)
- [x] Capture runs on the play page (action-event log, T split key, Save run)
- [x] `#/runs` page: runs list, comparison table, timeline, export
- [x] Capture runs from the code page

## Step 0 completion record

### Summary

Established the web-first TypeScript workspace, headless core boundary, web
shell, platform ports, versioned format schemas and migration helper, three
architecture ADRs, and Windows/macOS/Linux CI.

### How to run

```sh
npm ci
npm run check
npm run dev --workspace @evo/web
```

### What is tested

- ESLint and TypeScript checks pass.
- All 13 unit tests pass.
- The web production build succeeds.
- The same CI checks passed on Ubuntu, Windows, and macOS in [run 46179006096](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46179006096).
- `npm audit --audit-level=moderate` reports no vulnerabilities.

### Known limitations

See [`LIMITATIONS.md`](./LIMITATIONS.md). The physics engine, CAD kernel,
desktop shell, and all product features remain unimplemented and unverified.

### Next three tasks

1. Review and approve the Step 0 architecture and ADRs.
2. After approval, propose the Step 1 physics-engine design and assumptions; wait for approval before coding.
3. After that approval, run the physics-engine evaluation spike and hand-calculated scenario tests.

## Step 1 completion record

### Summary

Added the headless Rapier WASM physics adapter, fixed-step clock, V5 Smart Motor
and regulated battery models, external gear/chain/belt math, wheel friction and
Mecanum kinematics, connection/part damage, seeded sensor helpers, and replay
recording. Added sourced V5 Classroom Super Kit catalog data and a runnable
synthetic example that exercises a four-motor chassis and game-piece collision.

### How to run

```sh
npm ci
npm run physics:demo
```

The scenario prints travel, battery, motor-temperature, and contact-event data
as JSON. It is an executable engine example, not a calibrated VEX prediction.

### What is tested

- `npm run check` passes locally: lint, workspace and demo typechecks, all 40
  tests, and the web production build.
- The physics suite checks hand-calculated motor, battery, gear, wheel, impulse,
  and momentum cases, replay recording, stable stacked blocks, off-center
  toppling, fastener removal, and identical local Rapier snapshots.
- `npm run physics:demo` runs headlessly with the V5 profile and reports the
  configured synthetic status.
- `npm audit --audit-level=moderate` reports no vulnerabilities.
- The same check passed on Ubuntu, Windows, and macOS in [CI run 46182724811](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46182724811).

### Known limitations

See [`LIMITATIONS.md`](./LIMITATIONS.md). The runnable fixture uses synthetic
chassis, game-piece, friction, motor-curve, and thermal values. Joint damage
loads must currently be supplied because Rapier's JavaScript API does not expose
joint reaction impulses. Cross-platform determinism is checked in CI (below).

### Determinism and debug overlay (added 2026-12-02)

- Rapier is now `@dimforge/rapier3d-deterministic-compat` 0.21.0 (ADR 0002).
- Simulation code uses `physics/det-math.ts` instead of V8's `Math` trigonometry,
  which gives different bits on arm64 and x64. det-math equals V8's x64 results,
  so CI outcomes are unchanged and Apple silicon now matches them; ESLint
  enforces it.
- `test/determinism.test.ts` compares a replay state hash with a committed golden
  as its own CI step on Ubuntu, Windows and macOS (all x64 runners today; arm64
  matched locally under Rosetta).
- The play page has a **Debug overlay** toggle: robot speed, each wheel's force,
  and each wheel mount's load against its placeholder strength
  (`assessConnectionDamage`), with fasteners near failure named in text.
- The scripted opponent no longer grabs and drops the same wrong-colour Pin in a
  loop: it gives up that target and backs away first.

### Next three tasks

1. Switch one CI runner back to macOS arm64 once GitHub has capacity, so Apple
   silicon is checked in CI as well as locally.
2. Collect measured VEX chassis, wheel-ground, game-piece, and motor thermal
   data to replace synthetic fixture parameters.
3. Step 2 modeler consumes the kernel-neutral mass/center-of-mass boundary added to the physics core.

## Step 2 completion record

### Summary

- **Kernel decision (ADR 0003).** The OpenCascade candidate passed licence,
  size, and feature checks. It failed the approved 500 ms rebuild target at
  2.45–3.04 s for a 200-hole plate. Part Lab therefore uses the documented
  fallback: manifold-3d (Apache-2.0), lazy-loaded, with the Earcut backend as
  a no-WASM fallback.
- **Part format v2.** Parts are kernel-neutral: constrained sketches (lines,
  arcs, circles), then extrude, through or blind cut, hole, hole pattern
  (VEX 0.5 in helper), and sketch-corner fillet features. A tested v1 → v2
  migration is included.
- **Sketch solver.** It reports degrees of freedom and redundant or
  conflicting constraints. A moved point is held where you put it.
- **Calculated properties.** Mass, centre of mass, and inertia come from the
  mesh. Hole volumes are exact (area-preserving circles).
- **Damage limits.** Material strength now feeds damage-model thresholds.
- **Print checks.** Wall/floor thickness, minimum web, overhang by print
  orientation, and #8-32 screw clearance. The thread diameter is sourced; the
  clearance diameter is illustrative.
- **Files and storage.** `FilePort` added. Both apps now store and load files
  only through platform ports, and an ESLint rule enforces this.
- **Part Lab rebuilt.** It now uses the feature graph, with:
  - a sketch editor and feature inspector
  - keyboard point nudging and tab navigation
  - live-region announcements
  - undo/redo and autosave
- **Simulator.** It migrates imported parts and shows mesh-derived dimensions
  and mass.

### How to run

```sh
npm ci
npm run check
npm run modeler            # http://localhost:5174
npm run dev                # simulator, http://localhost:5173
npm run modeler:benchmark  # kernel gate timing
```

### What is tested

`npm run check` passes locally: lint, typecheck, 83 tests, and both builds.

- **Hand-calculated geometry:** plate volume, mass, and box inertia; hole
  volume and centre-of-mass shift; L-shape centroid; blind-pocket centroid;
  fillet area loss; circle-cut equals hole.
- **Damage limits:** bending limits.
- **Solver:** states, drag semantics, and determinism.
- **Formats:** v1 → v2 migration, both JSON schemas, and save → load
  identity.
- **Exports:** STL and 3MF re-parsed with three.js and with JSZip +
  fast-xml-parser, with volume and bounds compared.
- **Print checks:** each check.
- **Editor:** axe-core runs on every panel, plus keyboard tab, nudge, and
  undo/redo paths, an invalid-edit rejection, autosave/file ports, and a v1
  autosave restore.
- **Browser check:** a filleted, pocketed, holed part was built in Part Lab
  and imported into the simulator. Mass agreed with the hand calculation
  (40.39 g).
- **CI:** the same check passed on Ubuntu, Windows, and macOS in
  [CI run 46271329323](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46271329323).

### Known limitations

See [`LIMITATIONS.md`](./LIMITATIONS.md):

- prismatic features only
- no STEP export
- bounding-box collider
- illustrative print and material values
- estimated bending limit
- form-driven sketch editing (no freehand drawing yet)
- manual contrast and screen-reader pass deferred to Step 6

### Next three tasks

1. Owner review and merge of the Step 2 pull request.
2. Step 3 Phase A: ask the owner to paste the current V5RC Robot rules, then
   propose the assembly, part-library, and buildability-checker design.
3. Replace the bounding-box collider with kernel-mesh convex decomposition (or
   a compound of boxes) so holes and cuts affect contact.

## Step 3 completion record

### Summary

- **Rule source:** the V5RC *Override* Game Manual v2.1 (2026-10-08),
  Section 4 Robot rules and SG2/SG3, read from manuals.vex.com.
- **Kit and part data:**
  - The official contents list for kit 276-7120 is transcribed.
  - Part geometry and masses come from VEX product pages, and every value is
    tagged published, derived, or placeholder (see `BUILDER.md`).
- **Battery check:** the Step 1 battery data was confirmed against VEX's spec
  table (LiFePO4, 12.8 V).
- **Part schema v3:** adds `manufacturing`, with a tested migration, because
  R18 bans 3D printed Robot parts.
  - Part Lab now explains R18 and R24.
  - The builder checks sheet plastic against R24.
- **Headless builder** (`packages/core/src/builder`):
  - part library with holes on the 0.5 in grid, and a cut tool
  - robot schema v2 with a v1 migration
  - screws and shafts linked to specific holes
  - attach suggestions
- **Checks:**
  - physical: hole alignment, screw grip, termination, shafts, floating
    parts, interference, kit quantities, unmeasured data
  - Override v2.1 rules: R3, SG2, SG3, R4, R6, R7 (manual), R10, R11, R12,
    R16, R18, R22, R24, R28
  - competition or practice mode
- **Outputs:** BOM (CSV), build order, mass and centre of mass, static tipping
  estimate, dimensioned SVG drawing, assembly STL. STEP is explained as
  unavailable (ADR 0003).
- **Builder UI** at simulator `#/builder`:
  - three.js view ([ADR 0004](./adr/0004-3d-renderer.md))
  - keyboard placement, attach dialog, navigable check results with manual
    links
  - undo/redo and autosave through ports
- **Sample robot:** a sample drive base built by hole mating; it validates
  buildable and legal.

### How to run

```sh
npm ci
npm run check
npm run dev    # then open http://localhost:5173/#/builder
```

### What is tested

`npm run check` passes locally: lint, typecheck, 124 tests, and both builds.
`npm audit` reports 0 vulnerabilities.

- **Rules:** one test per automated rule, including pass and fail cases where
  the library allows them. R16 and R22 are data guards because no library
  part violates them.
- **Physical checks:** misaligned holes, short screw, missing nut, floating
  part, overlap, over kit quantity, cut on electronics.
- **Sample robot:** acceptance (buildable, legal, BOM counts checked by hand),
  plus BOM/mass consistency.
- **Tipping:** a hand-calculated base-plate case.
- **Build order and outputs:** build order completeness, drawing, STL, STEP
  explanation.
- **Formats:** robot v1 → v2 and part v2 → v3 migrations, both JSON schemas.
- **Attach helper.**
- **Builder UI:** axe on every panel, plus keyboard select/move/rotate/attach/undo
  with focus retention, the navigable checker, kit limits, autosave, exports,
  and R18 on an imported part.
- **Browser check:** the 3D view renders the sample, clicking a part selects
  it, and real keyboard moves keep focus.
- **CI:** the same check passed on Ubuntu, Windows, and macOS in
  [CI run 46275351084](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46275351084).

### Known limitations

See [`LIMITATIONS.md`](./LIMITATIONS.md):

- box geometry
- placeholder part data, notably the 11 W motor's mass and size
- static tipping estimate
- expansion checked only at declared poses
- many kit parts not yet modelled
- R7 and the R11 drive-only clause checked by hand
- no Q&A rulings or Legal Parts List import

### Next three tasks

1. Owner review of the Step 3 pull request and measurement of the placeholder
   part values (motor, standoffs, nuts, wheels), so mass and tipping become
   verified.
2. Model the remaining kit parts (gussets, bearing blocks, sprockets and
   chain, slides, sensors), and add hinge joints so poses come from joint
   ranges.
3. Step 4 Phase A: ask the owner to paste the Override Scoring and Specific
   Game Rules sections and the field dimensions, then propose the game
   platform design.

## Step 5 progress record

- **C1** (PR #12): Pyodide worker, `vex` core (Brain, Motor/MotorGroup,
  Controller, Competition), Stop, Ports table.
- **C2** (PR #21): DriveTrain/SmartDrive, Inertial, Bumper, Range Finder and
  Potentiometer on 3-wire ports, Controller and Brain screen touch callbacks,
  cooperative Event; Thread explained as unavailable.
- **C3** (PR #24): Record → code (exact replay and readable steps), `.py`
  export and copy with the MicroPython check, CodeMirror 6 editor (ADR 0006),
  two-pane coding workspace.
- **D** (controls, testing and modes):
  - **Controller mapping screen** (Controls tab): every control can be
    rebound; profiles are saved per device; an input test lists what the
    browser sees.
  - **Monte Carlo tester** (Test tab): seeded variations, success rate, and a
    95 % Wilson interval.
  - **Beginner mode:** five lessons with goal checks.
  - **Expert mode:** 35 physics parameters, applied in the worker.
  - **Docs:** the input device support matrix (`LIMITATIONS.md`), the V5
    Controller owner test, and the VEXcode VR finding
    (`INPUT-DEVICES.md`).

### Acceptance status

- **Sample program drives the robot in a test:** met. A VEXcode-style program
  does this in `code-runtime.test.ts` and `code-sensors.test.ts`.
- **Support matrix:** done. Each cell is verified, untested or unsupported,
  with evidence; only keyboard + mouse on macOS Chromium is verified so far.
- **V5 Controller over USB:** untested. It needs the owner test in
  `INPUT-DEVICES.md`; nothing is claimed until results come back.
- **VEXcode VR sync:** VEX offers no supported integration. The fallback is
  EVO's own compatible API (done).

### Next three tasks

1. **Owner:** run the V5 Controller test in `docs/INPUT-DEVICES.md` on each OS
   and browser available, and send the copied input reports. Also try an Xbox
   or PlayStation pad, so the matrix can be filled in.
2. **Owner:** test an exported program on a real V5 Brain (VEXcode V5 Python)
   and report what fails. Also measure the placeholder sensor values
   (Inertial noise and drift, Range Finder range and noise).
3. **Builder wiring:** place sensors in the builder (Step 3 wiring model) so
   the Bumper and Range Finder sit where they are mounted, replacing the Ports
   table defaults.

## Audit P2 record (UI)

- **Builder drag-and-drop:** drag a part from the library onto the 3D view.
  A green ring shows the hole it will land on. It drops unrotated, with one
  of its holes on the robot's 0.5 in hole lattice, resting on the part below
  it. It is one undoable edit, and the part is then selected so the keys act
  on it. Pressing the part still adds it above the robot (the keyboard path,
  WCAG 2.2 §2.5.7).
- **First-run help tour** on the builder, play and code pages: a modal
  dialog that keeps focus inside, closes with Escape, and is reopened with
  Help or `?`. It is remembered through `StoragePort`
  (`evo.help.tour.<page>.v1`).
- **Builder modules:** `app.ts` (701 lines) is split into `layout.ts`,
  `panels.ts`, `commands.ts` (pure edits), `drop.ts`, `keyboard.ts`,
  `autosave.ts` and `html.ts`, with no behaviour change. `app.ts` now holds
  view state and event wiring.
- **Layout fix:** on windows wider than 1100 px, the long part lists scroll
  inside their columns, so the 3D view fits the window instead of growing to
  the lists' height.
- **Not done:** the audit's Part Lab drag, Part Lab tour, Help panel of
  shortcuts, hole-pair rings and interference tint while dragging, and
  dragging placed parts within the view.

## Step 4 progress record

### Summary

- **4a (PR #9):** `data/games/override-v2.1.json` (timing, points, AWP,
  ranking, field, Goals, Toggles, Loaders and the 73-object starting layout
  transcribed from Appendix A); `evaluateField` (SC2–SC6) with a rule-ID
  reason per object; `autonomousBonus` (SC7); `autonomousWinPoint` (SC8,
  standard and Worlds-qualifying); fixed-step match flow; `rankTeams` (WP,
  AP, SP, T13).
- **4b (PR #11):** `OverrideFieldSim` and the `#/play` page: driving with
  keyboard or gamepad, grab and stack Pins and Cups, Toggles, match timer,
  live score with explanations.

### What is tested

The manual's SC5 table and Figure SC2-2, the AWP variants, Autonomous Bonus
cases, match timing at 240 Hz, ranking, zones, a drive-speed hand
calculation (1.064 m/s free speed), grab-and-score, and the play page with
axe. CI passed on Ubuntu, Windows and macOS for both pull requests.

### Known limitations

See `LIMITATIONS.md` ("Step 4 game engine", "Playable field").

### Next three tasks

1. Merge Step 5 part C1 (V5 Python), then C2 (sensors, drivetrain,
   callbacks) and C3 (record controls to code, export).
2. Audit plan P1: one source of truth for the workflow instructions.
3. Audit plan P3: damping and contact tuning, then opponents and the fault
   system (P6, P5).

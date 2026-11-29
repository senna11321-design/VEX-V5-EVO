---
description: Step 1 — headless physics layer on Rapier (motors, gears, wheels, joints, damage, sensors, replay)
argument-hint: "[approved | verify]"
---

# Step 1 — Physics engine

## How to run this command

Arguments: `$ARGUMENTS`

- **No arguments → Phase A (audit + design).** Do not change any source files.
  1. Read `CLAUDE.md`, `docs/ROADMAP.md`, `docs/LIMITATIONS.md`, and the docs and
     code listed under "Read first".
  2. Audit what already exists against every item in "Deliverables" and
     "Acceptance". Make a table: item, status (done / partial / missing /
     wrong), evidence (file and line), fix needed.
  3. Propose the design for what is missing or wrong: modules and files, data
     formats, key equations or algorithms, libraries (with checked versions and
     licences), test plan, and every assumption.
  4. List open questions and anything you need from the owner.
  5. STOP. Wait for `/step-1 approved` (optionally with changes).
- **`approved` → Phase B (implement).** Implement the approved design only.
  1. Create a branch `step-1/<short-topic>`.
  2. Work in small commits. Each commit keeps `npm run check` green.
  3. Write tests first or alongside code; physics tests use hand-calculated
     values with the working shown.
  4. Update docs, `docs/LIMITATIONS.md`, and `docs/ROADMAP.md`.
  5. Run `npm run check` locally, push, open a pull request, and wait for CI on
     Ubuntu, Windows, and macOS. Fix failures at their cause.
  6. Finish with the end-of-step report from `CLAUDE.md`, then STOP. Do not
     begin the next step.
- **`verify` → audit only.** Run Phase A step 2 plus `npm run check`, report
  the table and failures, propose fixes, and STOP.

## Goal
A thin, highly configurable, deterministic physics layer on the engine chosen in
ADR 0002. Everything physical comes from data. Fully headless and unit-tested.

## Read first
`docs/adr/0002-physics-engine.md`, `docs/PHYSICS.md`, `docs/CONVENTIONS.md`,
`docs/schemas/physics.schema.json`, `packages/core/src/physics/`,
`packages/core/data/`, `packages/core/test/physics*.test.ts`.

## Deliverables
- **Motors:** torque/speed curve, stall torque, free speed, current limit,
  thermal model (with VEX's published derating as data), battery voltage sag.
- **Gear trains:** ratios, compound trains; chain/belt only if parts are in the
  Super Kit (check the kit contents data, do not assume).
- **Wheels:** standard, omni, mecanum; friction per material pair; slip
  (longitudinal and lateral).
- **Joints:** revolute, fixed, prismatic; limits and parameters from data.
- **Damage:** every fastener connection (screw, nut, standoff) has a configured
  strength. When load/impulse exceeds it, remove the connection so the parts
  become independent bodies. Parts can bend or break from stress. Presets:
  arcade and realistic.
- **Game-object stability:** stable stacking and toppling (end-state scoring
  depends on it).
- **Loop:** deterministic fixed-step 240 Hz, input record/replay.
- **Determinism:** use Rapier's cross-platform deterministic build
  (`@dimforge/rapier3d-deterministic-compat`, verify current name/version) and
  add a CI test that compares a replay state hash across all three OS.
- **Debug overlay data:** forces, joint loads, fasteners near failure.
- **Sensors:** encoder resolution, gyro drift, distance range/noise, motor
  temperature/current limits — seeded noise only.
- **Scenario tests**, for example: "2 kg robot pushes a Pin at 0.5 m/s → travel
  distance = X (hand-calculated)" and "a screw rated N newtons breaks at N and
  not below".

## Rules specific to this step
- Rapier's JS API may not expose joint reaction forces. If so, design an
  explicit, documented load estimate and mark it `// APPROXIMATION:`.
- Separate sourced VEX facts (with links) from synthetic placeholder values;
  label synthetic values as such in data and docs.
- Game-piece dimensions/masses (Pins, Cups) must come from the official manual
  — ask the owner if you do not have them.

## Acceptance
- Headless tests pass on all 3 OS; identical inputs → identical state hashes
  across OS.
- No physical constant in code (grep for numeric literals in physics modules and
  justify any that remain, e.g. 0, 1, 2π).
- All approximations listed in `docs/LIMITATIONS.md`.
- STOP and wait for approval.

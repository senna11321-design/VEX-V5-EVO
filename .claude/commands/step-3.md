---
description: Step 3 — robot assembly, Super Kit part library, buildability checker, BOM and exports
argument-hint: "[approved | verify]"
---

# Step 3 — Robot assembly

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
  5. STOP. Wait for `/step-3 approved` (optionally with changes).
- **`approved` → Phase B (implement).** Implement the approved design only.
  1. Create a branch `step-3/<short-topic>`.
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
Build robots from VEX V5 kit parts on the 0.5 in grid, with real fasteners, and
reject anything that cannot be built in real life or breaks V5RC robot rules.
Kits: V5 Classroom Super Kit (276-7120), V5 Competition Starter Kit (276-7130)
and V5 Competition Super Kit (276-7140), each from its official contents list.

## Read first
`packages/core/data/kits/` and `packages/core/data/parts/`, `docs/FORMATS.md`,
`docs/schemas/`, `packages/core/src/modeler/physics-bridge.ts`, `platform/src/index.ts`.

## Before designing
Ask the owner to paste the current V5RC **Robot** rules section (size,
expansion, construction, motor/electronics limits) from the latest official
Game Manual. Do not write any rule number, limit, or wording from memory.

## Deliverables
- **Part library** (data files, modeled by us, no vendor CAD): C-channels,
  plates, standoffs, shafts, gears, wheels, motors, brain, battery, sensors,
  screws, nuts — dimensions and mass with a source link or "measured by"
  note for each value. Quantities match the kit contents list.
- **Placement:** snap-to-grid on the 0.5 in hole pattern; fasteners are real
  objects linking specific holes on specific parts.
- **Cut and file tools:** boolean ops that update geometry, mass, and parts list.
- **Buildability checker**, each failure reported with rule number (from the
  pasted text) or "physical" reason and a fix hint:
  impossible hole alignment, missing fasteners, floating parts, parts not in the
  kit or over kit quantity, motor-count/power limit, size and expansion limits,
  construction rules.
- **Outputs:** bill of materials, build-order guide, total mass, centre of
  mass, tipping-risk estimate (with stated method), dimensioned drawing, STEP
  export (if the kernel supports it; otherwise state why not).
- **Undo/redo and autosave.**
- **Accessibility:** every placement action has a keyboard path (select part,
  move by grid step, rotate, attach); checker results are a navigable list.

## Acceptance
- A sample robot assembles, validates, and exports a BOM.
- Invalid builds are rejected with clear messages; one test per rule.
- STOP and wait for approval.

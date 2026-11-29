---
description: Step 2 — standalone parametric part modeler with STL/3MF export and print checks
argument-hint: "[approved | verify]"
---

# Step 2 — Part modeler (standalone)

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
  5. STOP. Wait for `/step-2 approved` (optionally with changes).
- **`approved` → Phase B (implement).** Implement the approved design only.
  1. Create a branch `step-2/<short-topic>`.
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
An independently runnable part modeler (web build now, desktop wrapper later)
whose parts load in the simulator immediately with correct mass and dimensions.

## Read first
`docs/adr/0003-cad-kernel.md`, `docs/MODELER.md`, `docs/schemas/modeler.schema.json`,
`apps/modeler/`, `packages/core/src/modeler/`, `packages/core/test/modeler.test.ts`,
`platform/src/ports.ts`.

## Deliverables
- **Kernel:** complete the ADR 0003 adoption gate (licence review, spike,
  bundle size, load time on a mid-range laptop). Lazy-load the kernel. If the
  gate fails, use the documented fallback and record what is unsupported.
- **Parametric workflow:** sketch (lines, arcs, circles, constraints as
  feasible), extrude, cut, holes, fillets, and a VEX 0.5 in (12.7 mm) hole-pattern
  helper. Saved documents are kernel-neutral and versioned.
- **Export:** STL and 3MF (valid, unit-correct); save in the simulator part
  format so parts appear in the builder immediately.
- **3D-print readiness:** minimum wall thickness, overhang angle, hole/screw
  clearance. Material presets (PLA, PETG, nylon) feed strength values into the
  damage model; mark them as illustrative until measured.
- **Undo/redo and autosave** for every edit.
- **Platform:** all storage and file access through `StoragePort`/`FilePort`
  (fix any direct `localStorage`/file API use in `apps/modeler` and `apps/web`).
- **Accessibility:** keyboard-operable editor, labelled numeric inputs with
  units, screen-reader announcements for validation results.

## Acceptance
- A modeled part exports valid STL/3MF (check with an independent parser in
  tests) and loads in the simulator with correct mass and dimensions.
- Round-trip tests: save → load → identical document; export → parse →
  matching volume/bounds within stated tolerance.
- STOP and wait for approval.

---
description: Step 4x — owner-added features on top of Steps 3–5 (physics feel, templates and sub-assemblies, Quick Build, drag-and-drop, help, AI opponents, fault system, run deltas)
argument-hint: "[item letter] [approved | verify]"
---

# Step 4x: owner-added features

These features came from the owner after the first build sprint (audit
2026-11-30). They extend Steps 3–5 and follow the same procedure. Each item is
its own pull request.

## How to run this command

Arguments: `$ARGUMENTS`. The first argument is the item letter (A–J below).

- **No `approved` → Phase A (audit + design) for that item.** Don't change
  any source files.
  1. Read `CLAUDE.md`, `docs/ROADMAP.md`, `docs/LIMITATIONS.md`, and the
     files the item names.
  2. Audit what exists:
     - Make a table with columns: item, status (done / partial / missing /
       wrong), evidence (file and line), fix needed.
     - List the exact files that will change.
  3. Propose the design:
     - TypeScript types and JSON Schema changes, with a migration for every
       changed file format.
     - Equations, libraries (with checked versions and licences), tests and
       assumptions.
  4. List open questions, then STOP.
- **`approved` → Phase B.** Same as the step commands:
  - Branch `step-4x/<item>-<topic>`, small commits with `npm run check` green.
  - Tests first or alongside the code, and docs updated.
  - A PR, with CI on Ubuntu, Windows and macOS.
  - The end-of-step report, then STOP.

## Items

- **A. Physics feel.**
  - Damping, restitution, friction, solver iterations and CCD for Pins, Cups
    and robots, so motion is grounded and slightly damped.
  - Every value lives in data and carries an `// APPROXIMATION:` marker.
  - Deterministic drop, impact, wall and robot–robot tests.
- **B. Robot data for joints.**
  - Robot schema v3: revolute and linear joints between instance groups,
    driven by motors.
  - Field-sim mechanism state (arm height, flipper angle).
- **C. Mechanism sub-assemblies.**
  - Basic arm, flipper, lift, pneumatic actuator (marked add-on kit, with a
    kit-legal elastic alternative), intake/conveyor, and bumper/brace.
  - Each one declares:
    - mounting holes and shafts
    - mass and centre of mass
    - motor and pneumatic usage
    - kit legality: `base-kit`, `pneumatics-addon` or `custom`
- **D. Robot templates and Quick Build.**
  - At least 5 full-robot templates.
  - A Quick Build wizard: wheel count and type, base shape, arm, flipper.
  - Presets that use the same deterministic assembler, which places parts on
    the hole grid, computes mass and centre of mass, and runs
    `checkAssembly`.
  - Saved custom templates.
- **E. Drag-and-drop and module split.**
  - Builder and modeler UI split into state, panels, commands and viewport.
  - Pointer drag with snap feedback (ghost, aligned holes, interference).
  - A keyboard equivalent for every drag (WCAG 2.2 §2.5.7).
- **F. Help and tutorials.**
  - A Help panel (`?`) and a dismissible first-run tour in both tools.
- **G. Fault system.**
  - Detectors for SG2, SG3, SG6, SG7, SG9, SG10, SG11, SG13 and GG17.
  - Each fault is auto-applied or flagged for the referee, then confirmed or
    dismissed, and logged in a fault log.
  - Confirmed faults feed SC7, SC8 and the Disqualification rules.
  - Rule text comes from the official manual.
- **H. AI opponents.**
  - Difficulty levels and robot selection.
  - Tactics: Toggle set and defend, scoring, Match Loads per SG11/SG13, and
    the Midfield in the endgame.
  - Obeys GG17 and SG6.
- **I. Run deltas.**
  - Capture runs (events, phases, splits, inputs).
  - Compare against the fastest run, a pinned baseline or the previous run.
  - Total and per-split deltas, a "frankensplit", and action-timing diffs.
  - A table and timeline UI; JSON and CSV export.
- **J. Test hardening.** Edge and failure cases across the items above.

## Constraints that apply to every item

- **Rule-legal output:** templates and Quick Build output must pass
  `checkAssembly`, or report exactly why not. Never silently produce
  overlapping or floating parts.
- **Kit legality:** parts outside the selected kit (for example the V5
  Pneumatics Kit) are flagged clearly. Never present them as kit-legal.
- **IDs:** immutable IDs are separate from editable names (team names,
  license-plate text).

---
description: Step 4 — data-driven game platform, Override first, scoring from physical end state
argument-hint: "[approved | verify]"
---

# Step 4 — Game platform (Override first)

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
  5. STOP. Wait for `/step-4 approved` (optionally with changes).
- **`approved` → Phase B (implement).** Implement the approved design only.
  1. Create a branch `step-4/<short-topic>`.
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

## Precondition (blocking)
Read the **Scoring**, **Specific Game Rules**, field appendix and glossary of
the latest official 2026–27 Override Game Manual at https://manuals.vex.com
(record the version, date, and page URLs in the game data file), plus any
relevant official Q&A. If a section can't be read (for example a drawing with
no text), ask the owner how to obtain it. Never fill gaps from memory; list
missing items as open questions.

## Read first
`docs/FORMATS.md` (game, field, replay), `docs/schemas/formats.schema.json`,
`packages/core/src/physics/`, the pasted manual sections.

## Deliverables
- **Data-driven game definition:** a new game needs data and evaluator plugins,
  no engine changes. Extend the game schema with migrations as needed.
- **Override field and elements** exactly as the manual specifies (12 ft × 12 ft
  field, Cups, Pins, Goals, Toggles, Yellow Pins, Midfield, loaders — confirm
  each against the pasted text).
- **Scoring only from the physical end-of-match state:** stacked/nested Pins and
  Cups, Toggle colours, Yellow Pin ownership, Midfield robots, autonomous bonus,
  autonomous win point — as defined by the manual.
- **Scoring debug view:** for every object, why it counted or did not, citing
  the rule ID.
- **Match flow:** autonomous, driver control, timer, penalties (Violations
  that feed SC7, SC8 and Disqualification; detection rules in `step-4x.md`),
  skills mode.
- **Two-robot alliances,** scripted/AI opponents, replay with free camera, match
  statistics (scoring timeline, damage report), tournament simulation
  (round-robin, rankings per the manual's ranking rules).
- **Accessibility:** alliance and scoring states never rely on colour alone;
  score changes announced to screen readers; replay controls keyboard-operable.

## Acceptance
- One scenario test per scoring rule, using the manual's own examples where it
  gives them; rule IDs cited in code comments and test names.
- STOP and wait for approval.

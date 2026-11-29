---
description: Step 6 — calibration, performance, installers, sharing/mods, licensing, release
argument-hint: "[approved | verify]"
---

# Step 6 — Quality and release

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
  5. STOP. Wait for `/step-6 approved` (optionally with changes).
- **`approved` → Phase B (implement).** Implement the approved design only.
  1. Create a branch `step-6/<short-topic>`.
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

## Read first
`docs/LIMITATIONS.md`, `docs/ROADMAP.md`, `docs/adr/0001-*.md`,
`.github/workflows/ci.yml`, all `package.json` files.

## Deliverables
- **Calibration mode:** user enters measured weights, motor speed/torque, wheel
  friction, Pin/Cup slide; saved as defaults. Write a step-by-step measurement
  procedure (equipment, method, repeats, how values map to data fields).
- **Performance:** target 60 fps with two full robots and all game objects on a
  mid-range laptop. Define the reference machine, add a repeatable benchmark,
  profile, fix, and report numbers per OS/browser.
- **Desktop:** Electron wrapper with secure defaults (context isolation, no
  renderer Node, sandbox, narrow preload implementing `DesktopBridge`); installers
  for Windows, macOS, Linux; code signing/notarisation plan; auto-update path.
- **Web:** PWA/offline option.
- **Sharing:** single-file and link design export; plugin/mod support for
  games, parts, fields with a versioned manifest and sandboxing; community part
  library format.
- **Friendly errors** everywhere: what is wrong and how to fix it.
- **Licensing:** list every third-party licence (generate from the lockfile),
  add `NOTICE`, meet LGPL obligations if OpenCascade.js is used, state clearly
  that the app is unofficial.
- **Accessibility audit:** automated axe run in CI plus a manual keyboard and
  screen-reader pass (VoiceOver, NVDA); fix all AA failures.
- **Docs:** `docs/LIMITATIONS.md` (including WebSerial/WebHID being
  Chromium-only) and `docs/ROADMAP.md` current.

## Acceptance
- CI produces web and desktop builds on all 3 OS as artifacts.
- LIMITATIONS.md and ROADMAP.md are current.
- STOP and wait for approval.

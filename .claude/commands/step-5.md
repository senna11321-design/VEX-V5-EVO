---
description: Step 5 — VEXcode-compatible Python API (Pyodide), input devices, V5 controller verification, auton tools
argument-hint: "[approved | verify]"
---

# Step 5 — Coding and controls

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
  5. STOP. Wait for `/step-5 approved` (optionally with changes).
- **`approved` → Phase B (implement).** Implement the approved design only.
  1. Create a branch `step-5/<short-topic>`.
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

## Phase A must start with two investigations (report before any design)
1. **VEXcode VR sync:** search official VEX sources for any supported
   integration or API. Report what exists with links. If nothing is supported,
   say so plainly; the fallback is our own compatible API.
2. **V5 controller over USB:** for Windows, macOS, and Linux, find out how the
   controller is exposed (serial/CDC, HID, or not at all) using official docs
   and, where possible, hardware tests the owner runs. Give the owner exact test
   instructions (what to plug in, what to run, what output to send back). Do not
   claim support until those results come back.

## Decisions already made
- ADR 0005: Pyodide (CPython) in a Web Worker with shared memory and a
  cross-origin-isolation service worker. The V5 Brain runs MicroPython, so
  export must flag CPython-only features.
- Owner additions: record Controller input and turn it into code (exact replay
  and readable `drive_for`/`turn_for` steps).

## Read first
`platform/src/index.ts` (`InputPort`; there is no V5 controller port yet), `docs/adr/0001-*.md`,
`packages/core/src/physics/`, `docs/LIMITATIONS.md`.

## Deliverables (after approval)
- **Python API** via Pyodide in a Web Worker, compatible with the VEX V5 /
  VEXcode Python API for motors, drivetrain, sensors, controller, and timers, so
  VEXcode-style programs run unchanged. Implement from the public API reference;
  list every unsupported call and raise a clear error for it.
- **Inputs:** keyboard + mouse; Xbox and PlayStation gamepads via the Gamepad
  API; V5 controller via WebSerial/WebHID in Chromium and a native path in the
  desktop wrapper — only what the verification proved works.
- **Controller mapping screen** with saved profiles per device.
- **Autonomous routine recorder** and **Monte Carlo tester** (run N times with
  seeded small variations, report success rate and confidence interval).
- **Beginner mode** (guided tutorials) and **expert mode** (all physics
  parameters).
- **Accessibility:** code editor and mapping screen fully keyboard-operable;
  remappable controls; no input requires simultaneous presses without an
  alternative.

## Acceptance
- A sample VEXcode-style program drives the robot in a test.
- A support matrix (device × OS × browser/desktop) in `docs/LIMITATIONS.md`,
  each cell "verified", "unsupported", or "untested", with evidence.
- STOP and wait for approval.

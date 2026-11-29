---
description: Step 0 — architecture, ADRs, formats, scaffold, platform ports, CI (no feature code)
argument-hint: "[approved | verify]"
---

# Step 0 — Architecture (no feature code)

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
  5. STOP. Wait for `/step-0 approved` (optionally with changes).
- **`approved` → Phase B (implement).** Implement the approved design only.
  1. Create a branch `step-0/<short-topic>`.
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
A documented architecture and an empty-but-real scaffold that builds, lints, and
passes a trivial test on Windows, macOS, and Linux in CI.

## Read first
`docs/ARCHITECTURE.md`, `docs/CONVENTIONS.md`, `docs/FORMATS.md`,
`docs/adr/0001-*.md` to `0003-*.md`, `docs/schemas/`, `platform/src/`,
`.github/workflows/ci.yml`, `eslint.config.js`, all `package.json` and
`tsconfig*.json` files.

## Deliverables
1. `docs/ARCHITECTURE.md`: module diagram (core, modeler, builder, game,
   scripting, input, UI, platform), dependency direction, headless core + UI
   shell, how the boundary is enforced.
2. `docs/adr/0001-tech-stack.md`: web-first TypeScript; Electron vs Tauri for
   the desktop wrapper. State that WebSerial/WebHID are Chromium-only, so Tauri
   (WKWebView on macOS, WebKitGTK on Linux) may need native Rust for the V5
   controller. Compare at least 3 overall options and decide.
3. `docs/adr/0002-physics-engine.md`: Rapier (WASM) vs MuJoCo vs Bullet vs
   custom. Address cross-platform determinism explicitly (which package build).
4. `docs/adr/0003-cad-kernel.md`: OpenCascade.js vs CadQuery vs build123d.
   Make a decision (or mark it Proposed) with licence notes and an adoption gate.
5. `docs/FORMATS.md` + `docs/schemas/formats.schema.json`: part, fastener,
   robot, field, game definition, replay — covering dimensions, mass, material,
   friction, motor curve, gear ratio, fastener strength, damage thresholds.
   Each has `schemaVersion`; migration helper with tests.
6. `docs/CONVENTIONS.md`: axes, handedness, rotation order, SI units, exact
   conversion constants, timing, determinism rules, data policy, approximation
   marker.
7. Scaffold: npm workspaces, strict TypeScript, ESLint (with headless-core
   rules), Vitest, Vite; `/platform` ports for storage, files, gamepad, V5
   controller (refuses to connect until verified), window/menu, each with web
   and desktop adapters and tests; CI matrix on ubuntu/windows/macos.

## Acceptance
- `npm run check` passes locally and in CI on all three OS.
- Core cannot import host APIs (a deliberate violation fails lint/typecheck —
  demonstrate it, then remove it).
- Every claim about a library is sourced.
- STOP and wait for approval.

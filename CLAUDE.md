# EVO Simulator — project rules for Claude Code

Unofficial, cross-platform app to design, test, and compete with robots built
from the VEX V5 Classroom Super Kit, following official V5RC rules. Not
affiliated with or endorsed by VEX Robotics.

Work is done in numbered steps (0–6). Each step has a slash command in
`.claude/commands/step-N.md`. Run `/step-N` for the design proposal, then
`/step-N approved` to implement after the owner approves. Work the owner adds
on top of a step (physics feel, robot templates, drag-and-drop, AI opponents,
the fault system) is in `.claude/commands/step-4x.md`.

## Source of truth for instructions

`CLAUDE.md` and `.claude/commands/*.md` are the only place project rules and
step procedures live. `.github/copilot-instructions.md` and
`.github/prompts/*.prompt.md` only point here, so other assistants follow the
same rules. `npm run check` fails if they grow their own instructions
(`tools/check-instructions.ts`). Change rules here, never there.

## Repository map

- `packages/core` — headless TypeScript simulation and domain logic. No DOM,
  Node, Electron, Tauri, or `@evo/platform` imports (enforced by tsconfig and
  ESLint).
- `apps/web` — simulator web shell (Vite). `apps/modeler` — standalone part
  modeler (Vite).
- `platform` — host ports and the web adapter (`index.ts`), file port (`files.ts`), and
  desktop adapter contract (`desktop.ts`). All storage, file, gamepad, V5 controller, and
  window/menu access goes through these ports.
- `docs/` — ARCHITECTURE, CONVENTIONS, FORMATS, PHYSICS, MODELER,
  LIMITATIONS, ROADMAP, `adr/`, `schemas/`.

## Commands

```sh
npm ci                 # install (Node 24)
npm run lint
npm run typecheck
npm test               # Vitest, all workspaces
npm run build          # both web apps
npm run check          # everything above + instruction check; must pass before any step is "done"
```

## Hard constraints

- Windows and macOS required, Linux if possible. CI (`.github/workflows/ci.yml`)
  runs `npm run check` on all three. A step is not done until CI is green on all
  three.
- Web-first TypeScript (Chrome, Edge, Firefox, Safari). Electron desktop wrapper
  later (ADR 0001) with no core rewrite.
- Physics is realistic, derived from explicit maths, simple to read.
- Every physical value lives in versioned JSON data: dimensions, mass, material,
  friction, motor curves, gear ratios, fastener strength, field layout, game
  rules. No magic numbers in code.
- Every user-designed part and robot must be buildable in real life.
- Every file format has `schemaVersion` and migration code with tests.

## Conventions

- SI units internally (m, kg, s, N, rad). Inches only at the UI/import/export
  boundary. Axes and handedness: `docs/CONVENTIONS.md`.
- Fixed 240 Hz physics, 60 Hz rendering with interpolation. Deterministic and
  replayable: no `Math.random`, `Date.now`, or `performance.now` in core;
  use the seeded PRNG and fixed-step clock.
- Prefer established libraries; record each choice in `docs/adr/`.
- Small modules, explicit types, doc-comments stating units and assumptions.
- Every feature ships with tests. Physics tests compare against hand-calculated
  values shown in the test or `docs/PHYSICS.md`.
- Undo/redo and autosave in the builder and modeler from their first feature.

## Quality and accessibility bar (applies to all UI work)

- WCAG 2.2 AA: full keyboard operation, visible focus, labelled controls,
  sufficient contrast, screen-reader names and live regions for status.
- Never rely on colour alone: alliance, scoring, and warning states also use
  shape, pattern, or text. Respect `prefers-reduced-motion`.
- Error messages say what is wrong and how to fix it.
- Test accessibility with automated checks (e.g. axe) plus a keyboard-only pass.

## Behaviour rules (non-negotiable)

1. Before coding a step, propose the design and assumptions, then STOP and wait
   for approval.
2. One step at a time. Never start a later step early.
3. NEVER guess VEX rule text, rule numbers, dimensions, or point values. The
   source of truth is the latest official English Game Manual (read it at
   https://manuals.vex.com and record the version, date, and page URLs) and
   the official Q&A. If you cannot read the text, stop and ask the owner to
   paste it. Store rule IDs, numbers, one-line paraphrases, and links only.
4. NEVER claim VEXcode VR sync or V5 controller support without verification on
   real hardware/OS. If unsupported, say so and use the fallback.
5. Mark every approximation in code with `// APPROXIMATION:` (Description,
   Reason, Impact) and list it in `docs/LIMITATIONS.md`.
6. Do not copy VEX manuals, CAD files, or logos into the repo. Model parts
   ourselves and link to official sources. Do not use the VEX name or logo in
   product branding.
7. If something is risky or uncertain, say so plainly and offer options. Do not
   fake it, and never weaken or skip a test to make CI pass.
8. Facts about third-party libraries (versions, licences, APIs, browser
   support) must be checked against current docs, not memory. Cite the source.
9. Work on a branch and open a pull request; never push to `main` directly.

## End-of-step report (every step)

1. Summary of what changed.
2. How to run it.
3. What is tested (and the CI run link once green on all 3 OS).
4. Known limitations (and confirm `docs/LIMITATIONS.md` is updated).
5. Next 3 tasks (update `docs/ROADMAP.md`).

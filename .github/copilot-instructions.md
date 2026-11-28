# PROJECT
Cross-platform desktop app: design, test, and compete with robots for the VEX V5 Classroom Superkit, following official VEX V5RC rules.
Modules: physics core, part modeler (standalone app), assembly/builder, game platform (first game: 2026-27 "Override"), VEX-compatible robot coding API, multi-device controls.

# HARD CONSTRAINTS
- MUST run on Windows and macOS; Linux if possible. CI builds/tests all three.
- Physics MUST be realistic, derived from explicit maths/definitions, with simple readable structure.
- All physical values are data-driven (JSON/TOML): dimensions, mass, material, friction, motor curves, gear ratios, fastener strength, field layout, game rules. No magic numbers in code.
- Every user-designed robot/part MUST be buildable in real life (validated by the buildability checker).
- Simulation core MUST be headless (no UI/window dependency) and unit-testable.

# CONVENTIONS
- Internal units: SI (m, kg, s, N). Convert to inches only in UI. Document the coordinate system/axes once in docs/CONVENTIONS.md and use it everywhere.
- Physics: fixed timestep (default 240 Hz), decoupled from render (60 Hz) with interpolation. Deterministic; replayable from recorded inputs.
- All file formats (part, robot, field, game) carry `schemaVersion` and have migration code.
- Prefer established libraries (rigid-body engine, CAD kernel) over custom implementations. Justify each dependency in docs/adr/.
- Small modules, explicit types, doc-comment every physics assumption and unit.
- Every feature ships with tests. Physics tests compare against hand-calculated values.
- Undo/redo and autosave in builder and modeler.

# BEHAVIOUR RULES
- Before coding a step: propose design, list assumptions, wait for approval.
- Work one step at a time; do not start later steps early.
- NEVER guess VEX rule text or point values. Source of truth = latest official English Game Manual + official Q&A. If missing, stop and ask the user to paste the section.
- NEVER claim VEXcode VR sync or V5 controller support without verification. If unsupported, state it and use the fallback (compatible API / tested serial or HID path).
- Flag every approximation or fake as `// APPROXIMATION:` and list it in docs/LIMITATIONS.md.
- Do not copy VEX manuals, CAD files, or logos into the repo. Link to official sources. App is unofficial.
- End each step with: summary, how to run, what is tested, known limitations, next 3 tasks (update docs/ROADMAP.md).

---
description: Step 0 - architecture, data formats, conventions (no feature code)
mode: agent
---

# TASK

Produce architecture only. Write no feature code.

# DELIVERABLES

1. `docs/ARCHITECTURE.md`: module diagram (core, modeler, builder, game, scripting, input, UI), dependency direction (core depends on nothing UI), process model (headless core + UI shell).
2. `docs/adr/0001-tech-stack.md`: choose stack meeting Windows/macOS/Linux; compare at least three options, for example Rust core + Tauri UI, TypeScript + Tauri/Electron, C++ + Qt, or Godot; decide with reasons.
3. `docs/adr/0002-physics-engine.md`: compare Rapier, MuJoCo, Bullet, and custom implementation; decide.
4. `docs/adr/0003-cad-kernel.md`: compare OpenCascade, CadQuery, and build123d; decide.
5. `docs/FORMATS.md`: JSON schemas with `schemaVersion` for part, fastener, robot, field, game-definition, and replay. Include dimensions, mass, material, friction, motor curve, gear ratio, fastener strength, and damage thresholds.
6. `docs/CONVENTIONS.md`: SI units, axes, handedness, and timestep policy.
7. Repository scaffold, CI matrix for Windows/macOS/Linux, lint, and test runner.

# ACCEPTANCE

- The empty scaffold builds.
- A trivial test passes on Windows, macOS, and Linux in CI.
- No feature code is added.
- Stop and wait for approval.

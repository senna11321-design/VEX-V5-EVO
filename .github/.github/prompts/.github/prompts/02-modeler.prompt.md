---
description: Step 2 - standalone part modeling tool with 3D-print export
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md` and `docs/adr/0003-cad-kernel.md`.

# TASK

Build a standalone desktop part modeler runnable on a laptop.

# IMPLEMENT

- Parametric workflow: sketch, extrude, cut, holes, fillets, VEX 0.5-inch hole-pattern helper.
- Use the chosen CAD kernel; do not implement a custom kernel.
- Export STL and 3MF; save parts in the simulator's part format (`docs/FORMATS.md`) so they appear in the builder immediately.
- 3D-print readiness check: wall thickness, overhangs, hole/screw clearance; material presets for PLA, PETG, and nylon feeding strength values into the damage model.
- Undo/redo and autosave.

# ACCEPTANCE

- A modeled part exports to valid STL/3MF.
- A model loads in the simulator with correct mass and dimensions.
- Tests cover export and round-trip behavior.
- Work is stopped and presented for approval after this step.

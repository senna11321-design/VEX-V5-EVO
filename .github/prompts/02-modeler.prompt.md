---
description: Step 2 - standalone part modeling tool with 3D-print export
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md` and `docs/adr/0003-cad-kernel.md`.

# TASK

Build a standalone desktop part modeler runnable on a laptop.

# IMPLEMENT

- Parametric sketch, extrude, cut, holes, fillets, and a VEX 0.5-inch hole-pattern helper.
- Use the chosen CAD kernel; do not implement a custom kernel.
- Export STL and 3MF.
- Save parts in the simulator's part format so the builder can load them immediately.
- Check wall thickness, overhangs, and hole/screw clearance.
- Provide PLA, PETG, and nylon material presets.
- Implement undo/redo and autosave.

# ACCEPTANCE

- A modeled part exports to valid STL/3MF.
- A model round-trips into the simulator with correct mass and dimensions.
- Tests cover export and round-trip behavior.
- Stop and wait for approval after this step.

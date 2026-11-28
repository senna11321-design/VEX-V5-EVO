---
description: Step 1 - configurable physics engine with damage model
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md` and `docs/adr/0002-physics-engine.md`.

# TASK

Implement the physics core as a thin configurable layer on the chosen engine.

# IMPLEMENT

- Motors: torque/speed curve, stall torque, current limit, temperature model, battery voltage sag.
- Gear trains and ratios; chain/belt abstractions if in kit.
- Wheels: standard, omni, mecanum; friction model per material pair; slip.
- Joints: revolute, fixed, prismatic; all parameters from data files.
- Damage model: each fastener (screw, nut, standoff connection) has configurable strength threshold; when impulse/load exceeds it, connection is deleted and parts become independent bodies. Parts also bend/break from stress. Thresholds configurable. Presets: arcade vs realistic.
- Stable stacking and toppling of game objects, since final-state scoring depends on this.
- Deterministic fixed-step loop (240 Hz default); record/replay inputs.
- Scenario tests, for example:
  - A 2 kg robot pushes a Pin at 0.5 m/s; expected travel distance = X.
  - A screw rated at N newtons breaks at N.
- Debug overlay data: forces, joint loads, fasteners near failure.

# ACCEPTANCE

- Headless tests pass on all three operating systems.
- Same inputs produce identical results across runs.
- All constants are loaded from data files.
- Every approximation is listed in `docs/LIMITATIONS.md`.
- Work is stopped and presented for approval after this step.

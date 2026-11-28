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
- Gear trains and ratios; chain/belt abstractions if included in the kit.
- Wheels: standard, omni, mecanum; friction model per material pair; slip.
- Joints: revolute, fixed, prismatic; all parameters from data files.
- Damage model: configurable fastener strength thresholds. When impulse/load exceeds a threshold, delete the connection and make parts independent bodies.
- Bending/breaking of parts from configurable stress thresholds.
- Arcade and realistic presets.
- Stable stacking and toppling of game objects.
- Deterministic fixed-step loop at 240 Hz by default.
- Record/replay inputs.
- Debug data: forces, joint loads, and fasteners near failure.

# ACCEPTANCE

- Headless tests pass on Windows, macOS, and Linux.
- Same inputs produce identical results across runs.
- Physical constants come from data files.
- Every approximation is listed in `docs/LIMITATIONS.md`.
- Stop and wait for approval after this step.

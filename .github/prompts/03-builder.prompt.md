---
description: Step 3 - robot assembly, cutting/filing, buildability checker
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md`.

# TASK

Implement robot assembly and validation.

# IMPLEMENT

- Superkit part library for C-channels, plates, standoffs, shafts, gears, wheels, motors, brain, battery, sensors, screws, and nuts.
- Store accurate dimensions and mass as data files.
- Model parts without importing VEX CAD.
- Snap-to-grid placement on the 0.5-inch hole pattern.
- Represent fasteners as real objects linking specific parts.
- Cutting and filing tools must update geometry, mass, and the parts list.
- Buildability checks for holes, fasteners, kit membership, motor count, size, expansion, and construction.
- Report rule-numbered failures.
- Export BOM, build guide, weight, centre of mass, tipping risk, dimensioned drawing, and STEP.
- Implement undo/redo and autosave.

# ACCEPTANCE

- A sample robot assembles and passes validation.
- Invalid builds are rejected with clear messages.
- BOM export works.
- Tests cover each implemented rule.
- Stop and wait for approval after this step.

---
description: Step 3 - robot assembly, cutting/filing, buildability checker
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md`.

# TASK

Implement robot assembly and validation.

# IMPLEMENT

- Superkit part library for C-channels, plates, standoffs, shafts, gears, wheels, motors, brain, battery, sensors, screws, and nuts, with accurate dimensions and mass as data files.
- Model parts independently; do not import VEX CAD.
- Snap-to-grid placement on the 0.5-inch hole pattern.
- Fasteners must be real objects linking specific parts.
- Cutting and filing tools must update geometry, mass, and the parts list through boolean operations.
- Buildability checker for impossible hole alignment, missing fasteners, parts not in the kit, motor-count limits, and current V5RC robot size, expansion, and construction rules.
- Report each failure with its rule number.
- Output bill of materials, build-order guide, weight, centre of mass, tipping risk, and dimensioned drawing/STEP export.
- Undo/redo and autosave.

# ACCEPTANCE

- A sample robot assembles and passes validation.
- Invalid builds are rejected with clear messages.
- BOM export works.
- Tests cover each implemented rule.
- Work is stopped and presented for approval after this step.

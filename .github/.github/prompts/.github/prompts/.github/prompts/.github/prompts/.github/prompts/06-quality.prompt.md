---
description: Step 6 - calibration, performance, packaging, licensing
mode: agent
---

# TASK

Calibration, performance, packaging, and distribution.

# IMPLEMENT

- Calibration mode:
  - user-entered measured weights
  - motor speed/torque
  - wheel friction
  - Pin/Cup slide
  - store values as defaults
  - document the measurement procedure
- Performance:
  - target 60 fps with two full robots and all game objects on a mid-range laptop
  - profile and report results
- Packaging:
  - installers for Windows, macOS, and Linux
  - auto-update path
- Sharing:
  - single-file/link design export
  - plugin/mod support for games, parts, and fields
  - community part-library format
- Friendly error messages explaining what is wrong and how to fix it.
- Licensing:
  - list all third-party licenses
  - add `NOTICE`
  - state that the app is unofficial
  - do not use VEX names or logos without approval

# ACCEPTANCE

- CI produces installers on all supported operating systems where available.
- `docs/LIMITATIONS.md` is current.
- `docs/ROADMAP.md` is current.
- Work is stopped and presented for approval after this step.

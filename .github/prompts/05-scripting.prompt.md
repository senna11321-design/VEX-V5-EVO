---
description: Step 5 - VEX-compatible coding API and controller support
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md`.

# TASK

Implement the robot programming and input system.

# IMPLEMENT

- Investigate whether VEX provides supported VEXcode VR synchronization.
- Do not claim synchronization or V5 controller support unless verified.
- Otherwise implement a Python-compatible VEX V5/VEXcode-style API for motors, drivetrain, sensors, controller, and timers.
- Simulate encoders, gyro drift, distance sensors, motor temperature, and current limits.
- Support keyboard, mouse, Xbox controllers, PlayStation controllers, and tested V5 controller paths.
- Add controller profiles, autonomous recording, Monte Carlo testing, and beginner/expert modes.

# ACCEPTANCE

- A VEXcode-style test program drives the robot.
- Every input method is verified or documented as unsupported per operating system.
- Unverified integrations are not claimed.
- Stop and wait for approval after this step.

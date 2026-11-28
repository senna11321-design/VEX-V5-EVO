---
description: Step 5 - VEX-compatible coding API and controller support
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md`.

# TASK

Robot programming and input.

# IMPLEMENT

- First investigate and report whether VEX provides supported integration for VEXcode VR synchronization.
- If supported integration is unavailable or unverified, implement a Python API compatible with the VEX V5/VEXcode API:
  - motors
  - drivetrain
  - sensors
  - controller
  - timers
- Programs must only claim VEXcode compatibility if verified; otherwise document compatibility as an approximation.
- Sensor simulation:
  - encoder resolution
  - gyro drift
  - distance range/noise
  - motor temperature and current limits
- Inputs:
  - keyboard and mouse
  - Xbox and PlayStation gamepads
  - VEX V5 controller over USB cable
- Test how a V5 controller is exposed on Windows, macOS, and Linux.
- Implement only verified support; document unsupported platforms.
- Controller mapping screen with saved profiles per device.
- Autonomous routine recorder and Monte Carlo tester.
- Beginner guided tutorials and expert parameter mode.

# ACCEPTANCE

- A sample VEXcode-style program drives the robot.
- Each input device is verified or documented as unsupported per operating system.
- Unverified VEXcode VR synchronization is not claimed.
- Work is stopped and presented for approval after this step.

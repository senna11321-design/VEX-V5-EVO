# Coding (V5 Python)

Open `#/code` in the simulator.

## Writing and running

- **The program:** written against the VEXcode V5 Python API. EVO implements a `vex` module from the [public reference](https://api.vex.com/v5/home/python/); no VEX code is used.
- **Layout:**
  - The program editor is on the left, with a Console below it for errors and the export check.
  - The Playground on the right has **▶ Start**, **■ Stop** and **Run match**, the field view, and these tabs:
    - **Learn** (beginner mode only)
    - **Brain**
    - **Controller**
    - **Record**
    - **Test** (Monte Carlo)
    - **Devices** (ports)
    - **Controls** (mapping)
    - **Physics** (expert mode only)
- **Mode:** **Beginner** or **Expert**, chosen in the toolbar and saved in the browser.
- **Ports:** the Ports table (Devices tab) chooses which builder motor is in each Smart Port. Two devices on one port is an error.
- **▶ Start:** runs the program freely.
- **Run match:** runs `autonomous()` for 0:15, then `driver_control()` for 1:45, with the Override scoring at the end.
- **Stop:** interrupts any program.

## Supported

Written from the public reference pages, read on 2026-11-30:
[Drivetrain](https://api.vex.com/v5/home/python/Drivetrain.html),
[Inertial](https://api.vex.com/v5/home/python/Inertial.html),
[3-Wire devices](https://api.vex.com/v5/home/python/3-wire/index.html)
([Bumper](https://api.vex.com/v5/home/python/3-wire/bumper.html),
[Potentiometer](https://api.vex.com/v5/home/python/3-wire/potentiometer.html),
[Range Finder](https://api.vex.com/v5/home/python/3-wire/range-finder.html)),
[Controller](https://api.vex.com/v5/home/python/Controller.html),
[Screen](https://api.vex.com/v5/home/python/Screen.html),
[Events](https://api.vex.com/v5/home/python/Logic/Events.html) and
[Threads](https://api.vex.com/v5/home/python/Logic/Threads.html).

- `wait`
- `Brain`:
  - `screen` print, cursor, clear, rectangles, circles and lines
  - `screen` touch: `pressing`, `x_position`, `y_position`, `pressed` and `released` callbacks (click the Brain panel, or focus it and hold Space; arrow keys move the touch point)
  - `timer`
  - `battery` (fixed 12.8 V)
  - `three_wire_port.a`–`h`
  - `program_stop` (ends the program, callbacks included)
- `Motor` and `MotorGroup`:
  - spin, `spin_for`, `spin_to_position`, stop
  - velocity and position setters and getters
  - `reverse`
- `DriveTrain(lm, rm, wheelTravel, trackWidth, wheelBase, units, externalGearRatio)`:
  - `drive`, `drive_for` (distance from wheel travel and gear ratio), `turn`, `turn_for` (each side travels an arc of half the track width), `stop`
  - `set_drive_velocity`, `set_turn_velocity`, `set_stopping`, `set_timeout`, `get_timeout`
  - `is_done`, `is_moving`, `velocity`
  - The gear ratio is motor turns per wheel turn.
- `SmartDrive(lm, rm, inertial, ...)`: everything above, plus turns that use the Inertial Sensor:
  - `turn_for`, `turn_to_heading` (shortest way round), `turn_to_rotation`, with `wait=False` too
  - `heading`, `rotation`, `set_heading`, `set_rotation`, `set_turn_threshold` (default 1°), `set_turn_constant`, `set_turn_direction_reverse`, `calibrate_drivetrain`
- `Inertial(port)`: `heading` (0–359.99, clockwise), `rotation` (right turns increase it), `gyro_rate`, `orientation` (yaw; pitch and roll are 0 on the flat field), set and reset, `calibrate` (waits 2 s, then restarts at 0), `changed`, `installed`
- 3-wire sensors:
  - `Bumper`: `pressing`, `pressed`, `released`. Pressed when the robot's front touches a wall, Goal, Loader or loose Pin/Cup.
  - `Sonar` (Range Finder): `distance(MM or INCHES)` straight ahead from the robot's front, and `found_object`. **Out of range, `distance` returns `None`** (the reference does not say what the Brain returns; check `found_object()` first).
  - `Potentiometer` (0–250°) and `PotentiometerV2` (0–330°): `angle(DEGREES or PERCENT)`, `changed`. Reads the shaft of the motor chosen in the Ports table.
- `Controller`:
  - `axis1`–`axis4` `position()` and `changed` callbacks
  - every button's `pressing()`, `pressed` and `released` callbacks
  - screen print, cursor and clear
  - `rumble` (shown as a message)
- `Competition(driver_control, autonomous)` and its getters
- `Event`: register functions, `broadcast`, `broadcast_and_wait` (see below)
- Constants:
  - directions FORWARD, REVERSE, LEFT, RIGHT
  - units PERCENT, RPM, DEGREES, TURNS, MSEC, SECONDS, MM, INCHES, `DistanceUnits.CM`
  - stopping modes BRAKE, COAST and HOLD
  - `Ports.PORT1–21`, `GearSetting`, `AxisType`

Not simulated yet (they raise `NotImplementedError` naming the feature): AI Vision, Vision, Distance, Optical, Rotation, GPS, Gyro, Limit, Encoder, Pneumatics, partner controller, motor current/torque/temperature, drivetrain current/power/torque/efficiency/temperature, Inertial acceleration/collision/turn type.

## Callbacks, Event and Thread

Pyodide runs Python on one thread and cannot pause one function to run another
(that would need stack switching, which is not available in every browser; ADR 0005).
So EVO runs V5 callbacks **cooperatively**:

- The simulation records every button, axis, screen, bumper, potentiometer and Inertial change at each step (1/240 s), so no press is missed.
- Callbacks run **inside `wait()`** and inside blocking commands (`spin_for`, `drive_for`, turns), every 10 ms of simulated time, each to completion.
- `Event.broadcast()` runs its functions at the next `wait()`; `broadcast_and_wait()` runs them immediately, one after another.
- A click, tap or key press is held for at least 50 ms (`MIN_PRESS_MS`), so a press shorter than one simulation step still reaches the program.
- A program whose last line registers callbacks keeps running (so they can still fire) until Stop.
- **`Thread` is not available.** It raises an error explaining why. Use callbacks or an Event, or put both tasks in one loop with `wait()`.

**Difference from a real Brain:** a callback that never returns (for example `while True:` without leaving) blocks the main program here.

## Ports

- **Smart Ports:** each motor and the Inertial Sensor.
- **3-wire ports A–H:** Bumper Switch, Range Finder, or a Potentiometer on one of the robot's motors.
- Until the builder places sensors, the Bumper and Range Finder sit on the robot's front, facing forward.
- Two devices on one port, or a program using an empty port or the wrong device, is an error that names the port.

## Editor

- **Highlighting:** CodeMirror 6 with Python highlighting (ADR 0006).
- **Keyboard:** Tab indents. Press **Esc then Tab** to leave the editor with the keyboard.
- **Errors:** an error selects its line in the editor.

## Record → code

1. Press **▶ Start**, then **● Record** on the Record tab, and drive.
2. Press **■ Stop recording**, or stop the program.

While recording, the motor commands your driving produces are sampled 50 times a second (every 20 ms), together with the controller and the robot's pose. Two ways to turn a recording into `autonomous()`:

- **Exact replay:** sets each motor's command sample by sample, with identical runs merged into one `wait`. In the simulator it ends within 2 cm and 2° of the recorded run, for the same seed (tested).
- **Readable steps:** the measured motion becomes `drivetrain.drive_for(...)`, `drivetrain.turn_for(...)` and `wait(...)`, and mechanism moves become `spin_for(...)`.
  - Uses the `drivetrain` from the starter program.
  - An arc becomes whichever of driving or turning dominates.
  - Mechanism moves run one after another.

**Insert** replaces the program's `autonomous()` function.

**Real robots:** replayed commands drift on a real robot (battery level, wheel slip, field differences). Readable steps with a `SmartDrive` drift less. The page shows this warning next to the buttons.

## Export

- **Export .py** downloads the program, and **Copy program** copies it to the clipboard. Paste it into a VEXcode V5 Python project. VEX does not publish its project file format, so EVO does not write one.
- **MicroPython check:** VEX says the Brain runs MicroPython 1.13, based on Python 3.4 ([MicroPython libraries](https://api.vex.com/v5/home/python/Micropython_libraries.html)). Each export or copy:
  - flags as an **error** any import outside that list (plus `vex`), and names the MicroPython module to use instead, for example `utime` instead of `time`;
  - **warns** about syntax newer than Python 3.4: f-strings, `:=`, `match`, and variable annotations.
- **Not verified on a real robot.** Passing the check does not mean the program runs on a Brain.

## Controller

**Keyboard**, used when the editor isn't focused (press Esc to leave it):

| Control | Keys |
|---|---|
| Left stick (axis 3 / 4) | W, A, S, D |
| Right stick (axis 2 / 1) | I, J, K, L |
| L1, L2, R1, R2 | Q, Z, O, M |
| A, B, X, Y | 1–4 |
| Up, Down, Left, Right | arrow keys |

**Gamepad:** a pad with the browser's "standard" layout works without setup.

**Controls tab:** rebind any stick direction or button.
1. Press **Change**, then press the new key or button, or move the stick. **Esc** cancels.
2. Profiles save per device; **Reset to defaults** restores the table above.
3. **Input test** lists what the browser reports for each gamepad.

To check a real V5 Controller, see [`INPUT-DEVICES.md`](./INPUT-DEVICES.md).

## Monte Carlo test (Test tab)

How reliable is `autonomous()`?
- **What it runs:** `autonomous()` N times (up to 100), on the match field, as fast as the computer allows.
- **What varies:** run 1 has no changes. Every other run moves the start by up to ±10 mm and ±1°, changes each motor's strength by up to ±3 %, and uses new sensor noise. All of it is seeded, so the same seed repeats exactly.
- **A run succeeds when** either:
  - it ends within a distance and angle of run 1 (consistency), or
  - red scores at least N autonomous points.
  You can change the rule after the runs.
- **Result:** the success rate and a 95 % confidence interval (Wilson score), plus a table of runs.
- **Example (tested):** a straight `drive_for` passes every run, while adding a turn in place spreads the end positions more.

## Beginner and expert modes

- **Beginner:** the **Learn** tab has five lessons:
  1. drive forward;
  2. turn;
  3. a square with a `for` loop;
  4. drive with the controller;
  5. print on the Brain.
  - **Load this lesson's code** keeps your own program; **Restore my program** brings it back.
  - While a lesson is loaded, runs use clear floor (the Goals stay) and start in
    open floor at (1.5 m, 1.1 m) (`startPoses.lesson`). From the red start, a robot
    turning in place after a short drive swings into the red Alliance Goal and
    stalls, so lesson programs could not finish.
  - After each run the page checks the lesson's goal and says what happened.
  - Finished lessons get a ✓.
- **Expert:** the **Physics** tab lists every editable simulation value with its unit, default and provenance ("placeholder" means not published by VEX). The values cover:
  - world;
  - friction;
  - motor;
  - game objects;
  - manipulator;
  - motor control loops;
  - sensors.
  Changes apply from the next run. A **Physics changed** badge shows while any value differs from its default.

## Notes

- **Real robots:** programs are not verified on a real robot (CLAUDE.md rule 4).
- **MicroPython:** the real Brain runs MicroPython; see ADR 0005.
- **Approximations:** see `LIMITATIONS.md` "Coding".

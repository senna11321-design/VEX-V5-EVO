# Coding (V5 Python)

Open `#/code` in the simulator.

## Writing and running

- **The program:** written against the VEXcode V5 Python API. EVO implements a `vex` module from the [public reference](https://api.vex.com/v5/home/python/); no VEX code is used.
- **Ports:** the Ports table chooses which builder motor is in each Smart Port. Two devices on one port is an error.
- **Run:** runs the program freely.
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

## Controller

**Keyboard**, used when the editor isn't focused (press Esc to leave it):

| Control | Keys |
|---|---|
| Left stick (axis 3 / 4) | W, A, S, D |
| Right stick (axis 2 / 1) | I, J, K, L |
| L1, L2, R1, R2 | Q, Z, O, M |
| A, B, X, Y | 1–4 |
| Up, Down, Left, Right | arrow keys |

**Gamepad:** uses the standard layout.

## Notes

- **Real robots:** programs are not verified on a real robot (CLAUDE.md rule 4).
- **MicroPython:** the real Brain runs MicroPython; see ADR 0005.
- **Approximations:** see `LIMITATIONS.md` "Coding".

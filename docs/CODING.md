# Coding (V5 Python)

Open `#/code` in the simulator.

## Writing and running

- **The program:** written against the VEXcode V5 Python API. EVO implements a `vex` module from the [public reference](https://api.vex.com/v5/home/python/); no VEX code is used.
- **Ports:** the Ports table chooses which builder motor is in each Smart Port. Two devices on one port is an error.
- **Run:** runs the program freely.
- **Run match:** runs `autonomous()` for 0:15, then `driver_control()` for 1:45, with the Override scoring at the end.
- **Stop:** interrupts any program.

## Supported (part C1)

- `wait`
- `Brain`:
  - `screen` print, cursor, clear, rectangles, circles and lines
  - `timer`
  - `battery` (fixed 12.8 V)
  - `program_stop`
- `Motor` and `MotorGroup`:
  - spin, `spin_for`, `spin_to_position`, stop
  - velocity and position setters and getters
  - `reverse`
- `Controller`:
  - `axis1`–`axis4` `position()`
  - every button's `pressing()`
  - screen print, cursor and clear
  - `rumble` (shown as a message)
- `Competition(driver_control, autonomous)` and its getters
- Constants:
  - directions FORWARD and REVERSE
  - units PERCENT, RPM, DEGREES, TURNS, MSEC, SECONDS
  - stopping modes BRAKE, COAST and HOLD
  - `Ports.PORT1–21` and `GearSetting`

Everything else (sensors, DriveTrain/SmartDrive, AI Vision, Pneumatics, Thread, Event, button callbacks) raises `NotImplementedError` naming the feature. Part C2 adds most of them.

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

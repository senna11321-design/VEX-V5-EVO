# Input devices (Step 5)

How EVO reads controls, what has been checked, and how the owner can check a
real VEX V5 Controller. The support matrix is in
[`LIMITATIONS.md`](./LIMITATIONS.md#input-device-support-matrix).

## How input works

- **Keyboard** and **gamepads** both drive a virtual V5 Controller (four axes
  and twelve buttons).
- **Gamepads** are read with the browser's
  [Gamepad API](https://w3c.github.io/gamepad/). A pad that reports the
  "standard" mapping gets a default profile: left stick to axes 3 and 4,
  right stick to axes 1 and 2, face buttons to A B X Y, shoulders to L1 R1,
  triggers to L2 R2, and the d-pad to the arrows.
- **Controls tab:** any control can be rebound to a key, a button or one
  direction of an axis. Profiles are saved per device; the key is the id string
  the browser reports.
- **No combinations required:** no EVO action needs two inputs pressed at the
  same time. Tab is never captured, so keyboard users can always move on.
- **Not built:** WebSerial and WebHID are not used, because no test has shown
  that the V5 Controller needs them (see below).

## V5 Controller over USB: what is known

- **VEX's documented USB uses:** charging, and wireless download and debugging
  through the Brain ([V5 Controller Overview][overview]).
- **VEX's browser-based Virtual Skills does use it as a controller:**
  - you connect the powered-off controller by micro-USB and press a button;
  - the page then shows it as connected ([Connecting a V5 Controller to
    Virtual Driving Skills][vds]).
  - The article names no browser API, browser or OS.
- **Inference, not verified:** there is no device picker, and it connects on
  a button press. That is how the Gamepad API behaves, which suggests the
  controller appears to the browser as a gamepad. A real test is needed.

## Owner test: does the browser see a V5 Controller?

You need a V5 Controller, a micro-USB data cable, and a computer.

1. Open EVO, go to **Code**, and choose **Controls** in the Playground tabs.
2. Open **Input test (what the browser sees)**.
3. Make sure the controller is **off**: its screen is blank.
4. Connect it to the computer with the micro-USB cable.
5. If the screen lights up with the Home menu, turn it off with the Power button.
6. Press any button except Power.
7. Read the input test box.
   - **If a gamepad appears:**
     1. Press each button and move each stick, noting which number changes:
        "buttons pressed" for buttons, "axes" for sticks.
     2. Press **Copy input report**.
     3. Send the report, your notes, your OS, and your browser and its version.
   - **If nothing appears:** send your OS, browser and version, and say that nothing
     appeared.
8. Repeat on each OS and browser you can: Windows (Chrome or Edge), macOS
   (Chrome, Safari), Linux (Chrome or Firefox), ChromeOS.

Only results from this test will move a "V5 Controller" cell in the matrix
from "untested" to "verified" or "unsupported". If the controller appears
with a non-standard layout, a default profile for its id can be added to
`packages/core/data/input-controls.json`.

[overview]: https://kb.vex.com/hc/en-us/articles/360035589632-V5-Controller-Overview
[vds]: https://kb.vex.com/hc/en-us/articles/32140206930708

## VEXcode VR sync (investigation, 2026-12-01)

**No supported integration or API was found.**

- VEXcode VR saves and loads projects as `.vrblocks` files through its File
  menu ([Loading and Saving a VEXcode VR Project][vrsave]). VEX does not
  publish that file format.
- VEX's API reference has a VEXcode VR section
  ([api.vex.com/vr][vrapi]). Its site index says the APIs are not
  interchangeable across platforms.
- **What EVO does instead:**
  - its own VEXcode V5 Python–compatible API (`vex` module);
  - `.py` export with a MicroPython check, for pasting into VEXcode V5;
  - a coding page laid out like a classroom coding IDE.
- It does not read or write `.vrblocks` files.

[vrsave]: https://kb.vex.com/hc/en-us/articles/360041343752
[vrapi]: https://api.vex.com/vr/home/

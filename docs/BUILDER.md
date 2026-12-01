# Robot builder

Open the simulator (`npm run dev`) and choose **Robot builder**, or go to
`http://localhost:5173/#/builder`. On first open it loads a sample drive
base; **New** starts empty.

## Data sources

| Data | File | Source |
|---|---|---|
| Kit contents (129 lines) | `packages/core/data/kits/v5-classroom-super-kit-276-7120.json` | Official Kit Contents list for 276-7120, read 2026-11-29 |
| Competition Starter Kit (84 lines) | `packages/core/data/kits/vex-v5-competition-starter-kit-276-7130.json` | Official Kit Contents list for 276-7130, read 2026-12-01 |
| Competition Super Kit (93 lines) | `packages/core/data/kits/vex-v5-competition-super-kit-276-7140.json` | Official Kit Contents list for 276-7140, read 2026-12-01 |
| V5 Pneumatics Kit (add-on, 19 lines) | `packages/core/data/kits/v5-pneumatics-kit-276-8750.json` | Official Kit Contents list for 276-8750, read 2026-12-01 |
| Pneumatics specs | `packages/core/data/pneumatics.json` | 276-8750 product specifications: 100 psi, 10 mm bore, 54 N, cylinder lengths and masses |
| Part geometry and mass | `packages/core/data/parts/v5-parts.json` | VEX product pages (see each value's `source`) |
| Rule limits | `packages/core/data/rules/v5rc-override-v2.1.json` | V5RC *Override* Game Manual v2.1 (2026-10-08): Section 4 and SG2/SG3 |
| Tolerances | `packages/core/data/builder-defaults.json` | Project choices, documented in the file |

Every physical value carries a status:

- **published:** printed on the cited VEX page, for example:
  - 0.046 in steel
  - 0.182 in square holes on a 0.500 in pitch
  - Brain 285 g and 4.0 × 5.5 × 1.3 in
  - battery 350 g
  - wheel and gear masses
- **derived:** calculated from published values, with the method in the note.
  - Example: 1x2x1x25 C-channel mass is the published 1x2x1x35 mass scaled by length.
- **placeholder:** no source was found. It is used only so the geometry works.
  - The checker lists every part that uses one, and mass outputs show the unmeasured share.
  - Examples: 11 W motor mass and size, standoff width, nut height, wheel width, gear diameter.

## Arm presets

The **Mechanisms** tab lists three arm presets (`packages/core/data/arm-presets.json`,
schema `docs/schemas/arm-presets.schema.json`). One click adds the arm to the
current robot as one undoable edit:

- **Basic arm with flippers:** a claw arm at the front, and flippers at the
  rear and the front, all starting folded up.
- **Height-changing arm (lift):** a long single-arm lift that swings from
  standing up, forward and past horizontal.
- **Pneumatic arm (air tank):** a 50 mm cylinder pushing a paddle, with the
  Air Tank, Pressure Gauge and a solenoid (276-8750 add-on kit; R25 and R26
  are met).

Each mechanism goes to the first plate hole where it overlaps nothing, keeps
the 18 in starting size (R3) and stays within the kit. Anything that fits
nowhere is left out and named in the status message.

## Kits

The **Kit** menu in the header picks the kit the robot is built from:
276-7120 (Classroom Super Kit, the default), 276-7130 (Competition Starter
Kit) or 276-7140 (Competition Super Kit). It is saved in the robot file
(`kit`) and changing it is one undoable edit. The part list's "N of M left",
the bill of materials and the kit checks all count against the chosen kit.
The competition kits are aluminum: their C-channels, angles and plates use
the published 0.064 in sheet and the published weights from the VEX
structure page. Screws suggested by **Attach** use the kit's own nut:
Keps in 276-7120, Nylock in the competition kits. Quick Build still needs
276-7120 (see LIMITATIONS.md).

Pneumatic parts (cylinders, Air Tank, gauge, solenoid) come from the V5
Pneumatics Kit (276-8750), an add-on to every base kit: the kit check warns
that it must be bought separately and counts against its quantities. The
rule checks apply R25 (at most two Air Tanks) and R26 (the Pressure Gauge is
required).

The rule file stores only rule IDs, numbers, one-line paraphrases, and links.
Read the manual for the authoritative wording. No official Q&A rulings are
applied yet.

## Model

- **Parts** are unions of boxes in part coordinates, with holes on the 0.5 in
  grid (`w`, `a`, `b`, `p` hole ids) and threaded or shaft sockets.
- **Placement:**
  - Positions in metres; rotations in 90° steps (X, then Y, then Z).
  - The keyboard moves one grid step (1/8 in) or one pitch (0.5 in with Shift).
  - Moves are relative, so parts mated by holes stay aligned.
- **Screws** are objects that pass through specific holes from the head side,
  ending in a nut or a threaded socket.
- **Shafts** are placed parts linked to the holes and sockets on their axis.
- **Cut tool:** structure can be cut on 0.5 in increments, and mass scales with
  length. Electronics cannot be cut (R28).
- **Custom parts:**
  - Part Lab parts are added from the simulator's imported part.
  - 3D-printed parts fail R18 in competition mode.
  - `sheet-plastic` parts are checked against R24: at most 12 pieces, each at most 0.070 in thick and 4 × 8 in, in a listed plastic.

## Checks

**Physical:**
- hole alignment within 0.5 mm
- screw grip length, and nut or threaded end
- shaft alignment
- parts not connected to the Brain's structure
- overlapping parts
- kit quantities
- unmeasured data

**Rules** (Override v2.1):
- automated: R3, SG2, SG3, R4, R6, R10, R11 (power and subsystem tags), R12, R16, R18, R22, R24, R28
- manual inspection notes: R7, and the R11 drive-only clause

**Modes:** in practice mode, rule failures become warnings; physical and kit
errors stay errors.

## Joints and mechanisms

- **Joints** (robot v3): revolute or linear, listed in the robot file. The
  builder shows a slider per joint that moves the 3D preview without editing
  the robot. The checks sweep every joint across its range for SG2/SG3 (see
  `builder/joints.ts` and `LIMITATIONS.md`), and report screws that join
  parts moving with different joints.
- **Mechanisms** are generated from `packages/core/data/mechanisms/mechanisms.json`
  (schema `docs/schemas/mechanism.schema.json`) by `instantiateMechanism`:

  | Kind | Built from | Joint |
  |---|---|---|
  | Basic arm | 2 standoffs, a 1x25 bar cut to 5, a mechanism motor, a C-channel arm on the motor shaft, optional V5 Claw under the tip | revolute, motor driven |
  | Flipper | the same tower with a 3–10 hole paddle | revolute |
  | Lift (single arm) | the same tower with a 10–25 hole arm; full travel is swept for SG3 | revolute |
  | Elastic striker | a short arm plus #32 rubber bands (counted against the kit's 10) | revolute |
  | Intake | one or two intake rollers on the motor shaft | none (rollers spin) |
  | Bumper / brace | a 1x2x1 C-channel screwed flat on a plate | none |
  | Pneumatic actuator | **not available yet**: add-on kit, rules and parts still to be read | — |

  - Every generated part carries `mechanism: <id>`, and ids are `<id>.<part>`.
  - Mechanism motors are Subsystem 3.
  - `removeMechanism` takes every generated part, screw, shaft link and joint
    back out.
  - Arms are direct drive (see `LIMITATIONS.md`).

## Quick Build

`quickBuild(config)` (`builder/quickbuild.ts`) assembles a whole robot from a
`QuickBuildConfig` (schema `docs/schemas/quick-build.schema.json`). The same
config always gives the same file, and the config is kept in the robot under
`extensions["evo.quickbuild"]`.

1. **Chassis.** A 15×30 base plate (or cut to 22 holes for `compact`) with
   four direct-drive wheel motors in Subsystem 2. That is 44 W, within R11's
   55 W. The Brain and radio sit on a 5×15 deck on 2 in standoffs over the
   rear half, with the battery underneath. License plates are on angles at
   both ends. The robot faces +x.
2. **Mechanisms.** Arms and flippers start folded up (vertical) so the robot
   fits R3. Each mechanism tries mount holes in a fixed order, nearest its end
   of the robot first, with the 2 in tower and then the 3 in tower. It keeps
   the first spot with no overlap, no R3 problem and no kit shortfall. If
   nothing fits, the mechanism is left out and an adjustment says why.
3. **Checks.** The only automatic fix is shortening a lift that breaks SG3.
   Any other rule failure stays in the report.

Not supported yet, with the reason returned:
- 6- and 8-wheel drives (they need sprockets and chain)
- the pneumatic arm (add-on kit)

Presets (`data/quickbuild-presets.json`):
- Starter Claw & Flipper
- Tall Lift Scorer
- Fast Toggle Flipper
- Tank/Pusher Defender (4 traction wheels until chain is modelled)
- Pneumatic Striker (unsupported; points to its twin)
- Elastic Striker

Every buildable preset passes `checkAssembly`.

## Outputs

- **Bill of materials** (CSV): quantity used against the kit quantity; cut parts are listed separately.
- **Build order:** breadth-first from the base structure over screws and shafts.
- **Mass and centre of mass:** includes screws and nuts.
- **Tipping risk:** for each edge of the ground-contact convex hull, θ = atan(d/h) and a = g·d/h (static; see `LIMITATIONS.md`).
- **Dimensioned drawing** (SVG): top, front, and side views with overall sizes.
- **Assembly STL:** box meshes in millimetres.
- **STEP:** not available. ADR 0003 chose a mesh kernel with no B-rep.

## 3D view

- Parts are drawn from `visualPart` (`packages/core/src/builder/visual.ts`):
  flat outlines with holes, extruded, in each part's own frame. Screws and nuts
  come from `fastenerVisuals`.
- Materials, colours and drawn proportions live in
  `packages/core/data/builder-visuals.json`; no vendor CAD, logos or textures.
- Geometry is built once per part type (and cut length) and reused.
- The **Detailed parts** toolbar button (`aria-pressed`) switches to the
  simple boxes that the checks use.

## Accessibility

- Everything works without the 3D view: part list, placed-parts list,
  inspector buttons, and keys.
- **Keys** (with a placed part focused):
  - arrows: move X/Y
  - Page Up / Page Down: move Z
  - Shift with a move key: steps of 0.5 in
  - R / Shift+R / Alt+R: rotate about Z / X / Y
  - F: attach (lists aligned holes with a suggested screw)
  - Delete: delete
  - Ctrl/Cmd+Z: undo; Ctrl/Cmd+Shift+Z: redo
- Focus stays on the control you used after each edit.
- Check results form a list. Choosing one selects the affected part and links
  to the rule in the manual.
- Severity is shown by symbol and text (✕ Error, ! Warning, ℹ Note) and by
  border style, not by colour alone.
- Edits and their check results are announced in a live region.
- `apps/web/test/builder.test.ts` runs axe on every panel and covers the
  keyboard path. Colour contrast and screen readers need the Step 6 manual
  pass.

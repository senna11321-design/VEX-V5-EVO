# EVO Part Lab

## Run as a separate app

From the repository root, start the modeler and simulator in separate terminals:

```sh
npm run modeler
npm run dev
```

The modeler is served at `http://localhost:5174` and the simulator at
`http://localhost:5173`. Build the modeler on its own with
`npm run build --workspace @evo/modeler`. Set `VITE_SIMULATOR_URL` and
`VITE_MODELER_URL` when deploying the two web apps.

## Geometry kernel

Part Lab uses [manifold-3d](https://www.npmjs.com/package/manifold-3d)
(Apache-2.0) as its geometry kernel. The decision and its measurements are in
[`adr/0003-cad-kernel.md`](./adr/0003-cad-kernel.md).

- The WASM (≈ 0.21 MB gzip) loads lazily after the page shell.
- If it fails to load, the app warns and falls back to the Earcut polygon
  backend. That fallback supports a single extrude with through holes and
  through cuts.

`npm run modeler:benchmark` rebuilds the ADR's 200-hole gate plate and prints
timings; the target is ≤ 500 ms per rebuild. On the development machine (Apple
M4, Node 24.22) it measured 81–125 ms.

## Document model (schema v2)

A part is a list of **sketches** and an ordered list of **features**. All
lengths are metres in the file and millimetres in the UI.

- **Sketch** (XY plane): points, lines, counter-clockwise arcs, and circles.
  - Constraints: fixed, coincident, horizontal, vertical, distance,
    horizontal/vertical distance, radius, equal length.
  - Closed chains of lines/arcs and lone circles form profiles, filled
    even-odd.
  - Errors name the open point or the branching joint to fix.
- **Features**, all prismatic along +Z:
  - `extrude`: adds a sketch from z = 0.
  - `cut`: removes a sketch, either through the part or as a blind pocket
    measured down from the top face.
  - `hole`: a single hole.
  - `holePattern`: a grid of holes; the VEX 0.5 in (12.7 mm) helper builds one.
  - `fillet`: rounds line–line sketch corners. These become vertical edge
    fillets once extruded.
  - Any feature can be suppressed or reordered.

Version 1 documents (rectangle + extrusion + hole patterns) are migrated on
open, on autosave restore, and on simulator import (`loadPartDocument`).
Schemas: [`modeler.schema.json`](./schemas/modeler.schema.json) (v2) and
[`modeler.v1.schema.json`](./schemas/modeler.v1.schema.json).

### Sketch solver

Constraints are solved with damped Gauss–Newton (Levenberg–Marquardt), using
a central-difference Jacobian. Settings are in
`packages/core/data/modeler-defaults.json`.

After each edit the editor reports one of these states:

- fully constrained
- under-constrained, with the number of degrees of freedom left
- over-constrained (redundant constraints)
- inconsistent

Inconsistent edits are rejected. A point you move is held in place when the
constraints allow it, and the rest of the sketch follows.

## Calculated properties

- Volume, mass, centre of mass, and the full inertia tensor come from the
  closed kernel mesh. The method is the divergence theorem over signed
  tetrahedra (Tonon 2005).
- Circles are meshed as area-preserving polygons, so hole volumes are exact.
- `toPhysicsBodySpec` and `toPhysicsPartDescriptor` place the body origin at
  the mesh bounding-box centre and pass the centre-of-mass offset.
- `estimatePartDamageThresholds` gives the damage model:
  - yield stress = σ_y and break stress = σ_UTS, from the material
  - a bending limit M = σ_y · b t² / 6, over the weakest plate section

## Manufacturing (V5RC)

Each part has a `manufacturing` setting:

- **3D print:** V5RC R18 prohibits 3D printed Robot parts, so the robot
  builder fails them in competition mode and only warns in practice mode.
- **Cut plastic sheet:** for V5RC R24. The builder checks thickness
  (≤ 0.070 in), sheet size (4 × 8 in), material (an R24 plastic; nylon among
  the current presets), and the 12-piece limit.

## 3D-print checks

All thresholds can be edited in the Print check tab. The defaults are
illustrative.

- **Wall:** the thinnest extrude or pocket floor against a minimum.
- **Web:** the narrowest material between holes, and between holes or cuts and
  the outline.
- **Overhang:** downward faces steeper than the allowed angle, for the chosen
  print orientation (flat, on side, on end). Faces on the bed are ignored.
- **Screw clearance:** hole diameters against the #8-32 thread (0.164 in,
  [VEX Library](https://kb.vex.com/hc/en-us/articles/7107240154260-Overview-of-VEX-Screws)).
  The clearance-fit diameter is illustrative; its source is in
  `packages/core/data/fasteners.json`.

Material presets (PLA, PETG, nylon) are illustrative until measured.

## Files and storage

All file and storage access goes through `@evo/platform` ports. An ESLint rule
blocks browser storage and file APIs in `apps/*`.

- **Save part:** editable `.evopart.json` (`FilePort.save`).
- **Open part:** `FilePort.open`, then migration and validation.
- **Export STL:** binary, millimetres.
- **Export 3MF:** core-spec package, `unit="millimeter"`.
- **Autosave:** `StoragePort`, key `evo.part-lab.autosave.v2`. The v1 key is
  migrated.
- **Import in simulator:** one-use URL fragment. The simulator migrates the
  part, builds its mesh, and lists its dimensions and mass.

Exports are checked in tests with independent parsers: three.js `STLLoader`,
and JSZip with fast-xml-parser for 3MF. Volume and bounds must match the
kernel mesh.

## Accessibility

- Every control is keyboard-operable, and focus is always visible.
- Inspector tabs follow the WAI-ARIA tabs pattern (arrow keys).
- To move a sketch point by keyboard: select it from the sketch's geometry
  list, focus the model view, and use the arrow keys (1 mm; Shift = 0.5 in).
- Number inputs are labelled with their units.
- Validation errors go to an assertive alert region and confirmations to a
  polite status region.
- The top view never relies on colour alone: pockets are hatched with a
  dashed outline, and through cuts have a solid outline.
- Motion is reduced when `prefers-reduced-motion` is set.
- `apps/modeler/test/app.test.ts` runs axe-core on every panel and checks
  keyboard paths.
- Colour contrast cannot be computed in jsdom. It was checked by hand against
  the CSS values (muted text raised to #a9b2be on #171b22); a full manual
  screen-reader pass is part of Step 6.

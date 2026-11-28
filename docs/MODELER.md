# EVO Part Lab

## Run as a separate app

From the repository root, start the modeler and simulator in separate terminals:

```sh
npm run modeler
npm run dev
```

The modeler is served at `http://localhost:5174`; the simulator is served at
`http://localhost:5173`. The modeler app can be built independently with
`npm run build --workspace @evo/modeler`. Set `VITE_SIMULATOR_URL` and
`VITE_MODELER_URL` when deploying the two web apps.

## Current workflow

Part Lab currently edits a rectangular XY sketch, extrudes it through a
configurable thickness, and adds circular through-hole patterns. The VEX helper
uses 0.5 in (0.0127 m) pitch from the project specification; hole diameter,
pattern dimensions, pitch, and offset remain editable.

The inspector supports PLA, PETG, and nylon sample profiles. Density and strength
fields can be overridden per part. Starter values are explicitly illustrative.
Volume subtracts cylindrical hole volume, mass is `density × net volume`, and
center of mass and inertia diagonals use uniform-density composite volumes.

The print check accepts a configurable minimum thickness and reports hole-edge
clearance. It returns `not-analyzed` for overhangs until slicer-aware checks are
implemented. Edits have undo/redo, local browser autosave, editable JSON
open/save, binary STL export (millimetre coordinates), and 3MF export (millimetre
units).

Click **Import in simulator** to transfer a compact parametric part through a
one-use URL fragment. The simulator validates the document, stores it in local
browser storage, and shows its dimensions and mass. The simulator also imports
saved `.evopart.json` files. Robot assembly from the imported part is Step 3.

## Extension boundary

`PartDesign` is versioned JSON with namespaced `extensions` and extensible
feature fields. `PartGeometryBackend` returns kernel-neutral metre-based
triangle meshes. The initial `PolygonExtrusionBackend` builds the supported
plate/hole profile; `toPhysicsBodySpec` transfers calculated mass properties
into the Step 1 adapter. Rapier currently uses a filled bounding box for contact
geometry. The kernel adapter can be replaced after the B-rep CAD evaluation in
[`adr/0003-cad-kernel.md`](./adr/0003-cad-kernel.md).

See [`schemas/modeler.schema.json`](./schemas/modeler.schema.json),
[`FORMATS.md`](./FORMATS.md), and [`LIMITATIONS.md`](./LIMITATIONS.md) for the
document contract and current gaps.

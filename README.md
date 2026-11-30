# EVO Simulator

An unofficial, web-first simulator project for designing and testing
competition-style robots. The application is not affiliated with or endorsed
by VEX Robotics. No vendor logos, manuals, or CAD files are included.

## Status

Step 0 scaffold and Step 1 physics core are complete. Step 2 is in progress:
EVO Part Lab is an independently runnable browser app with parametric plate
editing, hole patterns, material overrides, local autosave, undo/redo, STL/3MF
exports, and one-click transfer into the simulator. General CAD operations and
kernel selection remain in progress.

## Try it

The latest `main` is published to GitHub Pages after every merge:

- Simulator and robot builder: https://senna11321-design.github.io/VEX-V5-EVO/
- Part Lab: https://senna11321-design.github.io/VEX-V5-EVO/modeler/

Everything runs in your browser; designs are saved only on your device.

## Requirements

- Node.js 24
- npm (bundled with Node.js)

## Development

```sh
npm ci
npm run check
npm run dev --workspace @evo/web
```

`npm run check` runs linting, TypeScript checks, tests, and production builds for
the simulator and standalone modeler.

Run the V5-oriented, headless physics example with:

```sh
npm run physics:demo
```

The example uses synthetic chassis, friction, and thermal data alongside sourced
V5 motor/battery facts; it is a runnable integration sample, not a calibrated
robot prediction. See [`docs/PHYSICS.md`](docs/PHYSICS.md).

Run the standalone part modeler in another terminal with `npm run modeler`.
See [`docs/MODELER.md`](docs/MODELER.md) for its workflow and import/export details.
The default simulator/modeler addresses are localhost ports 5173 and 5174. In
Part Lab, click **Import in simulator** to transfer the editable part in one
click. The simulator also has **Import part file** for `.evopart.json` files.

## Architecture

- `packages/core` is headless TypeScript; it must not import browser, Node, or
  desktop host APIs. Rapier WASM is initialized through the physics adapter.
- `apps/web` is the first application shell.
- `platform` contains host ports and web/desktop adapters.
- `docs/ARCHITECTURE.md` and `docs/adr/` describe boundaries and decisions.

The desktop wrapper, controller access, general-purpose CAD kernel, and robot
builder remain unimplemented or unverified. See [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md).

# EVO Simulator

An unofficial, web-first simulator project for designing and testing
competition-style robots.

> **Unofficial project.** EVO Simulator is not made by, affiliated with,
> sponsored by or endorsed by VEX Robotics or Innovation First, Inc. VEX, V5
> and related names are trademarks of their respective owners and are used
> only to describe compatibility. No vendor logos, manuals, or CAD files are
> included.

## Status

- **Steps 0–2** (scaffold, physics core, part modeler): complete.
- **Step 3** (robot builder): merged; completion work (missing kit parts,
  Brain wiring, real measurements) waits on the owner's part measurements.
- **Step 4** (game platform): V5RC *Override* scoring, match flow, rankings
  and a playable field (`#/play`) are merged. Opponents, referee-call
  detection and Skills scoring are next.
- **Step 5** (coding): the V5 Python code page (`#/code`) is in review.
- **Step 6** (release): licence list (`NOTICE`), offline/installable web app,
  and a Calibrate page (`#/calibrate`, see [`docs/CALIBRATION.md`](docs/CALIBRATION.md))
  for measured robot weight, motor and friction values are in review. The
  desktop app, installers and the performance benchmark are next.

See [`docs/ROADMAP.md`](docs/ROADMAP.md) for details and
[`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) for what is simplified.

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

The desktop wrapper, real V5 controller access and a general-purpose CAD
kernel remain unimplemented or unverified. See [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md).

## Licence

EVO Simulator is licensed under the Apache License 2.0 ([`LICENSE`](LICENSE)).
Third-party packages and their licences are listed in [`NOTICE`](NOTICE), which
is generated from `package-lock.json` with `npm run notice`; `npm test` fails if
a package has no licence or `NOTICE` is out of date.

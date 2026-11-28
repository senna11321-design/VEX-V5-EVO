# EVO Simulator

An unofficial, web-first simulator project for designing and testing
competition-style robots. The application is not affiliated with or endorsed
by VEX Robotics. No vendor logos, manuals, or CAD files are included.

## Status

Step 0 provides a TypeScript workspace, minimal web shell, headless core
boundary, platform ports, architecture decisions, and cross-platform CI
configuration. Physics, CAD, game rules, robot assembly, and controller
integration have not been implemented. The scaffold passes CI on Ubuntu,
Windows, and macOS in [run 46179006096](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46179006096).

## Requirements

- Node.js 24
- npm (bundled with Node.js)

## Development

```sh
npm ci
npm run check
npm run dev --workspace @evo/web
```

`npm run check` runs linting, TypeScript checks, tests, and the web build.

Run the V5-oriented, headless physics example with:

```sh
npm run physics:demo
```

The example uses synthetic chassis, friction, and thermal data alongside sourced
V5 motor/battery facts; it is a runnable integration sample, not a calibrated
robot prediction. See [`docs/PHYSICS.md`](docs/PHYSICS.md).

## Architecture

- `packages/core` is headless TypeScript; it must not import browser, Node, or
  desktop host APIs. Rapier WASM is initialized through the physics adapter.
- `apps/web` is the first application shell.
- `platform` contains host ports and web/desktop adapters.
- `docs/ARCHITECTURE.md` and `docs/adr/` describe boundaries and decisions.

The desktop wrapper, controller access, physics engine, and CAD kernel remain
unimplemented and unverified. See [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md).

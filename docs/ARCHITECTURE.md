# Architecture

## Scope

This document establishes the initial architecture for the VEX-V5-EVO application. Step 0 contains no simulation, CAD, game-rule, or robot-feature implementation.

## Stack

- Rust workspace for domain and application code.
- Tauri as the planned cross-platform desktop shell.
- A headless simulation core independent of UI and rendering.
- MuJoCo as the proposed physics-engine candidate behind an adapter.
- OpenCascade as the proposed CAD-kernel candidate behind an adapter.
- Versioned JSON documents for user-editable data.

## Module boundaries

```text
Desktop/UI
  -> typed application commands and events
  -> builder
  -> game platform
  -> scripting/input
  -> headless simulation core
       -> physics-engine adapter

Standalone part modeler
  -> CAD adapter
  -> CAD kernel
```

The standalone modeler uses a separate CAD adapter. It does not depend on engine internals.

## Dependency direction

```text
UI shell
  -> application layer
  -> domain interfaces

Domain/core
  -> physics adapter
  -> file-format adapters
  -> replay/input interfaces
```

The core must not import Tauri, windowing, rendering, or device-input libraries.

## Timing

The simulation uses a fixed 240 Hz timestep:

```text
1 / 240 seconds = 0.004166666666666667 seconds
```

Rendering is decoupled and targets 60 Hz. It interpolates snapshots produced by the fixed-step simulation.

## Determinism

Replay records the initial state and ordered input events. A replay must reproduce the same deterministic simulation state on the same build and platform. Cross-platform bit identity is not claimed until tested.

## Step 0 boundary

The repository has a buildable workspace and smoke test only. Physics, CAD, modeler, builder, and game features are intentionally deferred.

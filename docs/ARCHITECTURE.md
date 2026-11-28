# Architecture

## Scope and status

Step 0 establishes a web-first TypeScript scaffold and module boundaries only.
Physics, CAD operations, robot assembly, game logic, and controller integration
are not implemented here.

## Module diagram

```text
Web UI shell (now) / desktop shell (later)
  -> application orchestration
     -> builder
     -> standalone modeler
     -> game platform
     -> scripting
     -> input and controls
        -> headless core contracts and domain logic
        -> platform ports (types only)

CAD adapter -------------------- implements modeler CAD port
physics-engine adapter -------- implements core physics port
platform/web ------------------ implements platform ports
platform/desktop -------------- adapts a restricted desktop preload bridge
```

The arrows show dependency direction. Adapters implement interfaces owned by
the application/domain boundary; the core does not import feature modules,
rendering, DOM APIs, Node.js, Electron, Tauri, or device APIs. The web and
desktop shells compose implementations at startup.

## Packages

- `packages/core`: headless, deterministic domain and simulation code. It may
  depend on pure TypeScript libraries and data, but never on host APIs.
- `apps/web`: Vite web entry point and UI shell. A desktop wrapper will host
  this same web application rather than fork its UI or core.
- `platform`: host ports and their web and desktop adapters. Browser APIs and
  desktop IPC stay in this boundary.
- `builder`, `modeler`, `game`, `scripting`, and `input`: future feature modules;
  they are not implemented in the Step 0 scaffold.

## Headless core and host boundary

The core receives commands, configuration, and data through typed interfaces
and returns state/events. It has no access to the browser or desktop runtime.
Platform adapters implement storage and input ports; desktop host capabilities
must be exposed through an explicit, restricted preload bridge, never
unrestricted IPC.

The `platform/desktop` package currently defines an adapter contract only. The
desktop shell and preload are deferred; the adapter is not evidence that a
desktop build or any V5 controller is supported.

## Timing and replay policy

The intended physics timestep is fixed at 1/240 second and the intended render
target is 60 Hz with interpolation. Neither loop exists in Step 0. Physics is
to consume ordered inputs and explicit initial state for replay. Determinism,
including cross-platform identity, must be tested before it is promised.

## Data and migration boundary

Machine-readable JSON Schemas live in `docs/schemas/formats.schema.json`;
human-readable examples and conventions live in `docs/FORMATS.md`. Every
document uses a positive integer `schemaVersion`. The headless core provides a
sequential migration helper that rejects unknown future versions and missing
migration steps. Format-specific migrations are added and tested whenever a
format version changes.

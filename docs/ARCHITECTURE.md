# Architecture

## Scope and status

Step 0 established the web-first TypeScript scaffold, Step 1 the headless
physics engine, Step 2 the independent part modeler, Step 3 the robot
builder, and Step 4 the V5RC *Override* game platform with a playable field.
Step 5 (V5 Python coding) is in review; the desktop shell and real
controller integration remain future work.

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

geometry kernel adapter -------- implements PartGeometryBackend (manifold-3d; Earcut fallback)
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
- `apps/web`: Vite simulator UI shell. A desktop wrapper will host this same
  web application rather than fork its UI or core.
- `apps/modeler`: independently runnable browser modeler. It persists
  parametric documents locally, exports standard meshes, and transfers part
  documents to `apps/web`; it depends on core contracts, not simulator UI code.
  It has a separate Vite entry point and can be deployed independently.
- `platform`: host ports (`StoragePort`, `InputPort`, `FilePort`) and their
  web and desktop adapters. Browser APIs and desktop IPC stay in this
  boundary. `FilePort` opens and saves only through user-mediated pickers and
  downloads.
- `packages/core/src/builder`: headless robot assembly with:
  - the part library and kit data
  - placement on hole grids
  - fasteners and shafts
  - physical and V5RC rule checks
  - BOM, build order, mass, tipping, and drawing outputs

  The UI lives in `apps/web/src/builder` (simulator `#/builder` route), with
  a lazily loaded three.js view ([ADR 0004](./adr/0004-3d-renderer.md)).
- `packages/core/src/game`: headless *Override* game engine (`docs/GAME.md`):
  game data with sources, SC2–SC8 scoring with a reason per point, match
  flow, T13 ranking, field zones, and `OverrideFieldSim` (Rapier field with
  Pins, Cups, Goals and robots built from builder assemblies). The UI is
  `apps/web/src/play` (`#/play`), sharing part drawing with the builder via
  `apps/web/src/three/part-meshes.ts`.
- Scripting (V5 Python on Pyodide in a Web Worker) is in review
  (ADR 0005); input uses the platform `InputPort` for gamepads.

## Headless core and host boundary

The core receives commands, configuration, and data through typed interfaces
and returns state/events. It has no access to the browser or desktop runtime.
Platform adapters implement storage, file, and input ports, and an ESLint rule
(`eslint.config.js`) rejects direct `localStorage`, `sessionStorage`,
`indexedDB`, file-picker, and object-URL use in `apps/*`; desktop host capabilities
must be exposed through an explicit, restricted preload bridge, never
unrestricted IPC.

The `platform/desktop` package currently defines an adapter contract only. The
desktop shell and preload are deferred; the adapter is not evidence that a
desktop build or any V5 controller is supported.

## Timing and replay policy

The physics timestep is fixed at 1/240 second. The render target is 60 Hz with
interpolation. Physics consumes ordered inputs and explicit initial state for
replay. Determinism, including cross-platform identity, must be tested before
it is promised.

## Data and migration boundary

Machine-readable JSON Schemas live in `docs/schemas/formats.schema.json`;
human-readable examples and conventions live in `docs/FORMATS.md`. Every
document uses a positive integer `schemaVersion`. The headless core provides a
sequential migration helper that rejects unknown future versions and missing
migration steps. Format-specific migrations are added and tested whenever a
format version changes.

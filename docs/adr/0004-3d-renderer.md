# ADR 0004: 3D renderer for the robot builder

- Status: Accepted (Step 3, 2026-11-29)
- Decision: Use [three.js](https://www.npmjs.com/package/three) 0.187.0
  (MIT; version and licence read from the npm registry with `npm view three version license`
  on 2026-11-29) with its `OrbitControls` add-on, loaded lazily on the
  Builder page only.

## Context

The builder needs an interactive 3D view of placed parts in every target
browser (Chrome, Edge, Firefox, Safari). Rendering is presentation only:
all geometry, checks, and outputs are computed headlessly in `@evo/core`.

## Options

| Option | Notes |
|---|---|
| three.js | MIT, WebGL renderer, widely used, typed (`@types/three` 0.187.0); already a dev dependency for STL parsing in tests. |
| Babylon.js | Apache-2.0, full engine; larger than needed for box rendering. |
| Hand-written WebGL | No dependency, but more code to maintain for picking, cameras, and edges. |

## Consequences

- The viewport is optional: if WebGL is unavailable the builder still works
  through its part list, inspector, and checker. Tests run without WebGL.
- Rendering is on demand (no animation loop), which also respects
  `prefers-reduced-motion`.
- Selection is shown by outline thickness and a text label in the inspector,
  not by colour alone.

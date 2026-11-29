# Roadmap

- [x] Step 0 — Architecture and scaffold (complete; Ubuntu, Windows, and macOS CI passed in [run 46179006096](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46179006096))
- [x] Step 1 — Physics core (complete; Ubuntu, Windows, and macOS CI passed in [run 46182724811](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46182724811))
- [ ] Step 2 — Part modeler (implementation complete; Ubuntu, Windows, and macOS CI passed in [run 46271329323](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46271329323); awaiting owner review)
- [ ] Step 3 — Robot assembly and buildability
- [ ] Step 4 — Data-driven game platform
- [ ] Step 5 — Coding API and controls
- [ ] Step 6 — Calibration, packaging, and distribution

## Step 0 completion record

### Summary

Established the web-first TypeScript workspace, headless core boundary, web
shell, platform ports, versioned format schemas and migration helper, three
architecture ADRs, and Windows/macOS/Linux CI.

### How to run

```sh
npm ci
npm run check
npm run dev --workspace @evo/web
```

### What is tested

- ESLint and TypeScript checks pass.
- All 13 unit tests pass.
- The web production build succeeds.
- The same CI checks passed on Ubuntu, Windows, and macOS in [run 46179006096](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46179006096).
- `npm audit --audit-level=moderate` reports no vulnerabilities.

### Known limitations

See [`LIMITATIONS.md`](./LIMITATIONS.md). The physics engine, CAD kernel,
desktop shell, and all product features remain unimplemented and unverified.

### Next three tasks

1. Review and approve the Step 0 architecture and ADRs.
2. After approval, propose the Step 1 physics-engine design and assumptions; wait for approval before coding.
3. After that approval, run the physics-engine evaluation spike and hand-calculated scenario tests.

## Step 1 completion record

### Summary

Added the headless Rapier WASM physics adapter, fixed-step clock, V5 Smart Motor
and regulated battery models, external gear/chain/belt math, wheel friction and
Mecanum kinematics, connection/part damage, seeded sensor helpers, and replay
recording. Added sourced V5 Classroom Super Kit catalog data and a runnable
synthetic example that exercises a four-motor chassis and game-piece collision.

### How to run

```sh
npm ci
npm run physics:demo
```

The scenario prints travel, battery, motor-temperature, and contact-event data
as JSON. It is an executable engine example, not a calibrated VEX prediction.

### What is tested

- `npm run check` passes locally: lint, workspace and demo typechecks, all 40
  tests, and the web production build.
- The physics suite checks hand-calculated motor, battery, gear, wheel, impulse,
  and momentum cases, replay recording, stable stacked blocks, off-center
  toppling, fastener removal, and identical local Rapier snapshots.
- `npm run physics:demo` runs headlessly with the V5 profile and reports the
  configured synthetic status.
- `npm audit --audit-level=moderate` reports no vulnerabilities.
- The same check passed on Ubuntu, Windows, and macOS in [CI run 46182724811](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46182724811).

### Known limitations

See [`LIMITATIONS.md`](./LIMITATIONS.md). The runnable fixture uses synthetic
chassis, game-piece, friction, motor-curve, and thermal values. Joint damage
loads must currently be supplied because Rapier's JavaScript API does not expose
joint reaction impulses. Cross-platform deterministic replay requires CI and
ongoing regression checks.

### Next three tasks

1. Run the Step 1 CI suite on Ubuntu, Windows, and macOS and resolve any platform
   failures.
2. Collect measured VEX chassis, wheel-ground, game-piece, and motor thermal
   data to replace synthetic fixture parameters.
3. Step 2 modeler consumes the kernel-neutral mass/center-of-mass boundary added to the physics core.

## Step 2 completion record

### Summary

- **Kernel decision (ADR 0003).** The OpenCascade candidate passed licence,
  size, and feature checks. It failed the approved 500 ms rebuild target at
  2.45–3.04 s for a 200-hole plate. Part Lab therefore uses the documented
  fallback: manifold-3d (Apache-2.0), lazy-loaded, with the Earcut backend as
  a no-WASM fallback.
- **Part format v2.** Parts are kernel-neutral: constrained sketches (lines,
  arcs, circles), then extrude, through or blind cut, hole, hole pattern
  (VEX 0.5 in helper), and sketch-corner fillet features. A tested v1 → v2
  migration is included.
- **Sketch solver.** It reports degrees of freedom and redundant or
  conflicting constraints. A moved point is held where you put it.
- **Calculated properties.** Mass, centre of mass, and inertia come from the
  mesh. Hole volumes are exact (area-preserving circles).
- **Damage limits.** Material strength now feeds damage-model thresholds.
- **Print checks.** Wall/floor thickness, minimum web, overhang by print
  orientation, and #8-32 screw clearance. The thread diameter is sourced; the
  clearance diameter is illustrative.
- **Files and storage.** `FilePort` added. Both apps now store and load files
  only through platform ports, and an ESLint rule enforces this.
- **Part Lab rebuilt.** It now uses the feature graph, with:
  - a sketch editor and feature inspector
  - keyboard point nudging and tab navigation
  - live-region announcements
  - undo/redo and autosave
- **Simulator.** It migrates imported parts and shows mesh-derived dimensions
  and mass.

### How to run

```sh
npm ci
npm run check
npm run modeler            # http://localhost:5174
npm run dev                # simulator, http://localhost:5173
npm run modeler:benchmark  # kernel gate timing
```

### What is tested

`npm run check` passes locally: lint, typecheck, 83 tests, and both builds.

- **Hand-calculated geometry:** plate volume, mass, and box inertia; hole
  volume and centre-of-mass shift; L-shape centroid; blind-pocket centroid;
  fillet area loss; circle-cut equals hole.
- **Damage limits:** bending limits.
- **Solver:** states, drag semantics, and determinism.
- **Formats:** v1 → v2 migration, both JSON schemas, and save → load
  identity.
- **Exports:** STL and 3MF re-parsed with three.js and with JSZip +
  fast-xml-parser, with volume and bounds compared.
- **Print checks:** each check.
- **Editor:** axe-core runs on every panel, plus keyboard tab, nudge, and
  undo/redo paths, an invalid-edit rejection, autosave/file ports, and a v1
  autosave restore.
- **Browser check:** a filleted, pocketed, holed part was built in Part Lab
  and imported into the simulator. Mass agreed with the hand calculation
  (40.39 g).
- **CI:** the same check passed on Ubuntu, Windows, and macOS in
  [CI run 46271329323](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46271329323).

### Known limitations

See [`LIMITATIONS.md`](./LIMITATIONS.md):

- prismatic features only
- no STEP export
- bounding-box collider
- illustrative print and material values
- estimated bending limit
- form-driven sketch editing (no freehand drawing yet)
- manual contrast and screen-reader pass deferred to Step 6

### Next three tasks

1. Owner review and merge of the Step 2 pull request.
2. Step 3 Phase A: ask the owner to paste the current V5RC Robot rules, then
   propose the assembly, part-library, and buildability-checker design.
3. Replace the bounding-box collider with kernel-mesh convex decomposition (or
   a compound of boxes) so holes and cuts affect contact.

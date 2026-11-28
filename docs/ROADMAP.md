# Roadmap

- [x] Step 0 — Architecture and scaffold (complete; Ubuntu, Windows, and macOS CI passed in [run 46179006096](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46179006096))
- [x] Step 1 — Physics core (complete; Ubuntu, Windows, and macOS CI passed in [run 46182724811](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46182724811))
- [ ] Step 2 — Part modeler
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
3. Start Step 2's part modeler after reviewing these Step 1 engine contracts.

# Roadmap

- [x] Step 0 — Architecture and scaffold (complete; Ubuntu, Windows, and macOS CI passed in [run 46179006096](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46179006096))
- [ ] Step 1 — Physics core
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

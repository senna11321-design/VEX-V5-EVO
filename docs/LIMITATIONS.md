# Limitations

- Step 0 has no physics engine, CAD kernel, modeler, builder, game rules,
  scripting runtime, or release installer.
- Rapier WASM and OpenCascade.js are evaluation candidates, not integrated or
  verified dependencies.
- The desktop platform adapter defines a restricted preload bridge contract;
  no Electron shell or preload implementation exists.
- No VEX V5 controller, VEXcode VR synchronization, WebSerial, or WebHID
  support is claimed or verified.
- JSON Schemas are published, but runtime schema validation is not wired into
  the application. The generic version migration helper is tested; no
  format-specific migration is needed before a format advances beyond v1.
- Cross-platform numerical determinism and replay identity are requirements,
  not verified guarantees.
- Lint, typecheck, tests, and web build pass locally on Node.js 24.22.3 and on
  Ubuntu, Windows, and macOS in [CI run 46179006096](https://github.com/senna11321-design/VEX-V5-EVO/actions/runs/46179006096).
- The CI runner reports that `actions/checkout@v4` and `actions/setup-node@v4`
  are running on Node.js 24 despite targeting Node.js 20. The jobs pass; the
  actions can be updated separately if GitHub deprecates their current majors.
- No VEX measurements, manual text, CAD, or logo is included. Example values
  are shape examples only and are not calibrated physical presets.

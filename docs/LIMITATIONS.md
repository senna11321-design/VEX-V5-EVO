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
- Local lint, typecheck, test, web-build, and dependency-audit checks pass on
  Node.js 24.22.3. The hosted Windows/macOS/Linux workflow is configured and
  must pass on the pushed Step 0 branch before this step is marked complete.
- No VEX measurements, manual text, CAD, or logo is included. Example values
  are shape examples only and are not calibrated physical presets.

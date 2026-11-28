# ADR 0001: Web-first technology stack

- Status: Accepted for the Step 0 scaffold.
- Decision: TypeScript for the headless core and web application, Vite for the
  web shell, npm workspaces for the repository, and Electron as the planned
  desktop wrapper.
- Desktop wrapper status: Electron is selected architecturally, but no Electron
  shell or host bridge is implemented in Step 0.

## Options considered

| Option | Benefits | Trade-offs |
|---|---|---|
| TypeScript + Vite + Electron | One TypeScript core and web UI; Electron bundles Chromium, making browser API behavior more consistent across desktop OSes; mature packaging ecosystem | Larger memory and installer footprint; Chromium/Node attack surface; hardware access and permissions still require per-OS verification |
| TypeScript + Vite + Tauri | Small native shell; web UI can be reused | Uses platform webviews with browser-feature differences; serial/HID paths may require Rust plugins/native code; adds a second implementation language |
| TypeScript UI + Rust/WASM core + Tauri | Strong native systems ecosystem and a possible WASM core | Duplicated language/build boundary, WASM bindings, native integration, and extra complexity for a project whose core is required to remain TypeScript |

## Rationale

The explicit web-first TypeScript requirement favors a TypeScript core that is
shared directly by browser and desktop builds. Electron is preferred over
Tauri because its Chromium renderer is a better fit for exercising the same
web APIs on desktop. This does not establish that WebSerial, WebHID, or a V5
controller works: permission behavior, device exposure, and supported APIs
must be verified separately on each target OS.

Use secure Electron defaults when the wrapper is added: context isolation,
disabled renderer Node integration, a narrow preload API, and explicit
permission handling. Keep those host details in `/platform`.

## Consequences

- `packages/core` must remain free of DOM, Node, Electron, and Tauri imports.
- The web application is the first runnable shell; desktop packaging comes
  later without a core rewrite.
- The initial scaffold uses npm workspaces, strict TypeScript, Vite, Vitest,
  and ESLint.
- Installer size, update strategy, controller access, and cross-platform
  desktop packaging remain unverified until the desktop step.

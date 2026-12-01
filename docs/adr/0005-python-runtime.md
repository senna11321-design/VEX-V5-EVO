# ADR 0005: Python runtime for V5 programs

- **Status:** accepted (owner chose option A, 2026-11-30).
- **Date:** 2026-11-30

## Context

V5 programs (VEXcode V5 Python API) read the controller in loops, call `wait()`, and often never return. The simulator must:
- deliver live controller input while Python runs
- pace `wait()` to real time
- let Stop interrupt an endless loop
- end `autonomous()` exactly at 0:15

JS Promise Integration (JSPI) would let Python suspend on a promise. It ships in Chrome and Edge 137+, but Firefox and Safari support could not be confirmed in release channels, so it is not relied on ([v8.dev](https://v8.dev/blog/jspi), [web-features](https://web-platform-dx.github.io/web-features-explorer/features/wasm-jspi)).

## Decision

- **Pyodide 314.0.8** (CPython 3.14, MPL-2.0; `npm view pyodide`), pinned and self-hosted under `pyodide/` by `apps/web/vite.config.ts`.
- **Program worker:** Python runs in a Web Worker together with the field simulation and match clock (`apps/web/src/code/worker.ts`).
- **Shared memory:**
  - The page writes controller state into a SharedArrayBuffer; the worker reads it synchronously.
  - `wait()` advances simulated time and paces with `Atomics.wait`.
  - Stop and period ends use Pyodide's interrupt buffer (KeyboardInterrupt).
- **Cross-origin isolation:** SharedArrayBuffer needs it.
  - Dev and preview send COOP/COEP headers.
  - On GitHub Pages, the app's service worker (`apps/web/src/offline/sw.js`, built to `sw.js`; our own, the same idea as the MIT `coi-serviceworker`) adds them. It is the same worker that makes the app work offline (Step 6), because a scope can only have one. Every page registers it in production builds; the `#/code` page waits for it and reloads once on the first visit so the headers take effect.
- **Rejected:** Skulpt (MIT) runs a Python subset and its npm release is from 2022.

## Consequences

- **First load:** about 10 MB on first use, cached afterwards.
- **Fallback:** if a browser refuses the service worker, the page says Python is unavailable. Driving without code (`#/play`) is unaffected.
- **Interpreter difference:** the real V5 Brain runs **MicroPython** ([VEX reference](https://api.vex.com/v5/home/python/Micropython_libraries.html)), so programs can use CPython features that the robot lacks. An export check flags them (part C3).

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";

/**
 * Self-hosts the Pyodide runtime (ADR 0005) under `pyodide/` so programs run
 * without a CDN, and sends the cross-origin isolation headers the Python
 * worker needs (SharedArrayBuffer) in dev and preview. On static hosting the
 * `coi-sw.js` service worker adds the same headers.
 */
const require = createRequire(import.meta.url);
const pyodideDir = dirname(require.resolve("pyodide/package.json"));
const PYODIDE_FILES = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const isolation = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

function pyodideAssets(): Plugin {
  return {
    name: "evo-pyodide-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split("?")[0]?.split("/pyodide/")[1];
        if (name === undefined || !PYODIDE_FILES.includes(name)) return next();
        const type = name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".mjs") ? "text/javascript" : name.endsWith(".json") ? "application/json" : "application/zip";
        res.setHeader("Content-Type", type);
        res.end(readFileSync(join(pyodideDir, name)));
      });
    },
    generateBundle() {
      for (const name of PYODIDE_FILES) this.emitFile({ type: "asset", fileName: `pyodide/${name}`, source: readFileSync(join(pyodideDir, name)) });
    },
  };
}

export default defineConfig({
  plugins: [pyodideAssets()],
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: "es" },
});

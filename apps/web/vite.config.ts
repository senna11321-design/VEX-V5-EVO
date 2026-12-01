import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { renderServiceWorker, SERVICE_WORKER_FILE, type BuiltFile } from "./src/offline/precache.js";

/**
 * Self-hosts the Pyodide runtime (ADR 0005) under `pyodide/` so programs run
 * without a CDN, and sends the cross-origin isolation headers the Python
 * worker needs (SharedArrayBuffer) in dev and preview. On static hosting the
 * `sw.js` service worker adds the same headers and makes the app work offline.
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

/**
 * Builds `sw.js` from `src/offline/sw.js`, listing the app shell to cache and a
 * version derived from every output file (see `src/offline/precache.ts`).
 * Runs last so the HTML page and the Pyodide files are already in the bundle.
 */
function offlineServiceWorker(): Plugin {
  let publicDir = "";
  return {
    name: "evo-offline-service-worker",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle(_options, bundle) {
      const files: BuiltFile[] = Object.values(bundle).map((output) => ({
        fileName: output.fileName,
        content: output.type === "chunk" ? output.code : output.source,
      }));
      if (publicDir !== "") {
        for (const name of readdirSync(publicDir)) files.push({ fileName: name, content: readFileSync(join(publicDir, name)) });
      }
      const template = readFileSync(new URL("./src/offline/sw.js", import.meta.url), "utf8");
      this.emitFile({ type: "asset", fileName: SERVICE_WORKER_FILE, source: renderServiceWorker(template, files) });
    },
  };
}

export default defineConfig({
  plugins: [pyodideAssets(), offlineServiceWorker()],
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: "es" },
});

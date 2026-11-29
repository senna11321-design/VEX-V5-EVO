import { loadManifoldBackend, PolygonExtrusionBackend, type PartGeometryBackend } from "@evo/core";
import { createWebPlatform } from "@evo/platform";
import manifoldWasmUrl from "manifold-3d/manifold.wasm?url";
import { mountPartLab } from "./app.js";
import "./style.css";

const root = document.querySelector<HTMLElement>("#app");
if (root === null) throw new Error("Part modeler root is missing");

function simulatorUrl(): string {
  const configured = new URLSearchParams(window.location.search).get("simulatorUrl");
  const environmentUrl = import.meta.env.VITE_SIMULATOR_URL as string | undefined;
  if (configured !== null) return configured;
  if (environmentUrl !== undefined) return environmentUrl;
  const fallback = new URL(window.location.origin);
  if (fallback.hostname === "localhost" || fallback.hostname === "127.0.0.1") fallback.port = "5173";
  fallback.pathname = "/";
  return fallback.toString();
}

root.innerHTML = `<p class="loading" role="status">Loading geometry kernel…</p>`;
let backend: PartGeometryBackend;
let kernelWarning: string | undefined;
try {
  // The kernel WASM is fetched lazily here, not with the page bundle.
  backend = await loadManifoldBackend({ locateFile: () => manifoldWasmUrl });
} catch (error) {
  backend = new PolygonExtrusionBackend();
  kernelWarning = `The manifold geometry kernel did not load (${error instanceof Error ? error.message : "unknown error"}). Plates with through-holes still work; cuts, pockets, and extra extrudes need a reload.`;
}
await mountPartLab({ root, platform: createWebPlatform(), backend, kernelWarning, simulatorUrl: simulatorUrl() });

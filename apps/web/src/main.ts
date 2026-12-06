import {
  decodePartHandoffToken,
  illustrativeMaterials,
  loadManifoldBackend,
  loadPartDocument,
  meshBounds,
  meshMassProperties,
  PolygonExtrusionBackend,
  resolveMaterial,
  type PartDesign,
  type PartGeometryBackend,
} from "@evo/core";
import { createWebPlatform, fileText } from "@evo/platform";
import manifoldWasmUrl from "manifold-3d/manifold.wasm?url";
import { SERVICE_WORKER_FILE } from "./offline/precache.js";
import { registerServiceWorker } from "./offline/register.js";
import "./style.css";

const app = document.querySelector<HTMLElement>("#app");
if (app === null) throw new Error("The application root element is missing");

const platform = createWebPlatform();

async function geometryBackend(): Promise<PartGeometryBackend> {
  try {
    return await loadManifoldBackend({ locateFile: () => manifoldWasmUrl });
  } catch {
    return new PolygonExtrusionBackend();
  }
}

// Switching between the home page, builder and field reloads so each view starts clean.
const viewOf = (hash: string) => (hash.startsWith("#/builder") ? "builder" : hash.startsWith("#/play") ? "play" : hash.startsWith("#/code") ? "code" : hash.startsWith("#/runs") ? "runs" : hash.startsWith("#/calibrate") ? "calibrate" : hash.startsWith("#/tournament") ? "tournament" : "home");
const currentView = viewOf(window.location.hash);
window.addEventListener("hashchange", () => {
  if (viewOf(window.location.hash) !== currentView) window.location.reload();
});
const isBuilder = currentView === "builder";
// One service worker makes the app work offline and, on static hosting, adds the cross-origin
// isolation headers Python needs (SharedArrayBuffer, ADR 0005). Isolation takes effect after one
// reload, so only the code page waits for it; other pages register in the background.
const serviceWorker = registerServiceWorker({
  container: "serviceWorker" in navigator ? navigator.serviceWorker : undefined,
  scriptURL: `${import.meta.env.BASE_URL}${SERVICE_WORKER_FILE}`,
  enabled: import.meta.env.PROD,
  needsIsolation: currentView === "code" && !window.crossOriginIsolated,
  reload: () => window.location.reload(),
});
if (currentView === "code") {
  document.title = "Code · EVO Simulator";
  await serviceWorker;
  const [{ mountCode }, { createFieldView }] = await Promise.all([import("./code/app.js"), import("./play/field-view.js")]);
  await mountCode({
    root: app,
    platform,
    createView: createFieldView,
    createWorker: () => new Worker(new URL("./code/worker.ts", import.meta.url), { type: "module" }),
    pyodideURL: new URL(`${import.meta.env.BASE_URL}pyodide/`, window.location.href).href,
  });
} else if (currentView === "play") {
  document.title = "Override field · EVO Simulator";
  const [{ mountPlay }, { createFieldView }] = await Promise.all([import("./play/app.js"), import("./play/field-view.js")]);
  await mountPlay({ root: app, platform, createView: createFieldView });
} else if (currentView === "runs") {
  document.title = "Runs · EVO Simulator";
  const { mountRuns } = await import("./runs/app.js");
  await mountRuns({ root: app, platform });
} else if (currentView === "calibrate") {
  document.title = "Calibrate · EVO Simulator";
  const { mountCalibration } = await import("./calibration/app.js");
  await mountCalibration({ root: app, platform });
} else if (currentView === "tournament") {
  document.title = "Tournament · EVO Simulator";
  const { mountTournament } = await import("./tournament/app.js");
  mountTournament({ root: app });
} else if (isBuilder) {
  document.title = "Robot builder · EVO Simulator";
  const [{ mountBuilder }, { createThreeViewport }] = await Promise.all([import("./builder/app.js"), import("./builder/viewport.js")]);
  await mountBuilder({ root: app, platform, viewportFactory: createThreeViewport, backend: await geometryBackend() });
} else {
  await home();
}

async function home(): Promise<void> {
  if (app === null) return;
  const importStorageKey = "evo.simulator.imported-part.v1";
  let importError: string | null = null;

  const token = new URLSearchParams(window.location.hash.slice(1)).get("evoPart");
  if (token !== null) {
    try {
      const part = decodePartHandoffToken(token);
      await platform.storage.write(importStorageKey, JSON.stringify(part));
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    } catch (error) {
      importError = error instanceof Error ? error.message : "This part file could not be imported.";
    }
  }

  let importedPart: PartDesign | null = null;
  try {
    const saved = await platform.storage.read(importStorageKey);
    if (saved !== null) {
      importedPart = loadPartDocument(JSON.parse(saved));
    }
  } catch {
    await platform.storage.remove(importStorageKey);
    importedPart = null;
  }

  // Geometry is only needed when a part has been imported; load the kernel lazily.
  let backend: PartGeometryBackend | null = null;
  if (importedPart !== null) {
    try {
      backend = await loadManifoldBackend({ locateFile: () => manifoldWasmUrl });
    } catch {
      backend = new PolygonExtrusionBackend();
    }
  }

  const configuredModelerUrl = import.meta.env.VITE_MODELER_URL as string | undefined;
  const modelerUrl = configuredModelerUrl ?? (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    ? `${window.location.protocol}//${window.location.hostname}:5174/`
    : `${window.location.origin}/modeler/`);
  const partCard = importedPart === null ? `
    <section class="empty-card">
      <div class="empty-icon">⬡</div>
      <h2>No custom part imported yet</h2>
      <p>Design a part in EVO Part Lab and send it here with one click. Your part stays on this device.</p>
      <a class="button primary" href="${modelerUrl}" target="_blank" rel="noreferrer">Open EVO Part Lab ↗</a>
    </section>` : importedPartCard(importedPart);

  app.innerHTML = `
    <header class="app-header"><a class="brand" href="${import.meta.env.BASE_URL}"><span class="brand-mark">E</span>EVO SIMULATOR</a><nav><a href="#/builder">Builder</a><a href="#/play">Play Override</a><a href="#/code">Code</a><a href="#/runs">Runs</a><a href="#/calibrate">Calibrate</a><a href="#/tournament">Tournament</a><a href="#parts">Parts</a><a href="${modelerUrl}" target="_blank" rel="noreferrer">Part Lab ↗</a></nav><span class="head-status"><i></i> Local workspace</span></header>
    <main class="home"><div class="eyebrow">VEX V5 CLASSROOM SUPER KIT · DESIGN WORKSPACE</div><h1>Build an idea.<br/><span>Test what happens.</span></h1><p class="intro">Design and organize custom robot parts, then connect them to the simulator as the builder takes shape.</p>
      <div class="quick-grid"><a class="quick-card" href="${modelerUrl}" target="_blank" rel="noreferrer"><span class="quick-symbol">✎</span><div><b>Open Part Lab</b><small>Sketch, add features, export STL / 3MF</small></div><span class="arrow">↗</span></a><a class="quick-card" href="#/builder"><span class="quick-symbol" aria-hidden="true">▧</span><div><b>Robot builder</b><small>Assemble Super Kit parts and check V5RC rules</small></div><span class="arrow" aria-hidden="true">→</span></a><a class="quick-card" href="#/play"><span class="quick-symbol" aria-hidden="true">▶</span><div><b>Play Override</b><small>Drive on the V5RC Override field with live scoring</small></div><span class="arrow" aria-hidden="true">→</span></a><a class="quick-card" href="#/code"><span class="quick-symbol" aria-hidden="true">⌨</span><div><b>Code (V5 Python)</b><small>Program autonomous and driver control; drive with a simulated Controller</small></div><span class="arrow" aria-hidden="true">→</span></a><a class="quick-card" href="#/runs"><span class="quick-symbol" aria-hidden="true">Δ</span><div><b>Compare runs</b><small>Split times, deltas and action timing between saved runs</small></div><span class="arrow" aria-hidden="true">→</span></a><a class="quick-card" href="#/calibrate"><span class="quick-symbol" aria-hidden="true">⚖</span><div><b>Calibrate</b><small>Enter your robot's measured weight, motor speed and torque, and friction</small></div><span class="arrow" aria-hidden="true">→</span></a><a class="quick-card" href="#/tournament"><span class="quick-symbol" aria-hidden="true">🏆</span><div><b>Tournament</b><small>Simulate a Qualification schedule with scripted Alliances and see the rankings</small></div><span class="arrow" aria-hidden="true">→</span></a></div>
      <section id="parts" class="parts-section"><div class="section-heading"><div><div class="eyebrow">YOUR WORKSPACE</div><h2>Imported parts</h2></div><div class="part-actions"><span class="part-count">${importedPart === null ? "0 parts" : "1 part"}</span><button id="import-file" class="button secondary">Import part file</button></div></div>${importError === null ? "" : `<div class="error-card">Import failed: ${escapeHtml(importError)}</div>`}${partCard}</section>
      <footer>Unofficial community project · Data stays in this browser · <a href="${modelerUrl}" target="_blank" rel="noreferrer">Open standalone modeler</a></footer>
    </main>`;

  app.querySelector<HTMLButtonElement>("#import-file")?.addEventListener("click", async () => {
    const file = await platform.files.open({ accept: [".evopart.json", ".json"] });
    if (file === null) return;
    try {
      const part = loadPartDocument(JSON.parse(fileText(file)));
      await platform.storage.write(importStorageKey, JSON.stringify(part));
      window.location.reload();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not import this part.";
      const alert = document.createElement("div");
      alert.className = "error-card";
      alert.textContent = `Import failed: ${message}`;
      app.querySelector("#parts")?.prepend(alert);
    }
  });

  function importedPartCard(part: PartDesign): string {
    const material = resolveMaterial(part, illustrativeMaterials.find((profile) => profile.id === part.materialId) ?? illustrativeMaterials[0]!);
    let summary: string;
    try {
      const mesh = backend!.buildMesh(part);
      const properties = meshMassProperties(mesh, material.density_kg_m3);
      const { min, max } = meshBounds(mesh);
      const size = (low: number, high: number) => ((high - low) * 1000).toFixed(2);
      summary = `${size(min.x, max.x)} × ${size(min.y, max.y)} × ${size(min.z, max.z)} mm · ${part.features.length} features · ${(properties.mass_kg * 1000).toFixed(2)} g`;
    } catch (error) {
      summary = `Geometry unavailable: ${escapeHtml(error instanceof Error ? error.message : "unknown error")}`;
    }
    return `<article class="import-card"><div class="part-glyph" aria-hidden="true">▱<span>⊙</span></div><div class="import-info"><div class="import-title"><h3>${escapeHtml(part.name)}</h3><span class="success-pill">IMPORTED</span></div><p>${summary}</p><small>Material: ${escapeHtml(material.name)} · Parametric source kept for edits</small></div><a class="button secondary" href="${modelerUrl}" target="_blank" rel="noreferrer">Edit in Part Lab</a></article>`;
  }

  function escapeHtml(value: string): string {
    return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  }
}

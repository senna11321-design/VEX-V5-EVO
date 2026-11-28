import {
  calculatePartMassProperties,
  decodePartHandoffToken,
  illustrativeMaterials,
  validatePartDesign,
  type PartDesign,
} from "@evo/core";
import { createWebPlatform } from "@evo/platform";
import "./style.css";

const app = document.querySelector<HTMLElement>("#app");
if (app === null) throw new Error("The application root element is missing");

createWebPlatform();
const importStorageKey = "evo.simulator.imported-part.v1";
let importError: string | null = null;

const token = new URLSearchParams(window.location.hash.slice(1)).get("evoPart");
if (token !== null) {
  try {
    const part = decodePartHandoffToken(token);
    localStorage.setItem(importStorageKey, JSON.stringify(part));
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  } catch (error) {
    importError = error instanceof Error ? error.message : "This part file could not be imported.";
  }
}

let importedPart: PartDesign | null = null;
try {
  const saved = localStorage.getItem(importStorageKey);
  if (saved !== null) {
    importedPart = JSON.parse(saved) as PartDesign;
    validatePartDesign(importedPart);
  }
} catch {
  localStorage.removeItem(importStorageKey);
  importedPart = null;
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
  <header class="app-header"><a class="brand" href="/"><span class="brand-mark">E</span>EVO SIMULATOR</a><nav><a href="#parts">Parts</a><a href="${modelerUrl}" target="_blank" rel="noreferrer">Part Lab ↗</a></nav><span class="head-status"><i></i> Local workspace</span></header>
  <main class="home"><div class="eyebrow">VEX V5 CLASSROOM SUPER KIT · DESIGN WORKSPACE</div><h1>Build an idea.<br/><span>Test what happens.</span></h1><p class="intro">Design and organize custom robot parts, then connect them to the simulator as the builder takes shape.</p>
    <div class="quick-grid"><a class="quick-card" href="${modelerUrl}" target="_blank" rel="noreferrer"><span class="quick-symbol">✎</span><div><b>Open Part Lab</b><small>Sketch, add features, export STL / 3MF</small></div><span class="arrow">↗</span></a><div class="quick-card disabled-card"><span class="quick-symbol">▧</span><div><b>Robot builder</b><small>Assembly tools are coming in Step 3</small></div><span class="pill">NEXT</span></div></div>
    <section id="parts" class="parts-section"><div class="section-heading"><div><div class="eyebrow">YOUR WORKSPACE</div><h2>Imported parts</h2></div><div class="part-actions"><span class="part-count">${importedPart === null ? "0 parts" : "1 part"}</span><button id="import-file" class="button secondary">Import part file</button><input id="part-file" type="file" accept=".evopart.json,.json" hidden /></div></div>${importError === null ? "" : `<div class="error-card">Import failed: ${escapeHtml(importError)}</div>`}${partCard}</section>
    <footer>Unofficial community project · Data stays in this browser · <a href="${modelerUrl}" target="_blank" rel="noreferrer">Open standalone modeler</a></footer>
  </main>`;

const partFile = app.querySelector<HTMLInputElement>("#part-file");
app.querySelector<HTMLButtonElement>("#import-file")?.addEventListener("click", () => partFile?.click());
partFile?.addEventListener("change", async () => {
  const file = partFile.files?.[0];
  if (file === undefined) return;
  try {
    const part = JSON.parse(await file.text()) as PartDesign;
    validatePartDesign(part);
    localStorage.setItem(importStorageKey, JSON.stringify(part));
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
  const material = illustrativeMaterials.find((profile) => profile.id === part.materialId) ?? illustrativeMaterials[0]!;
  const properties = calculatePartMassProperties(part, material);
  const holeCount = part.holePatterns.reduce((sum, feature) => sum + feature.rows * feature.columns, 0);
  return `<article class="import-card"><div class="part-glyph">▱<span>⊙</span></div><div class="import-info"><div class="import-title"><h3>${escapeHtml(part.name)}</h3><span class="success-pill">IMPORTED</span></div><p>${(part.sketch.width_m * 1000).toFixed(1)} × ${(part.sketch.height_m * 1000).toFixed(1)} × ${(part.extrusion.thickness_m * 1000).toFixed(1)} mm · ${holeCount} holes · ${(properties.mass_kg * 1000).toFixed(2)} g</p><small>Material: ${escapeHtml(material.name)} · Parametric source kept for edits</small></div><a class="button secondary" href="${modelerUrl}" target="_blank" rel="noreferrer">Edit in Part Lab</a></article>`;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

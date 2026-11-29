import {
  calculatePartMassProperties,
  checkPartPrintability,
  createDefaultPartDesign,
  encodePartHandoffToken,
  export3mf,
  exportBinaryStl,
  illustrativeMaterials,
  makeVexHalfInchPattern,
  modelerDefaults,
  PolygonExtrusionBackend,
  resolveMaterial,
  vexHalfInchPitch_m,
  validatePartDesign,
  type HolePatternFeature,
  type PartDesign,
} from "@evo/core";
import { createWebPlatform, fileText, textBytes } from "@evo/platform";
import { unzipSync } from "fflate";
import "./style.css";

const AUTOSAVE_KEY = "evo.part-lab.autosave.v1";
const platform = createWebPlatform();
const modeler = new PolygonExtrusionBackend();
const root = document.querySelector<HTMLElement>("#app");
if (root === null) throw new Error("Part modeler root is missing");

let design = createDefaultPartDesign();
let activeFeatureId: string | null = null;
const undoStack: PartDesign[] = [];
let redoStack: PartDesign[] = [];
let saveTimer = 0;
let toastTimer = 0;

root.innerHTML = `
  <header class="topbar">
    <a class="brand" href="#" aria-label="EVO Part Lab home"><span class="brand-mark">E</span><span>EVO <b>PART LAB</b></span></a>
    <div class="document-name"><input id="part-name" aria-label="Part name" /><span id="save-status">Saved locally</span></div>
    <div class="top-actions">
      <button class="icon-button" id="undo" title="Undo (Ctrl/Cmd+Z)" aria-label="Undo">↶</button>
      <button class="icon-button" id="redo" title="Redo (Ctrl/Cmd+Shift+Z)" aria-label="Redo">↷</button>
      <button class="button secondary" id="open-file">Open part</button>
      <button class="button secondary" id="save-file">Save part</button>
      <button class="button primary" id="import-simulator">↗ Import in simulator</button>
    </div>
  </header>
  <div class="workspace">
    <aside class="toolrail">
      <div class="section-label">BUILD</div>
      <button class="tool active" data-tool="select"><span>↖</span><div><b>Select</b><small>Inspect the part</small></div></button>
      <button class="tool" id="add-hole-pattern"><span>⊙</span><div><b>Hole pattern</b><small>VEX 0.5 in pitch</small></div></button>
      <button class="tool" id="duplicate-pattern"><span>⧉</span><div><b>Duplicate pattern</b><small>Add another feature</small></div></button>
      <div class="section-label space-top">WORKFLOW</div>
      <div class="workflow-card"><span class="step-number">1</span><div><b>Sketch</b><small>Rectangle profile</small></div><span class="check">✓</span></div>
      <div class="workflow-card"><span class="step-number">2</span><div><b>Extrude</b><small>Solid thickness</small></div><span class="check">✓</span></div>
      <div class="workflow-card"><span class="step-number">3</span><div><b>Features</b><small>Holes and edits</small></div><span id="feature-count" class="pill">0</span></div>
      <div class="sidebar-tip"><div class="tip-icon">✳</div><b>VEX pattern helper</b><p>Hole spacing uses the 0.5 inch pattern from your project spec. Change pitch and diameter in the feature inspector.</p></div>
      <a class="back-link" href="${simulatorUrl()}" target="_blank" rel="noreferrer">← Open EVO simulator</a>
    </aside>
    <main class="viewport-area">
      <div class="viewport-toolbar"><div><span class="live-dot"></span> MODEL VIEW <span class="separator">/</span> TOP</div><div class="view-actions"><button id="zoom-out" aria-label="Zoom out">−</button><button id="zoom-reset">Fit</button><button id="zoom-in" aria-label="Zoom in">+</button><button id="grid-toggle" class="selected">▦ Grid</button></div></div>
      <div class="viewport" id="viewport"><div class="view-cube">TOP<br/><span>+Z</span></div><svg id="part-view" role="img" aria-label="Top view of current part"></svg><div class="origin">X <span>→</span> &nbsp; Y <span>↑</span></div><div class="viewport-label">TOP ORTHOGRAPHIC</div></div>
      <div class="bottom-bar"><span><i class="status-dot"></i> PART READY</span><span id="unit-label">Units · millimetres</span><span id="mesh-label">Mesh · — triangles</span><span>Autosave · on</span></div>
    </main>
    <aside class="inspector">
      <div class="inspector-tabs"><button class="tab selected">PART</button><button class="tab" id="tab-print">PRINT CHECK</button></div>
      <section class="panel-section" id="part-panel">
        <div class="section-heading"><div><h2>Part properties</h2><p>Parametric plate · editable</p></div><button class="more-button" title="Part options">···</button></div>
        <label class="field"><span>Part name</span><input id="inspector-name" /></label>
        <div class="field-group-title">SKETCH <span>XY PLANE</span></div>
        <div class="field-grid"><label class="field"><span>Width <i>mm</i></span><input id="width" type="number" min="1" step="0.1" /></label><label class="field"><span>Height <i>mm</i></span><input id="height" type="number" min="1" step="0.1" /></label></div>
        <div class="field-group-title">EXTRUDE <span>+Z</span></div>
        <label class="field"><span>Thickness <i>mm</i></span><input id="thickness" type="number" min="0.1" step="0.1" /></label>
        <div class="field-group-title">MATERIAL <span>DATA-DRIVEN</span></div>
        <label class="field"><span>Preset</span><select id="material"></select></label>
        <div class="field-grid"><label class="field"><span>Density <i>kg/m³</i></span><input id="density" type="number" min="1" step="1" /></label><label class="field"><span>Yield strength <i>MPa</i></span><input id="yield-mpa" type="number" min="0.1" step="0.1" /></label></div>
        <div class="field-grid"><label class="field"><span>Tensile strength <i>MPa</i></span><input id="tensile-mpa" type="number" min="0.1" step="0.1" /></label><label class="field"><span>Shear strength <i>MPa</i></span><input id="shear-mpa" type="number" min="0.1" step="0.1" /></label></div>
        <div id="material-status" class="helper-card"></div>
        <div class="field-group-title">PHYSICAL PROPERTIES <span>CALCULATED</span></div>
        <div class="metric-grid"><div class="metric"><small>Mass</small><b id="mass">—</b></div><div class="metric"><small>Volume</small><b id="volume">—</b></div><div class="metric"><small>Center of mass X</small><b id="com">—</b></div><div class="metric"><small>Hole count</small><b id="hole-total">0</b></div></div>
        <button class="button full secondary" id="add-hole-inline">＋ Add hole pattern</button>
      </section>
      <section class="panel-section hidden" id="print-panel">
        <div class="section-heading"><div><h2>Print check</h2><p>Adjustable rule-based checks</p></div></div>
        <label class="field"><span>Minimum wall <i>mm</i></span><input id="minimum-wall" type="number" value="1.2" min="0.1" step="0.1" /></label>
        <div id="print-results" class="print-results"></div>
        <p class="muted-note">Checks are geometric hints. Printer, orientation, slicer, and material settings still matter.</p>
      </section>
      <section id="feature-panel" class="panel-section feature-panel hidden">
        <div class="section-heading"><div><h2>Feature inspector</h2><p id="feature-subtitle">Editable hole pattern</p></div><button class="danger-quiet" id="delete-feature">Delete</button></div>
        <label class="field"><span>Feature name</span><input id="feature-name" /></label>
        <div class="field-grid"><label class="field"><span>Columns</span><input id="columns" type="number" min="1" max="30" /></label><label class="field"><span>Rows</span><input id="rows" type="number" min="1" max="30" /></label></div>
        <div class="field-grid"><label class="field"><span>Pitch X <i>mm</i></span><input id="pitch-x" type="number" min="0.1" step="0.1" /></label><label class="field"><span>Pitch Y <i>mm</i></span><input id="pitch-y" type="number" min="0.1" step="0.1" /></label></div>
        <div class="field-grid"><label class="field"><span>Hole Ø <i>mm</i></span><input id="hole-diameter" type="number" min="0.1" step="0.1" /></label><button class="button secondary compact" id="set-vex-pitch">Use 0.5 in pitch</button></div>
        <p class="helper-card">Patterns are centered on the sketch. Hole dimensions update the mass, preview, mesh, and exports.</p>
      </section>
      <section class="timeline"><div class="field-group-title">FEATURE HISTORY <span>UNDOABLE</span></div><div class="timeline-row" data-step="sketch"><span class="timeline-icon">▱</span><span>Rectangle sketch</span><span class="timeline-value" id="timeline-sketch">—</span></div><div class="timeline-row" data-step="extrude"><span class="timeline-icon">⬡</span><span>Extrude</span><span class="timeline-value" id="timeline-extrude">—</span></div><div id="feature-list"></div></section>
      <div class="export-row"><button class="button secondary" id="export-stl">Export STL</button><button class="button secondary" id="export-3mf">Export 3MF</button></div>
    </aside>
  </div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
`;

const $ = <T extends Element>(selector: string): T => {
  const element = root!.querySelector<T>(selector);
  if (element === null) throw new Error(`Missing modeler control: ${selector}`);
  return element;
};
const mm = (meters: number): string => (meters * 1000).toFixed(2).replace(/\.00$/, "");
const materialFor = (id: string) => illustrativeMaterials.find((material) => material.id === id) ?? illustrativeMaterials[0]!;
const setInput = (id: string, value: string) => { $<HTMLInputElement>(`#${id}`).value = value; };

function render(): void {
  validatePartDesign(design);
  const material = resolveMaterial(design, materialFor(design.materialId));
  const properties = calculatePartMassProperties(design, material);
  const mesh = modeler.buildMesh(design);
  const holes = design.holePatterns.reduce((sum, feature) => sum + feature.rows * feature.columns, 0);
  const width = design.sketch.width_m;
  const height = design.sketch.height_m;
  const svg = $<SVGSVGElement>("#part-view");
  const widthPx = 560;
  const heightPx = 430;
  const scale = Math.min((widthPx * 0.67) / width, (heightPx * 0.67) / height);
  const partWidth = width * scale;
  const partHeight = height * scale;
  const x = (widthPx - partWidth) / 2;
  const y = (heightPx - partHeight) / 2;
  const holeSvg = design.holePatterns.flatMap((feature) =>
    Array.from({ length: feature.rows * feature.columns }, (_, index) => {
      const row = Math.floor(index / feature.columns);
      const column = index % feature.columns;
      const centerX = feature.offsetX_m - ((feature.columns - 1) * feature.pitchX_m) / 2 + column * feature.pitchX_m;
      const centerY = feature.offsetY_m - ((feature.rows - 1) * feature.pitchY_m) / 2 + row * feature.pitchY_m;
      return `<circle class="hole" cx="${widthPx / 2 + centerX * scale}" cy="${heightPx / 2 - centerY * scale}" r="${(feature.holeDiameter_m * scale) / 2}"/><circle class="hole-center" cx="${widthPx / 2 + centerX * scale}" cy="${heightPx / 2 - centerY * scale}" r="2"/>`;
    }),
  ).join("");
  svg.setAttribute("viewBox", `0 0 ${widthPx} ${heightPx}`);
  svg.innerHTML = `<defs><pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M 20 0 L 0 0 0 20" fill="none" stroke="#ffffff" stroke-opacity=".035" stroke-width="1"/></pattern><linearGradient id="plate" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6f95c6"/><stop offset="1" stop-color="#446a9d"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#grid)"/><rect x="${x}" y="${y}" width="${partWidth}" height="${partHeight}" rx="5" fill="url(#plate)" stroke="#94b5e5" stroke-width="2"/>${holeSvg}<line x1="${x}" y1="${y + partHeight + 20}" x2="${x + partWidth}" y2="${y + partHeight + 20}" stroke="#77818e"/><text x="${widthPx / 2}" y="${y + partHeight + 38}" text-anchor="middle" class="dimension">${mm(width)} mm</text><text x="${x - 14}" y="${y + partHeight / 2}" text-anchor="middle" class="dimension" transform="rotate(-90 ${x - 14} ${y + partHeight / 2})">${mm(height)} mm</text>`;
  $<HTMLInputElement>("#part-name").value = design.name;
  $<HTMLInputElement>("#inspector-name").value = design.name;
  setInput("width", mm(width));
  setInput("height", mm(height));
  setInput("thickness", mm(design.extrusion.thickness_m));
  $<HTMLSelectElement>("#material").innerHTML = illustrativeMaterials.map((entry) => `<option value="${entry.id}">${entry.name}</option>`).join("");
  $<HTMLSelectElement>("#material").value = design.materialId;
  setInput("density", String(material.density_kg_m3));
  setInput("yield-mpa", String(material.yieldStrength_Pa / 1e6));
  setInput("tensile-mpa", String(material.ultimateTensileStrength_Pa / 1e6));
  setInput("shear-mpa", String(material.ultimateShearStrength_Pa / 1e6));
  $<HTMLElement>("#mass").textContent = `${(properties.mass_kg * 1000).toFixed(2)} g`;
  $<HTMLElement>("#volume").textContent = `${(properties.volume_m3 * 1e6).toFixed(1)} cm³`;
  $<HTMLElement>("#com").textContent = `${(properties.centerOfMass_m.x * 1000).toFixed(2)} mm`;
  $<HTMLElement>("#hole-total").textContent = String(holes);
  $<HTMLElement>("#feature-count").textContent = String(design.holePatterns.length);
  $<HTMLElement>("#timeline-sketch").textContent = `${mm(width)} × ${mm(height)} mm`;
  $<HTMLElement>("#timeline-extrude").textContent = `${mm(design.extrusion.thickness_m)} mm`;
  $<HTMLElement>("#mesh-label").textContent = `Mesh · ${mesh.triangles.length.toLocaleString()} triangles`;
  $<HTMLElement>("#material-status").textContent = `${material.calibrationStatus.toUpperCase()} MATERIAL DATA · edit values here or replace with measured values.`;
  renderFeatureHistory();
  renderPrintability();
  if (activeFeatureId !== null) renderFeatureInspector();
  queueAutosave();
}

function renderFeatureHistory(): void {
  $<HTMLElement>("#feature-list").innerHTML = design.holePatterns.map((feature) => `<button class="timeline-row feature-row ${feature.id === activeFeatureId ? "active" : ""}" data-feature-id="${escapeHtml(feature.id)}"><span class="timeline-icon">⊙</span><span>${escapeHtml(feature.name)}</span><span class="timeline-value">${feature.columns}×${feature.rows}</span></button>`).join("");
  root!.querySelectorAll<HTMLElement>("[data-feature-id]").forEach((element) => {
    element.addEventListener("click", () => {
      activeFeatureId = element.dataset.featureId ?? null;
      $<HTMLElement>("#feature-panel").classList.toggle("hidden", activeFeatureId === null);
      $<HTMLElement>("#part-panel").classList.toggle("hidden", activeFeatureId !== null);
      renderFeatureInspector();
      renderFeatureHistory();
    });
  });
}

function renderFeatureInspector(): void {
  const feature = design.holePatterns.find((candidate) => candidate.id === activeFeatureId);
  if (feature === undefined) return;
  $<HTMLInputElement>("#feature-name").value = feature.name;
  setInput("columns", String(feature.columns));
  setInput("rows", String(feature.rows));
  setInput("pitch-x", mm(feature.pitchX_m));
  setInput("pitch-y", mm(feature.pitchY_m));
  setInput("hole-diameter", mm(feature.holeDiameter_m));
}

function renderPrintability(): void {
  const minimumWall_m = Number($<HTMLInputElement>("#minimum-wall").value) / 1000;
  if (!Number.isFinite(minimumWall_m) || minimumWall_m <= 0) return;
  const report = checkPartPrintability(design, minimumWall_m);
  $<HTMLElement>("#print-results").innerHTML = report.checks.map((check) => `<div class="check-row ${check.state}"><span>${check.state === "pass" ? "✓" : check.state === "fail" ? "×" : check.state === "warning" ? "!" : "·"}</span><div><b>${escapeHtml(check.id.replaceAll("-", " "))}</b><small>${escapeHtml(check.message)}</small></div></div>`).join("");
}

function pushUndo(): void {
  undoStack.push(structuredClone(design));
  if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  updateHistoryButtons();
}

function updateDesign(update: (current: PartDesign) => PartDesign): void {
  const next = update(design);
  try {
    validatePartDesign(next);
    pushUndo();
    design = next;
    render();
  } catch (error) {
    toast(error instanceof Error ? error.message : "Invalid part dimensions");
  }
}

function addHolePattern(): void {
  const id = `hole-pattern-${Date.now().toString(36)}`;
  const pattern = makeVexHalfInchPattern(id, 3, 1, modelerDefaults.defaultHoleDiameter_m);
  updateDesign((current) => ({ ...current, holePatterns: [...current.holePatterns, pattern] }));
  activeFeatureId = id;
  $<HTMLElement>("#part-panel").classList.add("hidden");
  $<HTMLElement>("#feature-panel").classList.remove("hidden");
  renderFeatureInspector();
  renderFeatureHistory();
}

function updateFeature(update: (feature: HolePatternFeature) => HolePatternFeature): void {
  if (activeFeatureId === null) return;
  updateDesign((current) => ({
    ...current,
    holePatterns: current.holePatterns.map((feature) => feature.id === activeFeatureId ? update(feature) : feature),
  }));
}

async function saveFile(): Promise<void> {
  await platform.files.save({ suggestedName: `${slug(design.name)}.evopart.json`, mimeType: "application/vnd.evo.part+json", bytes: textBytes(JSON.stringify(design, null, 2)) });
  toast("Editable part file saved");
}

async function exportStl(): Promise<void> {
  const mesh = modeler.buildMesh(design);
  const bytes = exportBinaryStl(mesh);
  await platform.files.save({ suggestedName: `${slug(design.name)}.stl`, mimeType: "model/stl", bytes });
  toast(`STL exported · ${mesh.triangles.length.toLocaleString()} triangles`);
}

async function export3mfFile(): Promise<void> {
  const mesh = modeler.buildMesh(design);
  const bytes = export3mf(mesh, design.name);
  const archive = unzipSync(bytes);
  if (archive["3D/3dmodel.model"] === undefined) throw new Error("3MF package validation failed");
  await platform.files.save({ suggestedName: `${slug(design.name)}.3mf`, mimeType: "model/3mf", bytes });
  toast(`3MF exported · ${mesh.triangles.length.toLocaleString()} triangles`);
}

function importInSimulator(): void {
  const token = encodePartHandoffToken(design);
  if (token.length > 32000) {
    toast("Part is too large for a link. Save its .evopart.json file and use Import part file in the simulator.");
    return;
  }
  const target = new URL(simulatorUrl());
  target.hash = `evoPart=${token}`;
  window.open(target.toString(), "_blank", "noopener,noreferrer");
  toast("Opened EVO Simulator with this part");
}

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

function queueAutosave(): void {
  window.clearTimeout(saveTimer);
  $<HTMLElement>("#save-status").textContent = "Saving…";
  saveTimer = window.setTimeout(() => {
    platform.storage.write(AUTOSAVE_KEY, JSON.stringify(design)).then(
      () => { $<HTMLElement>("#save-status").textContent = "Saved locally"; },
      () => { $<HTMLElement>("#save-status").textContent = "Not saved: browser storage is full or blocked. Save the part file to keep your work."; },
    );
  }, 350);
}

async function loadAutosave(): Promise<PartDesign> {
  try {
    const stored = await platform.storage.read(AUTOSAVE_KEY);
    if (stored !== null) {
      const parsed = JSON.parse(stored) as PartDesign;
      validatePartDesign(parsed);
      return parsed;
    }
  } catch {
    await platform.storage.remove(AUTOSAVE_KEY);
  }
  return createDefaultPartDesign();
}

function toast(message: string): void {
  const element = $<HTMLElement>("#toast");
  element.textContent = message;
  element.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => element.classList.remove("visible"), 3200);
}

function slug(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "part";
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function updateDimension(field: "width_m" | "height_m" | "thickness_m", value: number): void {
  if (!Number.isFinite(value) || value <= 0) return;
  updateDesign((current) => field === "thickness_m"
    ? { ...current, extrusion: { thickness_m: value / 1000 } }
    : { ...current, sketch: { ...current.sketch, [field]: value / 1000 } },
  );
}

$<HTMLInputElement>("#part-name").addEventListener("change", (event) => {
  const name = (event.currentTarget as HTMLInputElement).value.trim();
  if (name) updateDesign((current) => ({ ...current, name }));
});
$<HTMLInputElement>("#inspector-name").addEventListener("change", (event) => {
  const name = (event.currentTarget as HTMLInputElement).value.trim();
  if (name) updateDesign((current) => ({ ...current, name }));
});
for (const [field, id] of [["width_m", "width"], ["height_m", "height"], ["thickness_m", "thickness"]] as const) {
  $<HTMLInputElement>(`#${id}`).addEventListener("change", (event) => updateDimension(field, Number((event.currentTarget as HTMLInputElement).value)));
}
$<HTMLSelectElement>("#material").addEventListener("change", (event) => {
  const materialId = (event.currentTarget as HTMLSelectElement).value;
  updateDesign((current) => ({ ...current, materialId, materialOverrides: undefined }));
});
for (const [id, key, scale] of [
  ["density", "density_kg_m3", 1],
  ["yield-mpa", "yieldStrength_Pa", 1e6],
  ["tensile-mpa", "ultimateTensileStrength_Pa", 1e6],
  ["shear-mpa", "ultimateShearStrength_Pa", 1e6],
] as const) {
  $<HTMLInputElement>(`#${id}`).addEventListener("change", (event) => {
    const value = Number((event.currentTarget as HTMLInputElement).value) * scale;
    if (!Number.isFinite(value) || value <= 0) return;
    updateDesign((current) => ({
      ...current,
      materialOverrides: { ...current.materialOverrides, [key]: value },
    }));
  });
}
$<HTMLElement>("#add-hole-pattern").addEventListener("click", addHolePattern);
$<HTMLElement>("#add-hole-inline").addEventListener("click", addHolePattern);
$<HTMLElement>("#duplicate-pattern").addEventListener("click", () => {
  const active = design.holePatterns.find((feature) => feature.id === activeFeatureId) ?? design.holePatterns.at(-1);
  if (active === undefined) return addHolePattern();
  const id = `hole-pattern-${Date.now().toString(36)}`;
  updateDesign((current) => ({ ...current, holePatterns: [...current.holePatterns, { ...active, id, name: `${active.name} copy` }] }));
  activeFeatureId = id;
  renderFeatureInspector();
});
$<HTMLElement>("#delete-feature").addEventListener("click", () => {
  if (activeFeatureId === null) return;
  updateDesign((current) => ({ ...current, holePatterns: current.holePatterns.filter((feature) => feature.id !== activeFeatureId) }));
  activeFeatureId = null;
  $<HTMLElement>("#feature-panel").classList.add("hidden");
  $<HTMLElement>("#part-panel").classList.remove("hidden");
});
$<HTMLInputElement>("#feature-name").addEventListener("change", (event) => updateFeature((feature) => ({ ...feature, name: (event.currentTarget as HTMLInputElement).value.trim() || feature.name })));
for (const [id, key, scale] of [
  ["columns", "columns", 1], ["rows", "rows", 1], ["pitch-x", "pitchX_m", 0.001], ["pitch-y", "pitchY_m", 0.001], ["hole-diameter", "holeDiameter_m", 0.001],
] as const) {
  $<HTMLInputElement>(`#${id}`).addEventListener("change", (event) => {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(value) || value <= 0) return;
    updateFeature((feature) => ({ ...feature, [key]: value * scale }));
  });
}
$<HTMLElement>("#set-vex-pitch").addEventListener("click", () => updateFeature((feature) => ({ ...feature, pitchX_m: vexHalfInchPitch_m, pitchY_m: vexHalfInchPitch_m })));
$<HTMLElement>("#undo").addEventListener("click", () => {
  const previous = undoStack.pop();
  if (previous === undefined) return;
  redoStack.push(structuredClone(design));
  design = previous;
  activeFeatureId = null;
  $<HTMLElement>("#feature-panel").classList.add("hidden");
  $<HTMLElement>("#part-panel").classList.remove("hidden");
  render();
  updateHistoryButtons();
});
$<HTMLElement>("#redo").addEventListener("click", () => {
  const next = redoStack.pop();
  if (next === undefined) return;
  undoStack.push(structuredClone(design));
  design = next;
  render();
  updateHistoryButtons();
});
function updateHistoryButtons(): void {
  $<HTMLButtonElement>("#undo").disabled = undoStack.length === 0;
  $<HTMLButtonElement>("#redo").disabled = redoStack.length === 0;
}
document.addEventListener("keydown", (event) => {
  if (!(event.metaKey || event.ctrlKey)) return;
  if (event.key.toLowerCase() === "z") {
    event.preventDefault();
    $<HTMLElement>(event.shiftKey ? "#redo" : "#undo").click();
  } else if (event.key.toLowerCase() === "y") {
    event.preventDefault();
    $<HTMLElement>("#redo").click();
  }
});
$<HTMLElement>("#open-file").addEventListener("click", async () => {
  const file = await platform.files.open({ accept: [".evopart.json", ".json"] });
  if (file === null) return;
  try {
    const opened = JSON.parse(fileText(file)) as PartDesign;
    validatePartDesign(opened);
    pushUndo();
    design = opened;
    activeFeatureId = null;
    render();
    toast("Part opened in editable mode");
  } catch (error) {
    toast(error instanceof Error ? error.message : "Could not open this part file");
  }
});
for (const [id, action] of [["#save-file", saveFile], ["#export-stl", exportStl], ["#export-3mf", export3mfFile]] as const) {
  $<HTMLElement>(id).addEventListener("click", () => {
    action().catch((error: unknown) => toast(`Could not save the file: ${error instanceof Error ? error.message : "unknown error"}. Check browser download permissions and try again.`));
  });
}
$<HTMLElement>("#import-simulator").addEventListener("click", importInSimulator);
$<HTMLElement>("#tab-print").addEventListener("click", (event) => {
  root!.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("selected"));
  (event.currentTarget as HTMLElement).classList.add("selected");
  $<HTMLElement>("#part-panel").classList.add("hidden");
  $<HTMLElement>("#feature-panel").classList.add("hidden");
  $<HTMLElement>("#print-panel").classList.remove("hidden");
});
root!.querySelectorAll<HTMLButtonElement>(".inspector-tabs .tab:first-child").forEach((tab) => tab.addEventListener("click", () => {
  root!.querySelectorAll(".tab").forEach((item) => item.classList.remove("selected"));
  tab.classList.add("selected");
  $<HTMLElement>("#print-panel").classList.add("hidden");
  $<HTMLElement>("#feature-panel").classList.add("hidden");
  $<HTMLElement>("#part-panel").classList.remove("hidden");
}));
$<HTMLInputElement>("#minimum-wall").value = String(modelerDefaults.defaultMinimumWallThickness_m * 1000);
$<HTMLInputElement>("#minimum-wall").addEventListener("change", renderPrintability);
$<HTMLElement>("#grid-toggle").addEventListener("click", (event) => {
  (event.currentTarget as HTMLElement).classList.toggle("selected");
  $<SVGSVGElement>("#part-view").classList.toggle("no-grid");
});
let zoom = 1;
$<HTMLElement>("#zoom-in").addEventListener("click", () => { zoom = Math.min(zoom * 1.15, 2.5); $<SVGSVGElement>("#part-view").style.transform = `scale(${zoom})`; });
$<HTMLElement>("#zoom-out").addEventListener("click", () => { zoom = Math.max(zoom / 1.15, 0.5); $<SVGSVGElement>("#part-view").style.transform = `scale(${zoom})`; });
$<HTMLElement>("#zoom-reset").addEventListener("click", () => { zoom = 1; $<SVGSVGElement>("#part-view").style.transform = ""; });
void loadAutosave().then((restored) => {
  design = restored;
  render();
  updateHistoryButtons();
});

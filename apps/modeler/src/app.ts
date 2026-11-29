import {
  checkPartPrintability,
  createDefaultPartDesign,
  defaultPrintCheckOptions,
  encodePartHandoffToken,
  estimatePartDamageThresholds,
  evaluatePart,
  export3mf,
  exportBinaryStl,
  illustrativeMaterials,
  loadPartDocument,
  makeVexHalfInchPattern,
  meshMassProperties,
  modelerDefaults,
  rectangleSketch,
  resolveMaterial,
  solveSketch,
  throughDepth,
  validatePartDesign,
  vexHalfInchPitch_m,
  type FeatureDepth,
  type PartDesign,
  type PartFeature,
  type PartGeometryBackend,
  type PrintCheckOptions,
  type PrintOrientation,
  type Sketch,
  type SketchConstraint,
  type SketchEntity,
  type TriangleMesh,
} from "@evo/core";
import { fileText, textBytes, type PlatformServices } from "@evo/platform";
import { EditHistory } from "./history.js";

export const AUTOSAVE_KEY = "evo.part-lab.autosave.v2";
const LEGACY_AUTOSAVE_KEY = "evo.part-lab.autosave.v1";
const MM = 1000;
/** Arrow-key nudge: 1 mm, or one VEX 0.5 in pitch with Shift. */
const NUDGE_M = 0.001;

export interface PartLabOptions {
  readonly root: HTMLElement;
  readonly platform: PlatformServices;
  readonly backend: PartGeometryBackend;
  /** Shown when the full geometry kernel could not be loaded. */
  readonly kernelWarning?: string;
  readonly simulatorUrl: string;
  readonly openWindow?: (url: string) => void;
}

export interface PartLabHandle {
  readonly history: EditHistory;
  /** Resolves once the pending autosave write finishes. */
  flushAutosave(): Promise<void>;
}

type Selection =
  | { readonly kind: "part" }
  | { readonly kind: "feature"; readonly id: string }
  | { readonly kind: "sketch"; readonly id: string };

type Tab = "part" | "edit" | "print";

const featureIcons: Record<PartFeature["type"], string> = { extrude: "⬡", cut: "⊟", hole: "◯", holePattern: "⊙", fillet: "◜" };
const featureLabels: Record<PartFeature["type"], string> = { extrude: "Extrude", cut: "Cut", hole: "Hole", holePattern: "Hole pattern", fillet: "Corner fillet" };
const constraintLabels: Record<SketchConstraint["type"], string> = {
  fixed: "Fixed point",
  coincident: "Coincident points",
  horizontal: "Horizontal line",
  vertical: "Vertical line",
  distance: "Distance between points",
  horizontalDistance: "Horizontal distance (b right of a)",
  verticalDistance: "Vertical distance (b above a)",
  radius: "Radius of arc or circle",
  equalLength: "Equal length lines",
};

export async function mountPartLab(options: PartLabOptions): Promise<PartLabHandle> {
  const { root, platform, backend } = options;
  const history = new EditHistory(await loadAutosave(platform));
  let selection: Selection = { kind: "part" };
  let tab: Tab = "part";
  let selectedPoint: string | null = null;
  let sketchStatus = "";
  let printOptions: PrintCheckOptions = defaultPrintCheckOptions();
  let meshCache: { design: PartDesign; mesh: TriangleMesh } | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSave: Promise<void> = Promise.resolve();
  let zoom = 1;
  let showGrid = true;

  root.innerHTML = `
  <a class="skip-link" href="#inspector">Skip to inspector</a>
  <header class="topbar">
    <a class="brand" href="#" aria-label="EVO Part Lab home"><span class="brand-mark" aria-hidden="true">E</span><span>EVO <b>PART LAB</b></span></a>
    <div class="document-name"><label class="visually-hidden" for="part-name">Part name</label><input id="part-name" /><span id="save-status" role="status">Saved locally</span></div>
    <div class="top-actions">
      <button class="icon-button" id="undo" type="button" title="Undo (Ctrl/Cmd+Z)" aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z">↶</button>
      <button class="icon-button" id="redo" type="button" title="Redo (Ctrl/Cmd+Shift+Z)" aria-label="Redo" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y">↷</button>
      <button class="button secondary" id="open-file" type="button">Open part</button>
      <button class="button secondary" id="save-file" type="button">Save part</button>
      <button class="button primary" id="import-simulator" type="button">↗ Import in simulator</button>
    </div>
  </header>
  ${options.kernelWarning === undefined ? "" : `<div class="kernel-warning" role="alert"><b>Limited geometry mode.</b> ${escapeHtml(options.kernelWarning)}</div>`}
  <div class="workspace">
    <nav class="toolrail" aria-label="Add features">
      <div class="section-label" id="add-label">ADD</div>
      <div role="group" aria-labelledby="add-label">
        <button class="tool" type="button" data-action="add" data-type="sketch"><span aria-hidden="true">▱</span><div><b>Sketch</b><small>Lines, arcs, circles</small></div></button>
        <button class="tool" type="button" data-action="add" data-type="extrude"><span aria-hidden="true">⬡</span><div><b>Extrude</b><small>Add material along +Z</small></div></button>
        <button class="tool" type="button" data-action="add" data-type="cut"><span aria-hidden="true">⊟</span><div><b>Cut</b><small>Through or pocket</small></div></button>
        <button class="tool" type="button" data-action="add" data-type="hole"><span aria-hidden="true">◯</span><div><b>Hole</b><small>Single hole</small></div></button>
        <button class="tool" type="button" data-action="add" data-type="holePattern"><span aria-hidden="true">⊙</span><div><b>Hole pattern</b><small>VEX 0.5 in pitch</small></div></button>
        <button class="tool" type="button" data-action="add" data-type="fillet"><span aria-hidden="true">◜</span><div><b>Corner fillet</b><small>Round sketch corners</small></div></button>
      </div>
      <div class="section-label space-top">HISTORY</div>
      <ol id="feature-list" class="feature-list" aria-label="Sketches and features"></ol>
      <a class="back-link" href="${escapeHtml(options.simulatorUrl)}" target="_blank" rel="noreferrer">← Open EVO simulator</a>
    </nav>
    <main class="viewport-area">
      <div class="viewport-toolbar"><div><span class="live-dot" aria-hidden="true"></span> MODEL VIEW <span class="separator">/</span> TOP</div><div class="view-actions"><button type="button" id="zoom-out" aria-label="Zoom out">−</button><button type="button" id="zoom-reset">Fit</button><button type="button" id="zoom-in" aria-label="Zoom in">+</button><button type="button" id="grid-toggle" aria-pressed="true">▦ Grid</button></div></div>
      <div class="viewport" id="viewport" tabindex="0" aria-describedby="viewport-help">
        <svg id="part-view" role="img"></svg>
        <p id="viewport-help" class="viewport-label">Top view. Select a sketch point, then use arrow keys to move it 1 mm (Shift: 0.5 in). Legend: solid = filled; through cut = dark with solid outline; pocket = hatched with dashed outline; grid = 0.5 in.</p>
      </div>
      <div class="bottom-bar"><span id="kernel-label">Kernel · ${escapeHtml(backend.id)}</span><span>Units · millimetres</span><span id="mesh-label">Mesh · —</span><span>Autosave · on</span></div>
    </main>
    <aside class="inspector" id="inspector" aria-label="Inspector" tabindex="-1">
      <div class="inspector-tabs" role="tablist" aria-label="Inspector sections">
        <button class="tab" role="tab" type="button" id="tab-part" aria-controls="panel" data-tab="part">PART</button>
        <button class="tab" role="tab" type="button" id="tab-edit" aria-controls="panel" data-tab="edit">EDIT</button>
        <button class="tab" role="tab" type="button" id="tab-print" aria-controls="panel" data-tab="print">PRINT CHECK</button>
      </div>
      <section id="panel" class="panel-section" role="tabpanel"></section>
      <div class="export-row"><button class="button secondary" type="button" id="export-stl">Export STL</button><button class="button secondary" type="button" id="export-3mf">Export 3MF</button></div>
    </aside>
  </div>
  <div id="status" class="visually-hidden" role="status" aria-live="polite"></div>
  <div id="alert" class="toast" role="alert" aria-live="assertive"></div>`;

  const $ = <T extends Element>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (element === null) throw new Error(`Missing modeler control: ${selector}`);
    return element;
  };

  const announce = (message: string): void => {
    const status = $<HTMLElement>("#status");
    status.textContent = "";
    status.textContent = message;
  };
  let alertTimer: ReturnType<typeof setTimeout> | undefined;
  const alertError = (message: string): void => {
    const element = $<HTMLElement>("#alert");
    element.textContent = message;
    element.classList.add("visible");
    clearTimeout(alertTimer);
    alertTimer = setTimeout(() => element.classList.remove("visible"), 6000);
  };

  const meshFor = (design: PartDesign): TriangleMesh => {
    if (meshCache?.design !== design) meshCache = { design, mesh: backend.buildMesh(design) };
    return meshCache.mesh;
  };

  /** Validates and builds geometry before recording an edit, so history only holds buildable parts. */
  const apply = (next: PartDesign, message?: string): boolean => {
    try {
      validatePartDesign(next);
      meshFor(next);
    } catch (error) {
      alertError(errorMessage(error, "This change would make the part invalid."));
      render();
      return false;
    }
    history.commit(next);
    render();
    queueAutosave();
    if (message !== undefined) announce(message);
    return true;
  };

  const design = (): PartDesign => history.design;
  const sketchById = (id: string): Sketch | undefined => design().sketches.find((sketch) => sketch.id === id);
  const featureById = (id: string): PartFeature | undefined => design().features.find((feature) => feature.id === id);

  const replaceFeature = (id: string, update: (feature: PartFeature) => PartFeature, message?: string): void => {
    apply({ ...design(), features: design().features.map((feature) => (feature.id === id ? update(feature) : feature)) }, message);
  };

  /** Solves the edited sketch; rejects edits whose constraints conflict. */
  const replaceSketch = (id: string, update: (sketch: Sketch) => Sketch, message?: string, pinned: readonly string[] = []): void => {
    const current = sketchById(id);
    if (current === undefined) return;
    let result;
    try {
      result = solveSketch(update(current), { pinned });
    } catch (error) {
      alertError(errorMessage(error, "This sketch edit is not valid."));
      render();
      return;
    }
    if (result.state === "inconsistent") {
      alertError(result.message);
      render();
      return;
    }
    sketchStatus = result.message;
    apply({ ...design(), sketches: design().sketches.map((sketch) => (sketch.id === id ? result.sketch : sketch)) }, message ?? `Sketch updated. ${result.message}`);
  };

  const nextId = (prefix: string): string => {
    const used = new Set<string>([
      ...design().sketches.flatMap((sketch) => [sketch.id, ...sketch.entities.map((entity) => entity.id), ...sketch.constraints.map((constraint) => constraint.id)]),
      ...design().features.map((feature) => feature.id),
    ]);
    let index = 1;
    while (used.has(`${prefix}-${index}`)) index += 1;
    return `${prefix}-${index}`;
  };

  function render(): void {
    const current = design();
    $<HTMLInputElement>("#part-name").value = current.name;
    $<HTMLButtonElement>("#undo").disabled = !history.canUndo;
    $<HTMLButtonElement>("#redo").disabled = !history.canRedo;
    let mesh: TriangleMesh | null = null;
    try {
      mesh = meshFor(current);
    } catch (error) {
      alertError(errorMessage(error, "The part could not be built."));
    }
    $<HTMLElement>("#mesh-label").textContent = mesh === null ? "Mesh · unavailable" : `Mesh · ${mesh.triangles.length.toLocaleString()} triangles`;
    renderHistory();
    renderViewport();
    for (const name of ["part", "edit", "print"] as const) {
      const button = $<HTMLButtonElement>(`#tab-${name}`);
      button.setAttribute("aria-selected", String(tab === name));
      button.classList.toggle("selected", tab === name);
      button.tabIndex = tab === name ? 0 : -1;
    }
    $<HTMLElement>("#panel").setAttribute("aria-labelledby", `tab-${tab}`);
    $<HTMLElement>("#panel").innerHTML = tab === "part" ? partPanel(mesh) : tab === "print" ? printPanel(mesh) : editPanel();
  }

  function renderHistory(): void {
    const current = design();
    const rows = [
      ...current.sketches.map((sketch) => ({ kind: "sketch" as const, id: sketch.id, icon: "▱", label: sketch.name, detail: `${sketch.entities.filter((entity) => entity.type !== "point").length} edges`, suppressed: false })),
      ...current.features.map((feature) => ({ kind: "feature" as const, id: feature.id, icon: featureIcons[feature.type], label: feature.name, detail: featureSummary(feature), suppressed: feature.suppressed === true })),
    ];
    $<HTMLElement>("#feature-list").innerHTML = rows.map((row) => {
      const selected = selection.kind === row.kind && selection.id === row.id;
      return `<li><button type="button" class="timeline-row feature-row ${selected ? "active" : ""} ${row.suppressed ? "suppressed" : ""}" data-action="select" data-kind="${row.kind}" data-id="${escapeHtml(row.id)}" aria-current="${selected ? "true" : "false"}"><span class="timeline-icon" aria-hidden="true">${row.icon}</span><span>${escapeHtml(row.label)}${row.suppressed ? " (suppressed)" : ""}</span><span class="timeline-value">${escapeHtml(row.detail)}</span></button></li>`;
    }).join("");
  }

  function renderViewport(): void {
    const svg = $<SVGSVGElement>("#part-view");
    let evaluated;
    try {
      evaluated = evaluatePart(design());
    } catch {
      svg.innerHTML = "";
      svg.setAttribute("aria-label", "Part preview unavailable: fix the highlighted error.");
      return;
    }
    const allPoints = evaluated.footprint.flat();
    const minX = Math.min(...allPoints.map((p) => p.x)) * MM;
    const maxX = Math.max(...allPoints.map((p) => p.x)) * MM;
    const minY = Math.min(...allPoints.map((p) => p.y)) * MM;
    const maxY = Math.max(...allPoints.map((p) => p.y)) * MM;
    const width = maxX - minX;
    const height = maxY - minY;
    const margin = Math.max(width, height) * (0.18 / zoom) + 6;
    svg.setAttribute("viewBox", `${minX - margin} ${-maxY - margin} ${width + 2 * margin} ${height + 2 * margin}`);
    const path = (loops: readonly (readonly { x: number; y: number }[])[]): string =>
      loops.map((loop) => `M${loop.map((p) => `${(p.x * MM).toFixed(4)} ${(-p.y * MM).toFixed(4)}`).join("L")}Z`).join("");
    const pitch = vexHalfInchPitch_m * MM;
    const stroke = Math.max(width, height) / 400;
    const cuts = evaluated.operations.filter((operation) => operation.kind === "subtract").map((operation) => {
      const blind = operation.z0_m > 0;
      return `<path d="${path(operation.loops)}" fill-rule="evenodd" class="${blind ? "cut-blind" : "cut-through"}" stroke-width="${stroke}"/>`;
    }).join("");
    let overlay = "";
    if (selection.kind === "sketch") {
      const sketch = sketchById(selection.id);
      if (sketch !== undefined) overlay = sketchOverlay(sketch, stroke);
    }
    const dims = `<text x="${(minX + maxX) / 2}" y="${-minY + margin * 0.55}" text-anchor="middle" class="dimension" font-size="${Math.max(width, height) / 30}">${fmt(width / MM)} mm</text><text x="${minX - margin * 0.45}" y="${-(minY + maxY) / 2}" text-anchor="middle" class="dimension" font-size="${Math.max(width, height) / 30}" transform="rotate(-90 ${minX - margin * 0.45} ${-(minY + maxY) / 2})">${fmt(height / MM)} mm</text>`;
    svg.innerHTML = `<defs><pattern id="grid" width="${pitch}" height="${pitch}" patternUnits="userSpaceOnUse" x="0" y="0"><path d="M ${pitch} 0 L 0 0 0 ${pitch}" fill="none" class="grid-line" stroke-width="${stroke / 2}"/></pattern><pattern id="hatch" width="${pitch / 4}" height="${pitch / 4}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${pitch / 4}" class="hatch-line" stroke-width="${stroke}"/></pattern></defs>${showGrid ? `<rect x="${minX - margin}" y="${-maxY - margin}" width="${width + 2 * margin}" height="${height + 2 * margin}" fill="url(#grid)"/>` : ""}<path d="${path(evaluated.footprint)}" fill-rule="evenodd" class="solid" stroke-width="${stroke}"/>${cuts}${overlay}${dims}`;
    const holeCount = evaluated.operations.reduce((sum, operation) => sum + operation.circles.length, 0);
    svg.setAttribute("aria-label", `Top view: ${fmt(width / MM)} by ${fmt(height / MM)} millimetres, ${evaluated.operations.length} operations, ${holeCount} holes${selectedPoint === null ? "" : `, point ${selectedPoint} selected`}.`);
  }

  function sketchOverlay(sketch: Sketch, stroke: number): string {
    const points = new Map(sketch.entities.flatMap((entity) => (entity.type === "point" ? [[entity.id, entity] as const] : [])));
    const at = (id: string) => points.get(id);
    const size = stroke * 6;
    const parts: string[] = [];
    for (const entity of sketch.entities) {
      if (entity.type === "line") {
        const a = at(entity.start), b = at(entity.end);
        if (a && b) parts.push(`<line x1="${a.x_m * MM}" y1="${-a.y_m * MM}" x2="${b.x_m * MM}" y2="${-b.y_m * MM}" class="sketch-edge" stroke-width="${stroke * 1.5}"/>`);
      } else if (entity.type === "arc") {
        const c = at(entity.center), s = at(entity.start), e = at(entity.end);
        if (c && s && e) {
          const r = Math.hypot(s.x_m - c.x_m, s.y_m - c.y_m) * MM;
          const sweep = (Math.atan2(e.y_m - c.y_m, e.x_m - c.x_m) - Math.atan2(s.y_m - c.y_m, s.x_m - c.x_m) + 2 * Math.PI) % (2 * Math.PI);
          parts.push(`<path d="M${s.x_m * MM} ${-s.y_m * MM}A${r} ${r} 0 ${sweep > Math.PI ? 1 : 0} 0 ${e.x_m * MM} ${-e.y_m * MM}" fill="none" class="sketch-edge" stroke-width="${stroke * 1.5}"/>`);
        }
      } else if (entity.type === "circle") {
        const c = at(entity.center);
        if (c) parts.push(`<circle cx="${c.x_m * MM}" cy="${-c.y_m * MM}" r="${entity.radius_m * MM}" fill="none" class="sketch-edge" stroke-width="${stroke * 1.5}"/>`);
      }
    }
    for (const point of points.values()) {
      const selected = point.id === selectedPoint;
      parts.push(`<rect data-action="select-point" data-id="${escapeHtml(point.id)}" x="${point.x_m * MM - size / 2}" y="${-point.y_m * MM - size / 2}" width="${size}" height="${size}" class="sketch-point ${selected ? "selected" : ""}" stroke-width="${stroke}"><title>Point ${escapeHtml(point.id)}</title></rect>`);
      if (selected) parts.push(`<circle cx="${point.x_m * MM}" cy="${-point.y_m * MM}" r="${size * 1.3}" fill="none" class="sketch-point-ring" stroke-width="${stroke}"/>`);
    }
    return parts.join("");
  }

  function partPanel(mesh: TriangleMesh | null): string {
    const current = design();
    const base = illustrativeMaterials.find((material) => material.id === current.materialId) ?? illustrativeMaterials[0]!;
    const material = resolveMaterial(current, base);
    let metrics = `<p class="helper-card">Mass properties are unavailable until the part builds.</p>`;
    if (mesh !== null) {
      const properties = meshMassProperties(mesh, material.density_kg_m3);
      metrics = `<dl class="metric-grid"><div class="metric"><dt>Mass</dt><dd id="mass">${(properties.mass_kg * 1000).toFixed(2)} g</dd></div><div class="metric"><dt>Volume</dt><dd id="volume">${(properties.volume_m3 * 1e6).toFixed(3)} cm³</dd></div><div class="metric"><dt>Centre of mass</dt><dd id="com">${fmt(properties.centerOfMass_m.x)}, ${fmt(properties.centerOfMass_m.y)}, ${fmt(properties.centerOfMass_m.z)} mm</dd></div><div class="metric"><dt>I<sub>zz</sub></dt><dd>${(properties.inertia_kg_m2.zz * 1e6).toFixed(3)} kg·mm²</dd></div></dl>${damageSummary(current, base)}`;
    }
    return `<div class="section-heading"><div><h2>Part properties</h2><p>Parametric part · ${current.features.length} features</p></div></div>
      <label class="field"><span>Part name</span><input data-edit="part-name" value="${escapeHtml(current.name)}" /></label>
      <label class="field"><span>Manufacturing</span><select data-edit="manufacturing"><option value="3d-print" ${current.manufacturing === "3d-print" ? "selected" : ""}>3D print (not legal on V5RC robots, R18)</option><option value="sheet-plastic" ${current.manufacturing === "sheet-plastic" ? "selected" : ""}>Cut plastic sheet (V5RC R24)</option></select></label>
      ${current.manufacturing === "sheet-plastic" ? `<p class="helper-card">V5RC R24: one flat piece up to 0.070 in (1.78 mm) thick that fits 4 × 8 in, in a listed plastic${material.r24PlasticType === undefined ? ". The selected material is not on the R24 list; choose nylon or another listed plastic." : ` (${escapeHtml(material.r24PlasticType)}).`} The robot builder counts it toward the 12-piece limit.</p>` : `<p class="helper-card">V5RC R18 prohibits 3D printed Robot parts. Printed parts can be used in practice mode only.</p>`}
      <h3 class="field-group-title">MATERIAL <span>DATA-DRIVEN</span></h3>
      <label class="field"><span>Preset</span><select data-edit="material">${illustrativeMaterials.map((entry) => `<option value="${escapeHtml(entry.id)}" ${entry.id === current.materialId ? "selected" : ""}>${escapeHtml(entry.name)}</option>`).join("")}</select></label>
      <div class="field-grid">
        ${numberField("Density", "kg/m³", material.density_kg_m3, `data-edit="material-override" data-field="density_kg_m3" data-scale="1"`, "1")}
        ${numberField("Yield strength", "MPa", material.yieldStrength_Pa / 1e6, `data-edit="material-override" data-field="yieldStrength_Pa" data-scale="1000000"`, "0.1")}
        ${numberField("Tensile strength", "MPa", material.ultimateTensileStrength_Pa / 1e6, `data-edit="material-override" data-field="ultimateTensileStrength_Pa" data-scale="1000000"`, "0.1")}
        ${numberField("Shear strength", "MPa", material.ultimateShearStrength_Pa / 1e6, `data-edit="material-override" data-field="ultimateShearStrength_Pa" data-scale="1000000"`, "0.1")}
      </div>
      <p class="helper-card">${escapeHtml(material.calibrationStatus.toUpperCase())} material data. These strengths feed the damage model; replace them with measured values for your printer and settings.</p>
      <h3 class="field-group-title">PHYSICAL PROPERTIES <span>CALCULATED</span></h3>
      ${metrics}`;
  }

  function printPanel(mesh: TriangleMesh | null): string {
    let results = `<p class="helper-card">Print checks run once the part builds.</p>`;
    if (mesh !== null) {
      const report = checkPartPrintability(design(), mesh, printOptions);
      const symbol = { pass: "✓", warning: "!", fail: "×", "not-analyzed": "·" } as const;
      const word = { pass: "Pass", warning: "Warning", fail: "Fail", "not-analyzed": "Not analysed" } as const;
      results = `<ul class="print-results" aria-label="Print check results">${report.checks.map((check) => `<li class="check-row ${check.state}"><span aria-hidden="true">${symbol[check.state]}</span><div><b>${word[check.state]}: ${escapeHtml(check.id.split(":")[0]!.replaceAll("-", " "))}</b><small>${escapeHtml(check.message)}</small></div></li>`).join("")}</ul>`;
    }
    const fastener = printOptions.fastener;
    return `<div class="section-heading"><div><h2>Print check</h2><p>Adjustable, illustrative thresholds</p></div></div>
      <div class="field-grid">
        ${numberField("Minimum wall", "mm", printOptions.minimumWallThickness_m * MM, `data-edit="print" data-field="minimumWallThickness_m" data-scale="0.001"`, "0.1")}
        ${numberField("Minimum web", "mm", printOptions.minimumWeb_m * MM, `data-edit="print" data-field="minimumWeb_m" data-scale="0.001"`, "0.1")}
        ${numberField("Max overhang", "degrees", (printOptions.maxOverhangAngle_rad * 180) / Math.PI, `data-edit="print" data-field="maxOverhangAngle_rad" data-scale="${Math.PI / 180}"`, "1")}
        <label class="field"><span>Print orientation</span><select data-edit="print-orientation">${(["flat", "side", "end"] as const).map((value) => `<option value="${value}" ${printOptions.orientation === value ? "selected" : ""}>${{ flat: "Flat (Z up)", side: "On side (Y up)", end: "On end (X up)" }[value]}</option>`).join("")}</select></label>
      </div>
      ${results}
      <p class="muted-note">Screw: ${escapeHtml(fastener.name)}, thread ${fmt(fastener.threadMajorDiameter_m)} mm (${escapeHtml(fastener.calibrationStatus)}); clearance ${fmt(fastener.clearanceDiameter_m)} mm (${escapeHtml(fastener.clearanceStatus)}). Printer, slicer, and material settings still matter.</p>`;
  }

  function editPanel(): string {
    if (selection.kind === "part") {
      return `<div class="section-heading"><div><h2>Edit</h2><p>Select a sketch or feature in the history list</p></div></div><p class="helper-card">Use the ADD buttons to create sketches and features. Each edit is checked, can be undone, and is saved automatically.</p>`;
    }
    if (selection.kind === "sketch") {
      const sketch = sketchById(selection.id);
      return sketch === undefined ? "" : sketchPanel(sketch);
    }
    const feature = featureById(selection.id);
    return feature === undefined ? "" : featurePanel(feature);
  }

  function featurePanel(feature: PartFeature): string {
    const d = `data-edit="feature" data-id="${escapeHtml(feature.id)}"`;
    const sketchSelect = (value: string) => `<label class="field"><span>Sketch</span><select ${d} data-field="sketchId">${design().sketches.map((sketch) => `<option value="${escapeHtml(sketch.id)}" ${sketch.id === value ? "selected" : ""}>${escapeHtml(sketch.name)}</option>`).join("")}</select></label>`;
    const depthFields = (depth: FeatureDepth) => `<label class="field"><span>Depth</span><select ${d} data-field="depth.kind"><option value="through" ${depth.kind === "through" ? "selected" : ""}>Through all</option><option value="blind" ${depth.kind === "blind" ? "selected" : ""}>Pocket (blind) from top</option></select></label>${depth.kind === "blind" ? numberField("Pocket depth", "mm", depth.depth_m * MM, `${d} data-field="depth.depth_m" data-scale="0.001"`, "0.1") : ""}`;
    let body = "";
    switch (feature.type) {
      case "extrude":
        body = `${sketchSelect(feature.sketchId)}${numberField("Depth", "mm", feature.depth_m * MM, `${d} data-field="depth_m" data-scale="0.001"`, "0.1")}`;
        break;
      case "cut":
        body = `${sketchSelect(feature.sketchId)}${depthFields(feature.depth)}`;
        break;
      case "hole":
        body = `<div class="field-grid">${numberField("Centre X", "mm", feature.x_m * MM, `${d} data-field="x_m" data-scale="0.001"`, "0.1", true)}${numberField("Centre Y", "mm", feature.y_m * MM, `${d} data-field="y_m" data-scale="0.001"`, "0.1", true)}</div>${numberField("Diameter", "mm", feature.diameter_m * MM, `${d} data-field="diameter_m" data-scale="0.001"`, "0.05")}${depthFields(feature.depth)}`;
        break;
      case "holePattern":
        body = `<div class="field-grid">${numberField("Columns", "count", feature.columns, `${d} data-field="columns" data-scale="1" data-integer="true"`, "1")}${numberField("Rows", "count", feature.rows, `${d} data-field="rows" data-scale="1" data-integer="true"`, "1")}${numberField("Pitch X", "mm", feature.pitchX_m * MM, `${d} data-field="pitchX_m" data-scale="0.001"`, "0.1")}${numberField("Pitch Y", "mm", feature.pitchY_m * MM, `${d} data-field="pitchY_m" data-scale="0.001"`, "0.1")}${numberField("Offset X", "mm", feature.offsetX_m * MM, `${d} data-field="offsetX_m" data-scale="0.001"`, "0.1", true)}${numberField("Offset Y", "mm", feature.offsetY_m * MM, `${d} data-field="offsetY_m" data-scale="0.001"`, "0.1", true)}</div>${numberField("Hole diameter", "mm", feature.holeDiameter_m * MM, `${d} data-field="holeDiameter_m" data-scale="0.001"`, "0.05")}<button class="button secondary full" type="button" data-action="vex-pitch" data-id="${escapeHtml(feature.id)}">Use 0.5 in (12.7 mm) pitch</button>${depthFields(feature.depth)}`;
        break;
      case "fillet": {
        const sketch = sketchById(feature.sketchId);
        const points = sketch?.entities.filter((entity) => entity.type === "point") ?? [];
        body = `${sketchSelect(feature.sketchId)}${numberField("Radius", "mm", feature.radius_m * MM, `${d} data-field="radius_m" data-scale="0.001"`, "0.1")}<fieldset class="field"><legend>Corners to round</legend>${points.map((point) => `<label class="check-option"><input type="checkbox" data-edit="fillet-point" data-id="${escapeHtml(feature.id)}" value="${escapeHtml(point.id)}" ${feature.points.includes(point.id) ? "checked" : ""}/> ${escapeHtml(point.id)}</label>`).join("")}</fieldset>`;
        break;
      }
    }
    return `<div class="section-heading"><div><h2>${featureLabels[feature.type]}</h2><p>${escapeHtml(featureSummary(feature))}</p></div><button class="danger-quiet" type="button" data-action="delete-feature" data-id="${escapeHtml(feature.id)}">Delete</button></div>
      <label class="field"><span>Name</span><input ${d} data-field="name" value="${escapeHtml(feature.name)}" /></label>
      ${body}
      <label class="check-option"><input type="checkbox" ${d} data-field="suppressed" ${feature.suppressed === true ? "checked" : ""}/> Suppress (keep but do not build)</label>
      <div class="field-grid"><button class="button secondary" type="button" data-action="move-feature" data-direction="-1" data-id="${escapeHtml(feature.id)}">Move earlier</button><button class="button secondary" type="button" data-action="move-feature" data-direction="1" data-id="${escapeHtml(feature.id)}">Move later</button></div>`;
  }

  function sketchPanel(sketch: Sketch): string {
    const s = escapeHtml(sketch.id);
    const points = sketch.entities.filter((entity) => entity.type === "point");
    const pointOptions = (value?: string) => points.map((point) => `<option value="${escapeHtml(point.id)}" ${point.id === value ? "selected" : ""}>${escapeHtml(point.id)}</option>`).join("");
    const entityRows = sketch.entities.map((entity) => {
      const e = `data-edit="entity" data-sketch="${s}" data-id="${escapeHtml(entity.id)}"`;
      let fields = "";
      switch (entity.type) {
        case "point":
          fields = `${numberField("X", "mm", entity.x_m * MM, `${e} data-field="x_m" data-scale="0.001"`, "0.1", true)}${numberField("Y", "mm", entity.y_m * MM, `${e} data-field="y_m" data-scale="0.001"`, "0.1", true)}`;
          break;
        case "line":
          fields = `<label class="field"><span>Start</span><select ${e} data-field="start">${pointOptions(entity.start)}</select></label><label class="field"><span>End</span><select ${e} data-field="end">${pointOptions(entity.end)}</select></label>`;
          break;
        case "arc":
          fields = `<label class="field"><span>Centre</span><select ${e} data-field="center">${pointOptions(entity.center)}</select></label><label class="field"><span>Start (counter-clockwise)</span><select ${e} data-field="start">${pointOptions(entity.start)}</select></label><label class="field"><span>End</span><select ${e} data-field="end">${pointOptions(entity.end)}</select></label>`;
          break;
        case "circle":
          fields = `<label class="field"><span>Centre</span><select ${e} data-field="center">${pointOptions(entity.center)}</select></label>${numberField("Radius", "mm", entity.radius_m * MM, `${e} data-field="radius_m" data-scale="0.001"`, "0.05")}`;
          break;
      }
      const selectButton = entity.type === "point" ? `<button type="button" class="button secondary compact" data-action="select-point" data-id="${escapeHtml(entity.id)}" aria-pressed="${entity.id === selectedPoint}">${entity.id === selectedPoint ? "Selected" : "Select"}</button>` : "";
      return `<li class="entity-row"><div class="entity-head"><b>${entity.type} ${escapeHtml(entity.id)}</b>${selectButton}<button type="button" class="danger-quiet" data-action="delete-entity" data-sketch="${s}" data-id="${escapeHtml(entity.id)}" aria-label="Delete ${entity.type} ${escapeHtml(entity.id)}">Delete</button></div><div class="field-grid">${fields}</div></li>`;
    }).join("");
    const constraintRows = sketch.constraints.map((constraint) => {
      const refs = constraintRefs(constraint).join(", ");
      const value = "value_m" in constraint ? numberField("Value", "mm", constraint.value_m * MM, `data-edit="constraint" data-sketch="${s}" data-id="${escapeHtml(constraint.id)}" data-field="value_m" data-scale="0.001"`, "0.1") : "";
      return `<li class="entity-row"><div class="entity-head"><b>${constraintLabels[constraint.type]}</b><span class="muted-note">${escapeHtml(refs)}</span><button type="button" class="danger-quiet" data-action="delete-constraint" data-sketch="${s}" data-id="${escapeHtml(constraint.id)}" aria-label="Delete constraint ${escapeHtml(constraint.id)}">Delete</button></div>${value}</li>`;
    }).join("");
    const refOptions = sketch.entities.map((entity) => `<option value="${escapeHtml(entity.id)}">${entity.type} ${escapeHtml(entity.id)}</option>`).join("");
    return `<div class="section-heading"><div><h2>Sketch</h2><p>XY plane · lengths in mm</p></div><button class="danger-quiet" type="button" data-action="delete-sketch" data-id="${s}">Delete sketch</button></div>
      <label class="field"><span>Name</span><input data-edit="sketch-name" data-sketch="${s}" value="${escapeHtml(sketch.name)}" /></label>
      <p class="helper-card" id="solver-status">${escapeHtml(sketchStatus || "Edits are solved automatically. Conflicting constraints are rejected.")}</p>
      <div class="button-grid" role="group" aria-label="Add sketch geometry">
        <button class="button secondary" type="button" data-action="sketch-add" data-type="point" data-sketch="${s}">+ Point</button>
        <button class="button secondary" type="button" data-action="sketch-add" data-type="line" data-sketch="${s}">+ Line</button>
        <button class="button secondary" type="button" data-action="sketch-add" data-type="arc" data-sketch="${s}">+ Arc</button>
        <button class="button secondary" type="button" data-action="sketch-add" data-type="circle" data-sketch="${s}">+ Circle</button>
        <button class="button secondary" type="button" data-action="sketch-add" data-type="rectangle" data-sketch="${s}">+ Rectangle</button>
      </div>
      <h3 class="field-group-title">GEOMETRY <span>${sketch.entities.length}</span></h3>
      <ul class="entity-list">${entityRows}</ul>
      <h3 class="field-group-title">CONSTRAINTS <span>${sketch.constraints.length}</span></h3>
      <ul class="entity-list">${constraintRows}</ul>
      <fieldset class="add-constraint"><legend>Add constraint</legend>
        <label class="field"><span>Type</span><select id="constraint-type">${Object.entries(constraintLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
        <div class="field-grid"><label class="field"><span>First item (a)</span><select id="constraint-a">${refOptions}</select></label><label class="field"><span>Second item (b)</span><select id="constraint-b"><option value="">(none)</option>${refOptions}</select></label></div>
        ${numberField("Value", "mm", 10, `id="constraint-value"`, "0.1")}
        <button class="button primary full" type="button" data-action="add-constraint" data-sketch="${s}">Add constraint</button>
      </fieldset>`;
  }

  // ---------- Event handling (delegated) ----------
  root.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLElement | SVGElement>("[data-action], button[id], [data-tab]");
    if (target === null) return;
    const data = (target as HTMLElement).dataset;
    if (data.tab !== undefined) {
      tab = data.tab as Tab;
      render();
      $<HTMLElement>(`#tab-${tab}`).focus();
      return;
    }
    switch (data.action) {
      case "select":
        selection = data.kind === "sketch" ? { kind: "sketch", id: data.id! } : { kind: "feature", id: data.id! };
        selectedPoint = null;
        sketchStatus = "";
        tab = "edit";
        render();
        announce(`Editing ${data.kind} ${data.id}.`);
        return;
      case "select-point":
        selectedPoint = data.id ?? null;
        render();
        announce(`Point ${data.id} selected. Focus the model view and use arrow keys to move it.`);
        return;
      case "add":
        addFeature(data.type!);
        return;
      case "delete-feature": {
        const id = data.id!;
        selection = { kind: "part" };
        apply({ ...design(), features: design().features.filter((feature) => feature.id !== id) }, `Deleted ${id}.`);
        return;
      }
      case "move-feature": {
        const features = [...design().features];
        const index = features.findIndex((feature) => feature.id === data.id);
        const target = index + Number(data.direction);
        if (index < 0 || target < 0 || target >= features.length) return;
        [features[index], features[target]] = [features[target]!, features[index]!];
        apply({ ...design(), features }, `Moved ${data.id} to position ${target + 1}.`);
        return;
      }
      case "vex-pitch":
        replaceFeature(data.id!, (feature) => (feature.type === "holePattern" ? { ...feature, pitchX_m: vexHalfInchPitch_m, pitchY_m: vexHalfInchPitch_m } : feature), "Pitch set to 0.5 in.");
        return;
      case "delete-sketch": {
        const id = data.id!;
        const users = design().features.filter((feature) => "sketchId" in feature && feature.sketchId === id);
        if (users.length > 0) {
          alertError(`Sketch is used by ${users.map((feature) => feature.name).join(", ")}. Delete or re-point those features first.`);
          return;
        }
        selection = { kind: "part" };
        apply({ ...design(), sketches: design().sketches.filter((sketch) => sketch.id !== id) }, "Sketch deleted.");
        return;
      }
      case "sketch-add":
        addSketchGeometry(data.sketch!, data.type!);
        return;
      case "delete-entity":
        replaceSketch(data.sketch!, (sketch) => removeEntity(sketch, data.id!), `Deleted ${data.id}.`);
        if (selectedPoint === data.id) selectedPoint = null;
        return;
      case "delete-constraint":
        replaceSketch(data.sketch!, (sketch) => ({ ...sketch, constraints: sketch.constraints.filter((constraint) => constraint.id !== data.id) }), "Constraint deleted.");
        return;
      case "add-constraint":
        addConstraint(data.sketch!);
        return;
    }
    switch (target.id) {
      case "undo": undo(); return;
      case "redo": redo(); return;
      case "zoom-in": zoom = Math.min(zoom * 1.25, 4); renderViewport(); return;
      case "zoom-out": zoom = Math.max(zoom / 1.25, 0.5); renderViewport(); return;
      case "zoom-reset": zoom = 1; renderViewport(); return;
      case "grid-toggle":
        showGrid = !showGrid;
        target.setAttribute("aria-pressed", String(showGrid));
        renderViewport();
        return;
      case "open-file": void openFile(); return;
      case "save-file": void runFileAction(saveFile); return;
      case "export-stl": void runFileAction(exportStl); return;
      case "export-3mf": void runFileAction(export3mfFile); return;
      case "import-simulator": importInSimulator(); return;
    }
  });

  root.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement | HTMLSelectElement;
    const data = input.dataset;
    if (input.id === "part-name") {
      const name = input.value.trim();
      if (name) apply({ ...design(), name }, "Part renamed.");
      return;
    }
    if (data.edit === undefined) return;
    const numeric = (): number | null => {
      const value = Number(input.value) * Number(data.scale ?? "1");
      if (!Number.isFinite(value)) {
        alertError(`${input.labels?.[0]?.textContent?.trim() ?? "Value"} must be a number.`);
        render();
        return null;
      }
      if (data.integer === "true" && !Number.isInteger(value)) {
        alertError("Enter a whole number.");
        render();
        return null;
      }
      return value;
    };
    switch (data.edit) {
      case "part-name": {
        const name = input.value.trim();
        if (name) apply({ ...design(), name }, "Part renamed.");
        return;
      }
      case "manufacturing":
        apply({ ...design(), manufacturing: input.value as PartDesign["manufacturing"] }, `Manufacturing set to ${input.value}.`);
        return;
      case "material":
        apply({ ...design(), materialId: input.value, materialOverrides: undefined }, "Material preset changed.");
        return;
      case "material-override": {
        const value = numeric();
        if (value === null) return;
        apply({ ...design(), materialOverrides: { ...design().materialOverrides, [data.field!]: value } }, "Material value updated.");
        return;
      }
      case "print": {
        const value = numeric();
        if (value === null) return;
        printOptions = { ...printOptions, [data.field!]: value };
        try {
          render();
          announce("Print check updated.");
        } catch (error) {
          alertError(errorMessage(error, "Invalid print setting."));
          printOptions = defaultPrintCheckOptions();
          render();
        }
        return;
      }
      case "print-orientation":
        printOptions = { ...printOptions, orientation: input.value as PrintOrientation };
        render();
        announce(`Print orientation: ${input.value}.`);
        return;
      case "feature": {
        const field = data.field!;
        replaceFeature(data.id!, (feature) => {
          if (field === "suppressed") return { ...feature, suppressed: (input as HTMLInputElement).checked };
          if (field === "name") return { ...feature, name: input.value.trim() || feature.name };
          if (field === "sketchId") return { ...feature, sketchId: input.value } as PartFeature;
          if (field === "depth.kind" && "depth" in feature) {
            const top = evaluatePart(design()).top_m;
            return { ...feature, depth: input.value === "blind" ? { kind: "blind", depth_m: top / 2 } : throughDepth } as PartFeature;
          }
          const value = numeric();
          if (value === null) return feature;
          if (field === "depth.depth_m" && "depth" in feature) return { ...feature, depth: { kind: "blind", depth_m: value } } as PartFeature;
          return { ...feature, [field]: value } as PartFeature;
        }, "Feature updated.");
        return;
      }
      case "fillet-point": {
        const checked = (input as HTMLInputElement).checked;
        replaceFeature(data.id!, (feature) => feature.type !== "fillet" ? feature : {
          ...feature,
          points: checked ? [...feature.points, input.value] : feature.points.filter((point) => point !== input.value),
        }, checked ? `Corner ${input.value} rounded.` : `Corner ${input.value} no longer rounded.`);
        return;
      }
      case "sketch-name": {
        const name = input.value.trim();
        if (!name) return;
        apply({ ...design(), sketches: design().sketches.map((sketch) => (sketch.id === data.sketch ? { ...sketch, name } : sketch)) }, "Sketch renamed.");
        return;
      }
      case "entity": {
        const field = data.field!;
        const isNumber = field === "x_m" || field === "y_m" || field === "radius_m";
        const value = isNumber ? numeric() : input.value;
        if (value === null) return;
        replaceSketch(data.sketch!, (sketch) => ({
          ...sketch,
          entities: sketch.entities.map((entity) => (entity.id === data.id ? { ...entity, [field]: value } as SketchEntity : entity)),
        }), undefined, field === "x_m" || field === "y_m" ? [data.id!] : []);
        return;
      }
      case "constraint": {
        const value = numeric();
        if (value === null) return;
        replaceSketch(data.sketch!, (sketch) => ({
          ...sketch,
          constraints: sketch.constraints.map((constraint) => (constraint.id === data.id ? { ...constraint, value_m: value } as SketchConstraint : constraint)),
        }));
        return;
      }
    }
  });

  root.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      const editingText = event.target instanceof HTMLInputElement && event.target.type === "text";
      if (editingText) return;
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === "y") {
        event.preventDefault();
        redo();
      }
      return;
    }
    if (event.target === $<HTMLElement>("#viewport") && selectedPoint !== null && selection.kind === "sketch") {
      const step = event.shiftKey ? vexHalfInchPitch_m : NUDGE_M;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
      if (delta === undefined) return;
      event.preventDefault();
      const pointId = selectedPoint;
      replaceSketch(selection.id, (sketch) => ({
        ...sketch,
        entities: sketch.entities.map((entity) => (entity.id === pointId && entity.type === "point" ? { ...entity, x_m: entity.x_m + delta[0]!, y_m: entity.y_m + delta[1]! } : entity)),
      }), `Moved ${pointId} ${event.key.replace("Arrow", "").toLowerCase()} by ${fmt(step)} mm.`, [pointId]);
      $<HTMLElement>("#viewport").focus();
    }
    // Tablist arrow-key navigation (WAI-ARIA tabs pattern).
    if ((event.target as Element).getAttribute("role") === "tab" && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      const order: Tab[] = ["part", "edit", "print"];
      tab = order[(order.indexOf(tab) + (event.key === "ArrowRight" ? 1 : order.length - 1)) % order.length]!;
      render();
      $<HTMLElement>(`#tab-${tab}`).focus();
    }
  });

  function undo(): void {
    if (history.undo()) {
      afterHistoryMove("Undone.");
    }
  }

  function redo(): void {
    if (history.redo()) {
      afterHistoryMove("Redone.");
    }
  }

  function afterHistoryMove(message: string): void {
    if (selection.kind === "feature" && featureById(selection.id) === undefined) selection = { kind: "part" };
    if (selection.kind === "sketch" && sketchById(selection.id) === undefined) selection = { kind: "part" };
    render();
    queueAutosave();
    announce(message);
  }

  function addFeature(type: string): void {
    const current = design();
    const top = (() => {
      try {
        return evaluatePart(current).top_m;
      } catch {
        return modelerDefaults.defaultPlate.thickness_m;
      }
    })();
    const baseSketch = current.sketches[0]?.id;
    let sketches = current.sketches;
    let feature: PartFeature | null = null;
    const newSketch = (name: string, size_m: number): string => {
      const id = nextId("sketch");
      sketches = [...sketches, rectangleSketch(id, name, size_m, size_m)];
      return id;
    };
    switch (type) {
      case "sketch": {
        const id = newSketch("Sketch", 0.02);
        selection = { kind: "sketch", id };
        tab = "edit";
        apply({ ...current, sketches }, "Sketch added. Add an extrude or cut that uses it.");
        return;
      }
      case "extrude":
        feature = { id: nextId("extrude"), name: "Extrude", type: "extrude", sketchId: newSketch("Boss sketch", 0.0127), depth_m: top * 2 };
        break;
      case "cut":
        feature = { id: nextId("cut"), name: "Cut", type: "cut", sketchId: newSketch("Cut sketch", 0.01), depth: throughDepth };
        break;
      case "hole":
        feature = { id: nextId("hole"), name: "Hole", type: "hole", x_m: 0, y_m: 0, diameter_m: modelerDefaults.defaultHoleDiameter_m, depth: throughDepth };
        break;
      case "holePattern":
        feature = makeVexHalfInchPattern(nextId("hole-pattern"), 3, 1, printOptions.fastener.clearanceDiameter_m);
        break;
      case "fillet": {
        const firstPoint = current.sketches[0]?.entities.find((entity) => entity.type === "point")?.id;
        if (baseSketch === undefined || firstPoint === undefined) {
          alertError("Add a sketch with corners before adding a fillet.");
          return;
        }
        feature = { id: nextId("fillet"), name: "Corner fillet", type: "fillet", sketchId: baseSketch, points: [firstPoint], radius_m: 0.002 };
        break;
      }
    }
    if (feature === null) return;
    const added = feature;
    if (apply({ ...current, sketches, features: [...current.features, added] }, `${featureLabels[added.type]} added.`)) {
      selection = { kind: "feature", id: added.id };
      tab = "edit";
      render();
    }
  }

  function addSketchGeometry(sketchId: string, type: string): void {
    const sketch = sketchById(sketchId);
    if (sketch === undefined) return;
    const points = sketch.entities.filter((entity) => entity.type === "point");
    const last = points.at(-1);
    const origin = last === undefined ? { x_m: 0, y_m: 0 } : { x_m: last.x_m, y_m: last.y_m };
    const id = (prefix: string) => nextId(`${sketchId}.${prefix}`);
    let entities: SketchEntity[] = [];
    let constraints: SketchConstraint[] = [];
    switch (type) {
      case "point":
        entities = [{ id: id("p"), type: "point", x_m: origin.x_m + 0.005, y_m: origin.y_m }];
        break;
      case "line": {
        const a = id("p");
        const b = `${a}b`;
        entities = [
          { id: a, type: "point", x_m: origin.x_m, y_m: origin.y_m + 0.005 },
          { id: b, type: "point", x_m: origin.x_m + 0.01, y_m: origin.y_m + 0.005 },
          { id: id("line"), type: "line", start: a, end: b },
        ];
        break;
      }
      case "arc": {
        const c = id("p");
        entities = [
          { id: c, type: "point", x_m: 0, y_m: 0 },
          { id: `${c}s`, type: "point", x_m: 0.005, y_m: 0 },
          { id: `${c}e`, type: "point", x_m: 0, y_m: 0.005 },
          { id: id("arc"), type: "arc", center: c, start: `${c}s`, end: `${c}e` },
        ];
        break;
      }
      case "circle": {
        const c = id("p");
        entities = [{ id: c, type: "point", x_m: 0, y_m: 0 }, { id: id("circle"), type: "circle", center: c, radius_m: 0.0025 }];
        break;
      }
      case "rectangle": {
        const rect = rectangleSketch(id("rect"), "", 0.01, 0.01);
        entities = [...rect.entities];
        constraints = [...rect.constraints];
        break;
      }
    }
    replaceSketch(sketchId, (current) => ({ ...current, entities: [...current.entities, ...entities], constraints: [...current.constraints, ...constraints] }), `Added ${type}. Connect edges into closed shapes before using the sketch.`);
  }

  function addConstraint(sketchId: string): void {
    const type = $<HTMLSelectElement>("#constraint-type").value as SketchConstraint["type"];
    const a = $<HTMLSelectElement>("#constraint-a").value;
    const b = $<HTMLSelectElement>("#constraint-b").value;
    const value_m = Number($<HTMLInputElement>("#constraint-value").value) / MM;
    const sketch = sketchById(sketchId);
    if (sketch === undefined) return;
    const id = nextId(`${sketchId}.c`);
    let constraint: SketchConstraint;
    const needB = (): boolean => {
      if (b) return true;
      alertError(`${constraintLabels[type]} needs a second item (b).`);
      return false;
    };
    switch (type) {
      case "fixed": constraint = { id, type, point: a }; break;
      case "horizontal":
      case "vertical": constraint = { id, type, line: a }; break;
      case "radius": constraint = { id, type, entity: a, value_m }; break;
      case "coincident":
      case "equalLength":
        if (!needB()) return;
        constraint = { id, type, a, b };
        break;
      default:
        if (!needB()) return;
        constraint = { id, type, a, b, value_m };
    }
    replaceSketch(sketchId, (current) => ({ ...current, constraints: [...current.constraints, constraint] }));
  }

  // ---------- Files and storage ----------
  async function runFileAction(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      alertError(`Could not save the file: ${errorMessage(error, "unknown error")}. Check browser download permissions and try again.`);
    }
  }

  async function saveFile(): Promise<void> {
    await platform.files.save({ suggestedName: `${slug(design().name)}.evopart.json`, mimeType: "application/vnd.evo.part+json", bytes: textBytes(JSON.stringify(design(), null, 2)) });
    announce("Editable part file saved.");
  }

  async function exportStl(): Promise<void> {
    const mesh = meshFor(design());
    await platform.files.save({ suggestedName: `${slug(design().name)}.stl`, mimeType: "model/stl", bytes: exportBinaryStl(mesh) });
    announce(`STL exported, ${mesh.triangles.length} triangles, millimetres.`);
  }

  async function export3mfFile(): Promise<void> {
    const mesh = meshFor(design());
    await platform.files.save({ suggestedName: `${slug(design().name)}.3mf`, mimeType: "model/3mf", bytes: export3mf(mesh, design().name) });
    announce(`3MF exported, ${mesh.triangles.length} triangles, millimetres.`);
  }

  async function openFile(): Promise<void> {
    const file = await platform.files.open({ accept: [".evopart.json", ".json"] });
    if (file === null) return;
    try {
      const opened = loadPartDocument(JSON.parse(fileText(file)));
      selection = { kind: "part" };
      if (apply(opened)) announce(`Opened ${file.name}.`);
    } catch (error) {
      alertError(`Could not open ${file.name}: ${errorMessage(error, "unknown format")}.`);
    }
  }

  function importInSimulator(): void {
    const token = encodePartHandoffToken(design());
    if (token.length > 32000) {
      alertError("Part is too large for a link. Save its .evopart.json file and use Import part file in the simulator.");
      return;
    }
    const target = new URL(options.simulatorUrl);
    target.hash = `evoPart=${token}`;
    (options.openWindow ?? ((url: string) => window.open(url, "_blank", "noopener,noreferrer")))(target.toString());
    announce("Opened EVO Simulator with this part.");
  }

  function queueAutosave(): void {
    clearTimeout(saveTimer);
    $<HTMLElement>("#save-status").textContent = "Saving…";
    saveTimer = setTimeout(() => {
      pendingSave = platform.storage.write(AUTOSAVE_KEY, JSON.stringify(design())).then(
        () => { $<HTMLElement>("#save-status").textContent = "Saved locally"; },
        () => { $<HTMLElement>("#save-status").textContent = "Not saved: browser storage is full or blocked. Save the part file to keep your work."; },
      );
    }, 350);
  }

  render();
  return {
    history,
    async flushAutosave() {
      if (saveTimer !== undefined) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        pendingSave = platform.storage.write(AUTOSAVE_KEY, JSON.stringify(design()));
      }
      await pendingSave;
    },
  };
}

async function loadAutosave(platform: PlatformServices): Promise<PartDesign> {
  for (const key of [AUTOSAVE_KEY, LEGACY_AUTOSAVE_KEY]) {
    try {
      const stored = await platform.storage.read(key);
      if (stored !== null) return loadPartDocument(JSON.parse(stored));
    } catch {
      await platform.storage.remove(key);
    }
  }
  return createDefaultPartDesign();
}

function removeEntity(sketch: Sketch, id: string): Sketch {
  const removed = new Set([id]);
  for (const entity of sketch.entities) {
    if (entity.type === "line" && (removed.has(entity.start) || removed.has(entity.end))) removed.add(entity.id);
    if (entity.type === "arc" && [entity.center, entity.start, entity.end].some((ref) => removed.has(ref))) removed.add(entity.id);
    if (entity.type === "circle" && removed.has(entity.center)) removed.add(entity.id);
  }
  return {
    ...sketch,
    entities: sketch.entities.filter((entity) => !removed.has(entity.id)),
    constraints: sketch.constraints.filter((constraint) => !constraintRefs(constraint).some((ref) => removed.has(ref))),
  };
}

function constraintRefs(constraint: SketchConstraint): string[] {
  switch (constraint.type) {
    case "fixed": return [constraint.point];
    case "horizontal":
    case "vertical": return [constraint.line];
    case "radius": return [constraint.entity];
    default: return [constraint.a, constraint.b];
  }
}

function damageSummary(design: PartDesign, material: Parameters<typeof estimatePartDamageThresholds>[1]): string {
  try {
    const estimate = estimatePartDamageThresholds(design, material);
    return `<p class="helper-card">Damage model input (estimate): yields at ${(estimate.thresholds.yieldStress_Pa / 1e6).toFixed(1)} MPa, breaks at ${(estimate.thresholds.breakStress_Pa / 1e6).toFixed(1)} MPa, bending limit ${estimate.thresholds.bendMoment_Nm.toFixed(2)} N·m across the weakest ${fmt(estimate.section.netWidth_m)} × ${fmt(estimate.section.thickness_m)} mm section.</p>`;
  } catch (error) {
    return `<p class="helper-card">Damage limits unavailable: ${escapeHtml(errorMessage(error, "unknown error"))}</p>`;
  }
}

function featureSummary(feature: PartFeature): string {
  const depth = (value: FeatureDepth) => (value.kind === "through" ? "through" : `${fmt(value.depth_m)} mm deep`);
  switch (feature.type) {
    case "extrude": return `${fmt(feature.depth_m)} mm`;
    case "cut": return depth(feature.depth);
    case "hole": return `Ø${fmt(feature.diameter_m)} · ${depth(feature.depth)}`;
    case "holePattern": return `${feature.columns}×${feature.rows} · Ø${fmt(feature.holeDiameter_m)}`;
    case "fillet": return `R${fmt(feature.radius_m)} · ${feature.points.length} corners`;
  }
}

function numberField(label: string, unit: string, value: number, attributes: string, step: string, allowNegative = false): string {
  return `<label class="field"><span>${escapeHtml(label)} <i>${escapeHtml(unit)}</i></span><input type="number" inputmode="decimal" step="${step}" ${allowNegative ? "" : `min="0"`} value="${Number(value.toFixed(6))}" ${attributes} /></label>`;
}

function fmt(value_m: number): string {
  return Number((value_m * MM).toFixed(3)).toString();
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function slug(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "part";
}

export function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

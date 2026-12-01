import {
  addArmPreset,
  addOnKits,
  armPresets,
  assemblyMass,
  builderDefaults,
  assemblyMesh,
  billOfMaterials,
  bomCsv,
  buildOrder,
  checkAssembly,
  dimensionedDrawingSvg,
  emptyAssembly,
  exportBinaryStl,
  findAttachCandidates,
  findPart,
  findShaftCandidates,
  holePitch_m,
  instantiateMechanism,
  kitFor,
  kitQuantity,
  kits,
  loadPartDocument,
  loadRobotAssembly,
  partLibrary,
  placeAssembly,
  quickBuild,
  quickBuildPresets,
  removeMechanism,
  sampleRobot,
  stepExportSupport,
  tippingEstimate,
  type AssemblyInstance,
  type AttachCandidate,
  type CheckReport,
  type MechanismKind,
  type QuickBuildConfig,
  type PartGeometryBackend,
  type QuarterTurns,
  type RobotAssembly,
} from "@evo/core";
import { fileText, textBytes, type PlatformServices } from "@evo/platform";
import { History } from "./history.js";
import { mechanismPanelHtml, quickBuildHtml, readMechanismForm, readQuickBuildForm } from "./mechanism-ui.js";
import type { BuilderViewport, ViewportFactory } from "./viewport.js";

export const BUILDER_AUTOSAVE_KEY = "evo.builder.autosave.v1";
const IMPORTED_PART_KEY = "evo.simulator.imported-part.v1";
const MM = 1000;
const IN = 0.0254;

export interface BuilderOptions {
  readonly root: HTMLElement;
  readonly platform: PlatformServices;
  readonly viewportFactory?: ViewportFactory;
  readonly backend?: PartGeometryBackend;
}

export interface BuilderHandle {
  readonly history: History<RobotAssembly>;
  select(id: string | null): void;
  flushAutosave(): Promise<void>;
}

type Panel = "check" | "bom" | "outputs" | "mechanisms";
const PANELS: readonly Panel[] = ["check", "bom", "outputs", "mechanisms"];

export async function mountBuilder(options: BuilderOptions): Promise<BuilderHandle> {
  const { root, platform, backend } = options;
  const history = new History<RobotAssembly>(await loadAutosave(platform));
  let selected: string | null = null;
  let panel: Panel = "check";
  let filter = "";
  let attach: readonly AttachCandidate[] | null = null;
  let report: CheckReport = checkAssembly(history.current, backend);
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSave: Promise<void> = Promise.resolve();
  let viewport: BuilderViewport | null = null;
  let mechanismKind: MechanismKind = "basic-arm";
  /** Joint positions shown in the 3D view only; not part of the robot file or undo history. */
  let jointPreview: Record<string, number> = {};

  root.innerHTML = `
  <a class="skip-link" href="#builder-inspector">Skip to inspector</a>
  <header class="app-header builder-header">
    <a class="brand" href="#/">EVO SIMULATOR</a>
    <h1 class="builder-title">Robot builder</h1>
    <label class="visually-hidden" for="robot-name">Robot name</label><input id="robot-name" class="robot-name" />
    <div class="builder-actions" role="group" aria-label="Robot file">
      <button type="button" id="b-undo" aria-keyshortcuts="Control+Z Meta+Z">Undo</button>
      <button type="button" id="b-redo" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z">Redo</button>
      <button type="button" id="b-new">New</button>
      <button type="button" id="b-sample">Load sample</button>
      <button type="button" id="b-quickbuild" aria-expanded="false" aria-controls="b-qb">Quick Build</button>
      <button type="button" id="b-open">Open</button>
      <button type="button" id="b-save">Save</button>
      <button type="button" id="b-detail" aria-pressed="true" title="Switch between detailed part models and the simple boxes the checks use">Detailed parts</button>
      <label class="mode-label">Kit <select id="b-kit">${kits.map((kit) => `<option value="${esc(kit.sku)}">${esc(kit.name.replace(/^VEX /, ""))} (${esc(kit.sku)})</option>`).join("")}</select></label>
      <label class="mode-label">Rules <select id="b-mode"><option value="competition">V5RC competition</option><option value="practice">Practice (rules as warnings)</option></select></label>
    </div>
    <span id="b-save-status" role="status">Saved locally</span>
  </header>
  <section id="b-qb" class="quickbuild" hidden aria-labelledby="b-qb-title">${quickBuildHtml()}</section>
  <div class="builder-layout">
    <nav class="builder-library" aria-label="Part library">
      <h2>Parts</h2>
      <label class="field"><span>Filter parts</span><input id="b-filter" type="search" /></label>
      <button type="button" class="button secondary" id="b-add-custom">Add imported Part Lab part</button>
      <ul id="b-parts" class="part-list"></ul>
    </nav>
    <section class="builder-main" aria-label="Robot view and results">
      <div id="b-viewport" class="builder-viewport" role="img" aria-label="3D view of the robot. Use the part list and inspector to edit with the keyboard."><p class="viewport-fallback">3D view loading…</p></div>
      <fieldset id="b-joints" class="joint-preview" hidden><legend>Joint preview</legend><div id="b-joint-list"></div></fieldset>
      <div class="builder-tabs" role="tablist" aria-label="Results">
        <button type="button" role="tab" id="tab-check" data-panel="check">Checks</button>
        <button type="button" role="tab" id="tab-bom" data-panel="bom">Bill of materials</button>
        <button type="button" role="tab" id="tab-outputs" data-panel="outputs">Mass, tipping, outputs</button>
        <button type="button" role="tab" id="tab-mechanisms" data-panel="mechanisms">Mechanisms</button>
      </div>
      <section id="b-panel" role="tabpanel" class="builder-panel"></section>
    </section>
    <aside id="builder-inspector" class="builder-inspector" aria-label="Inspector" tabindex="-1">
      <h2>Robot parts</h2>
      <ul id="b-instances" class="instance-list" aria-label="Placed parts"></ul>
      <div id="b-inspector"></div>
    </aside>
  </div>
  <div id="b-status" class="visually-hidden" role="status" aria-live="polite"></div>
  <div id="b-alert" class="builder-alert" role="alert" aria-live="assertive"></div>`;

  const $ = <T extends Element>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (element === null) throw new Error(`Missing builder control ${selector}`);
    return element;
  };
  const announce = (message: string) => {
    const status = $<HTMLElement>("#b-status");
    status.textContent = "";
    status.textContent = message;
  };
  const alertError = (message: string) => {
    $<HTMLElement>("#b-alert").textContent = message;
  };
  const design = () => history.current;

  /** Records an edit if the document is structurally valid; rechecks and announces the result. */
  const apply = (next: RobotAssembly, message: string): boolean => {
    try {
      loadRobotAssembly(next);
      placeAssembly(next, undefined, backend);
    } catch (error) {
      alertError(error instanceof Error ? error.message : "That edit is not valid.");
      return false;
    }
    $<HTMLElement>("#b-alert").textContent = "";
    history.commit(next);
    afterChange(message);
    return true;
  };

  const afterChange = (message: string) => {
    if (selected !== null && !design().instances.some((instance) => instance.id === selected)) selected = null;
    attach = null;
    report = checkAssembly(design(), backend);
    render();
    queueAutosave();
    const errors = report.issues.filter((issue) => issue.severity === "error").length;
    const warnings = report.issues.filter((issue) => issue.severity === "warning").length;
    announce(`${message} Check: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}.`);
  };

  const updateInstance = (id: string, update: (instance: AssemblyInstance) => AssemblyInstance, message: string) =>
    apply({ ...design(), instances: design().instances.map((instance) => (instance.id === id ? update(instance) : instance)) }, message);

  const nextId = (prefix: string) => {
    const used = new Set([...design().instances, ...design().fasteners, ...design().shafts, ...design().joints, ...design().mechanisms, ...design().customParts, ...design().poses].map((item) => item.id));
    let index = 1;
    while (used.has(`${prefix}-${index}`)) index += 1;
    return `${prefix}-${index}`;
  };

  /** Selector for the focused control so focus survives re-rendering (keyboard users keep their place). */
  function focusKey(): string | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root.contains(active)) return null;
    if (active.id) return `#${CSS.escape(active.id)}`;
    const attributes = ["action", "id", "part", "axis", "sign", "index", "panel", "edit"].filter((name) => active.dataset[name] !== undefined);
    return attributes.length === 0 ? null : attributes.map((name) => `[data-${name}="${CSS.escape(active.dataset[name]!)}"]`).join("");
  }

  function render(): void {
    const focused = focusKey();
    renderContent();
    if (focused !== null) root.querySelector<HTMLElement>(focused)?.focus();
  }

  function renderContent(): void {
    const current = design();
    $<HTMLInputElement>("#robot-name").value = current.name;
    $<HTMLSelectElement>("#b-mode").value = current.mode;
    $<HTMLSelectElement>("#b-kit").value = current.kit;
    $<HTMLButtonElement>("#b-undo").disabled = !history.canUndo;
    $<HTMLButtonElement>("#b-redo").disabled = !history.canRedo;
    renderLibrary();
    renderInstances();
    renderInspector();
    renderPanel();
    renderJoints();
    updateViewport();
  }

  function updateViewport(): void {
    const current = design();
    try {
      viewport?.update(placeAssembly(current, undefined, backend, jointPreview), selected, current);
    } catch {
      // The checker already reports placement errors.
    }
  }

  const jointValueText = (kind: "revolute" | "linear", q: number) => (kind === "revolute" ? `${((q * 180) / Math.PI).toFixed(0)}°` : `${(q / IN).toFixed(2)} in`);

  /** One slider per joint, between its limits. Values reset when a joint's limits no longer contain them. */
  function renderJoints(): void {
    const joints = design().joints;
    jointPreview = Object.fromEntries(joints.flatMap((joint) => {
      const q = jointPreview[joint.id];
      return q !== undefined && q >= joint.limits[0] && q <= joint.limits[1] ? [[joint.id, q]] : [];
    }));
    $<HTMLFieldSetElement>("#b-joints").hidden = joints.length === 0;
    $<HTMLElement>("#b-joint-list").innerHTML = joints.map((joint) => {
      const q = jointPreview[joint.id] ?? 0;
      const step = joint.kind === "revolute" ? Math.PI / 180 : IN / 8;
      return `<label class="joint-row"><span>${esc(joint.id)} (${joint.kind === "revolute" ? "turns" : "slides"})</span><input type="range" data-joint="${esc(joint.id)}" min="${joint.limits[0]}" max="${joint.limits[1]}" step="${step}" value="${q}" aria-valuetext="${jointValueText(joint.kind, q)}" /><output data-joint-value="${esc(joint.id)}">${jointValueText(joint.kind, q)}</output></label>`;
    }).join("");
  }

  function renderLibrary(): void {
    const counts = new Map<string, number>();
    design().instances.forEach((instance) => counts.set(instance.partId, (counts.get(instance.partId) ?? 0) + 1));
    const rows = partLibrary.filter((part) => part.family !== "screw" && part.family !== "nut" && part.name.toLowerCase().includes(filter.toLowerCase()));
    const robotKit = kitFor(design());
    $<HTMLElement>("#b-parts").innerHTML = rows.map((part) => {
      const inKit = kitQuantity(robotKit, part.id);
      const kit = inKit === 0 ? undefined : inKit;
      const used = counts.get(part.id) ?? 0;
      const addOn = kit === undefined ? addOnKits.find((entry) => kitQuantity(entry, part.id) > 0) : undefined;
      const left = kit !== undefined ? `${Math.max(kit - used, 0)} of ${kit} left` : addOn !== undefined ? `add-on kit ${addOn.sku}: ${Math.max(kitQuantity(addOn, part.id) - used, 0)} of ${kitQuantity(addOn, part.id)} left` : "not in kit";
      return `<li><button type="button" class="part-row" data-action="add-part" data-part="${esc(part.id)}"><span>${esc(part.name)}</span><small>${left}</small></button></li>`;
    }).join("");
  }

  function renderInstances(): void {
    $<HTMLElement>("#b-instances").innerHTML = design().instances.map((instance) => {
      const name = instance.partId.startsWith("custom:") ? `Custom: ${instance.partId.slice(7)}` : findPart(instance.partId)?.name ?? instance.partId;
      const flagged = report.issues.some((issue) => issue.severity === "error" && issue.instances.includes(instance.id));
      return `<li><button type="button" class="instance-row ${instance.id === selected ? "active" : ""}" data-action="select" data-id="${esc(instance.id)}" aria-current="${instance.id === selected}"><span>${esc(instance.label ?? instance.id)}</span><small>${esc(name)}${flagged ? " · ✕ has errors" : ""}</small></button></li>`;
    }).join("");
  }

  function renderInspector(): void {
    const instance = design().instances.find((entry) => entry.id === selected);
    if (instance === undefined) {
      $<HTMLElement>("#b-inspector").innerHTML = `<p class="helper-card">Select a part in the list above (or click it in the 3D view) to move, rotate, cut, or attach it.</p>`;
      return;
    }
    const part = findPart(instance.partId);
    const p = instance.position_m;
    const coordinate = (axis: "x" | "y" | "z") => `<label class="field"><span>${axis.toUpperCase()} <i>mm</i></span><input type="number" step="${(builderDefaults.gridStep_m * MM).toFixed(3)}" value="${(p[axis] * MM).toFixed(3)}" data-edit="position" data-axis="${axis}" /></label>`;
    const moveButtons = (["x", "y", "z"] as const).map((axis) => `<button type="button" data-action="move" data-axis="${axis}" data-sign="-1" aria-label="Move ${axis.toUpperCase()} minus one grid step">${axis.toUpperCase()}−</button><button type="button" data-action="move" data-axis="${axis}" data-sign="1" aria-label="Move ${axis.toUpperCase()} plus one grid step">${axis.toUpperCase()}+</button>`).join("");
    const rotateButtons = (["x", "y", "z"] as const).map((axis, index) => `<button type="button" data-action="rotate" data-index="${index}" aria-label="Rotate 90 degrees about ${axis.toUpperCase()}">⟳ ${axis.toUpperCase()}</button>`).join("");
    const subsystem = part?.family === "motor" ? `<label class="field"><span>V5RC subsystem (R1/R11)</span><select data-edit="subsystem"><option value="">Not set</option><option value="2" ${instance.subsystem === 2 ? "selected" : ""}>2 – drive base motor</option><option value="3" ${instance.subsystem === 3 ? "selected" : ""}>3 – mechanism motor</option></select></label>` : "";
    const cut = part?.cuttable === true && part.lengthHoles !== undefined ? `<label class="field"><span>Cut to length <i>holes (0.5 in each)</i></span><input type="number" min="1" max="${part.lengthHoles}" step="1" value="${instance.cutToHoles ?? part.lengthHoles}" data-edit="cut" /></label>` : "";
    const shaftTools = part?.family === "shaft" ? `<button type="button" class="button secondary full" data-action="shaft-candidates">Link shaft to holes on its axis</button>` : "";
    const candidates = attach === null ? "" : attach.length === 0
      ? `<p class="helper-card">No touching, aligned holes found. Move the part until a hole lines up with a neighbour (one grid step at a time), then try again.</p>`
      : `<fieldset class="attach-list"><legend>Attach ${esc(instance.id)}</legend><ul>${attach.map((candidate, index) => `<li><button type="button" data-action="do-attach" data-index="${index}" ${candidate.screwPartId === undefined ? "disabled" : ""}>${esc(candidate.description)} — ${candidate.screwPartId === undefined ? "no kit screw is long enough" : esc(findPart(candidate.screwPartId)!.name)}</button></li>`).join("")}</ul></fieldset>`;
    const issuesHere = report.issues.filter((issue) => issue.instances.includes(instance.id) && issue.severity !== "info");
    $<HTMLElement>("#b-inspector").innerHTML = `<h2>${esc(instance.label ?? instance.id)}</h2><p class="muted-note">${esc(part?.name ?? instance.partId)} · rotation ${instance.rotation.map((turns) => turns * 90).join("°, ")}° (X, Y, Z)</p>
      <div class="field-grid three">${coordinate("x")}${coordinate("y")}${coordinate("z")}</div>
      <div class="button-grid" role="group" aria-label="Move by grid step (keyboard: arrows, Page Up/Down; Shift for 0.5 in)">${moveButtons}</div>
      <div class="button-grid" role="group" aria-label="Rotate (keyboard: R about Z, Shift+R about X, Alt+R about Y)">${rotateButtons}</div>
      ${subsystem}${cut}
      <button type="button" class="button primary full" data-action="attach" aria-keyshortcuts="F">Attach with a screw (F)</button>
      ${shaftTools}${candidates}
      ${issuesHere.length > 0 ? `<ul class="issue-mini">${issuesHere.map((issue) => `<li>${issue.severity === "error" ? "✕ Error" : "! Warning"}: ${esc(issue.message)}</li>`).join("")}</ul>` : ""}
      <button type="button" class="danger-quiet" data-action="delete">Delete part (Delete)</button>`;
  }

  function renderPanel(): void {
    for (const name of PANELS) {
      const tab = $<HTMLButtonElement>(`#tab-${name}`);
      tab.setAttribute("aria-selected", String(panel === name));
      tab.tabIndex = panel === name ? 0 : -1;
      tab.classList.toggle("selected", panel === name);
    }
    const el = $<HTMLElement>("#b-panel");
    el.setAttribute("aria-labelledby", `tab-${panel}`);
    if (panel === "mechanisms") {
      el.innerHTML = mechanismPanelHtml(design(), selected, mechanismKind);
    } else if (panel === "check") {
      const label = { error: "✕ Error", warning: "! Warning", info: "ℹ Note" } as const;
      el.innerHTML = `<p class="summary-line"><b>${report.buildable ? "✓ Buildable" : "✕ Not buildable"}</b> · <b>${report.legal ? "✓ Rule checks pass" : "✕ Breaks rules"}</b> · ${esc(report.manual)}</p>
        <ol class="issue-list" aria-label="Check results">${report.issues.map((issue, index) => `<li class="issue ${issue.severity}"><button type="button" data-action="focus-issue" data-index="${index}"><b>${label[issue.severity]} · ${esc(issue.source)}</b> ${esc(issue.message)}<br/><span class="fix">Fix: ${esc(issue.fix)}</span></button>${issue.url === undefined ? "" : ` <a href="${esc(issue.url)}" target="_blank" rel="noreferrer">Rule ${esc(issue.source)} in the manual</a>`}</li>`).join("") || "<li>No issues.</li>"}</ol>`;
    } else if (panel === "bom") {
      let rows: string;
      try {
        rows = billOfMaterials(design(), backend).map((row) => `<tr><th scope="row">${esc(row.name)}</th><td>${row.quantity}</td><td>${row.kitQuantity ?? "—"}</td><td>${{ ok: "In kit", "over-kit": "✕ More than kit", "not-in-kit": "! Not in kit", custom: "Custom" }[row.status]}</td><td>${(row.unitMass_kg * 1000).toFixed(1)} g${row.massStatus === "placeholder" ? " (unmeasured)" : ""}</td></tr>`).join("");
      } catch (error) {
        rows = `<tr><td colspan="5">${esc(error instanceof Error ? error.message : "BOM unavailable")}</td></tr>`;
      }
      el.innerHTML = `<table class="bom"><caption>Bill of materials against ${esc(kitFor(design()).name)} (${esc(kitFor(design()).sku)})</caption><thead><tr><th scope="col">Part</th><th scope="col">Used</th><th scope="col">In kit</th><th scope="col">Status</th><th scope="col">Unit mass</th></tr></thead><tbody>${rows}</tbody></table><button type="button" class="button secondary" data-action="export-bom">Export BOM (CSV)</button>`;
    } else {
      let summary: string;
      try {
        const mass = assemblyMass(design(), undefined, backend);
        const tip = tippingEstimate(design(), undefined, backend);
        const steps = buildOrder(design());
        const deg = (rad: number) => ((rad * 180) / Math.PI).toFixed(1);
        summary = `<dl class="metric-list"><div><dt>Total mass</dt><dd>${mass.mass_kg.toFixed(3)} kg (${(mass.mass_kg / 0.45359237).toFixed(2)} lb); ${(mass.unverifiedFraction * 100).toFixed(0)} % from unmeasured values</dd></div>
          <div><dt>Centre of mass</dt><dd>${(mass.centerOfMass_m.x * MM).toFixed(1)}, ${(mass.centerOfMass_m.y * MM).toFixed(1)}, ${(mass.centerOfMass_m.z * MM).toFixed(1)} mm</dd></div>
          <div><dt>Tipping risk</dt><dd>Weakest edge: margin ${(tip.weakest.margin_m * MM).toFixed(1)} mm, tips at ${deg(tip.weakest.tipAngle_rad)}° tilt or ${tip.weakest.tipAcceleration_m_s2.toFixed(1)} m/s² sideways. ${esc(tip.method)}</dd></div></dl>
          <h3>Build order</h3><ol class="build-order">${steps.map((step) => `<li>Add ${esc(step.add.join(", "))}${step.fasteners.length > 0 ? `; fasten ${esc(step.fasteners.join(", "))}` : ""}${step.shafts.length > 0 ? `; insert shafts ${esc(step.shafts.join(", "))}` : ""}</li>`).join("")}</ol>`;
      } catch (error) {
        summary = `<p class="helper-card">${esc(error instanceof Error ? error.message : "Outputs unavailable")}</p>`;
      }
      el.innerHTML = `${summary}<div class="button-row"><button type="button" class="button secondary" data-action="export-drawing">Export dimensioned drawing (SVG)</button><button type="button" class="button secondary" data-action="export-stl">Export assembly (STL)</button></div><p class="muted-note">STEP export: ${esc(stepExportSupport.reason)}</p>`;
    }
  }

  // ---------- Editing actions ----------
  const select = (id: string | null) => {
    selected = id;
    attach = null;
    render();
    if (id !== null) announce(`Selected ${id}.`);
  };

  const addPart = (partId: string) => {
    const part = findPart(partId);
    const id = nextId(part?.family ?? "part");
    const top = design().instances.length === 0 ? 0 : Math.max(...placeAssembly(design(), undefined, backend).flatMap((item) => item.worldBoxes.map((box) => box.max.z)));
    const instance: AssemblyInstance = { id, partId, position_m: { x: 0, y: 0, z: top + holePitch_m }, rotation: [0, 0, 0], ...(part?.family === "motor" ? { subsystem: 3 as const } : {}) };
    if (apply({ ...design(), instances: [...design().instances, instance] }, `Added ${part?.name ?? partId} as ${id}, above the robot.`)) select(id);
  };

  const move = (axis: "x" | "y" | "z", sign: number, coarse: boolean) => {
    if (selected === null) return;
    const step = (coarse ? holePitch_m : builderDefaults.gridStep_m) * sign;
    // Relative moves keep hole alignment made by mating; they never snap to an absolute grid.
    updateInstance(selected, (instance) => ({ ...instance, position_m: { ...instance.position_m, [axis]: instance.position_m[axis] + step } }), `Moved ${selected} ${axis.toUpperCase()} ${sign > 0 ? "+" : "−"}${((Math.abs(step) / IN)).toFixed(3)} in.`);
  };

  const rotate = (index: 0 | 1 | 2) => {
    if (selected === null) return;
    updateInstance(selected, (instance) => {
      const rotation = [...instance.rotation] as [number, number, number];
      rotation[index] = (rotation[index] + 1) % 4;
      return { ...instance, rotation: rotation as unknown as QuarterTurns };
    }, `Rotated ${selected} 90° about ${"XYZ"[index]}.`);
  };

  const remove = () => {
    if (selected === null) return;
    const id = selected;
    apply({
      ...design(),
      instances: design().instances.filter((instance) => instance.id !== id),
      fasteners: design().fasteners.filter((fastener) => !fastener.holes.some((ref) => ref.instance === id)),
      shafts: design().shafts.filter((shaft) => shaft.shaftInstance !== id).map((shaft) => ({ ...shaft, holes: shaft.holes.filter((ref) => ref.instance !== id) })),
      poses: design().poses.map((pose) => ({ ...pose, overrides: pose.overrides.filter((entry) => entry.instance !== id) })),
      // Joints lose the part; a joint left with nothing to move, or whose pivot or drive was deleted, goes too.
      joints: design().joints
        .map((joint) => ({ ...joint, moving: joint.moving.filter((moving) => moving !== id) }))
        .filter((joint) => joint.moving.length > 0 && !("track" in joint.on && joint.on.track === id) && !(joint.drive !== undefined && ("motor" in joint.drive ? joint.drive.motor : joint.drive.cylinder) === id))
        .filter((joint) => !("shaft" in joint.on) || design().shafts.some((shaft) => shaft.id === (joint.on as { shaft: string }).shaft && shaft.shaftInstance !== id)),
    }, `Deleted ${id} and its screws.`);
  };

  const showAttach = () => {
    if (selected === null) return;
    attach = findAttachCandidates(design(), selected, backend);
    renderInspector();
    announce(attach.length === 0 ? "No aligned holes to attach." : `${attach.length} attach positions found. Choose one from the list.`);
    root.querySelector<HTMLElement>(".attach-list button:not([disabled])")?.focus();
  };

  root.addEventListener("click", (event) => {
    const target = (event.target as Element).closest<HTMLElement>("[data-action], button[id], [data-panel]");
    if (target === null) return;
    const data = target.dataset;
    if (data.panel !== undefined) {
      panel = data.panel as Panel;
      renderPanel();
      $<HTMLElement>(`#tab-${panel}`).focus();
      return;
    }
    switch (data.action) {
      case "add-part": addPart(data.part!); return;
      case "select": select(data.id!); return;
      case "move": move(data.axis as "x" | "y" | "z", Number(data.sign), false); return;
      case "rotate": rotate(Number(data.index) as 0 | 1 | 2); return;
      case "delete": remove(); return;
      case "attach": showAttach(); return;
      case "do-attach": {
        const candidate = attach?.[Number(data.index)];
        if (candidate?.screwPartId === undefined) return;
        apply({ ...design(), fasteners: [...design().fasteners, { id: nextId("screw"), screwPartId: candidate.screwPartId, holes: candidate.holes, ...(candidate.nutPartId === undefined ? {} : { nutPartId: candidate.nutPartId }) }] }, `Attached with ${findPart(candidate.screwPartId)!.name}.`);
        return;
      }
      case "shaft-candidates": {
        if (selected === null) return;
        const holes = findShaftCandidates(design(), selected, backend);
        if (holes.length === 0) {
          alertError("No holes lie on this shaft's axis. Move the shaft until it passes through a motor socket, wheel hub, or bearing hole.");
          return;
        }
        const others = design().shafts.filter((shaft) => shaft.shaftInstance !== selected);
        const existing = design().shafts.find((shaft) => shaft.shaftInstance === selected);
        apply({ ...design(), shafts: [...others, { id: existing?.id ?? nextId("axle"), shaftInstance: selected, holes: [...(existing?.holes ?? []), ...holes.map((candidate) => candidate.hole)] }] }, `Shaft linked through ${holes.map((candidate) => candidate.description).join(", ")}.`);
        return;
      }
      case "focus-issue": {
        const issue = report.issues[Number(data.index)];
        const first = issue?.instances[0];
        if (first !== undefined) {
          select(first);
          $<HTMLElement>("#builder-inspector").focus();
        }
        return;
      }
      case "remove-mechanism": {
        const id = data.id!;
        const label = design().mechanisms.find((mechanism) => mechanism.id === id)?.label ?? id;
        apply(removeMechanism(design(), id), `Removed ${label} and its parts.`);
        return;
      }
      case "arm-preset": {
        const preset = armPresets.find((entry) => entry.id === data.id);
        if (preset === undefined) return;
        const result = addArmPreset(design(), preset.id);
        const skipped = result.skipped.map((entry) => `${entry.label} left out: ${entry.why}`).join(" ");
        if (result.added.length === 0) {
          announce(`${preset.name} could not be added. ${skipped}`);
          return;
        }
        apply(result.assembly, `Added ${result.added.join(", ")}.${skipped === "" ? "" : ` ${skipped}`}`);
        return;
      }
      case "qb-preset": {
        const preset = quickBuildPresets.find((entry) => entry.id === data.id);
        if (preset !== undefined) runQuickBuild(preset.config, preset.name);
        return;
      }
      case "export-bom": void save(`${slug(design().name)}-bom.csv`, "text/csv", textBytes(bomCsv(billOfMaterials(design(), backend))), "BOM exported."); return;
      case "export-drawing": void save(`${slug(design().name)}-drawing.svg`, "image/svg+xml", textBytes(dimensionedDrawingSvg(design(), undefined, backend)), "Drawing exported."); return;
      case "export-stl": void save(`${slug(design().name)}.stl`, "model/stl", exportBinaryStl(assemblyMesh(design(), undefined, backend)), "Assembly STL exported (millimetres)."); return;
    }
    switch (target.id) {
      case "b-undo": if (history.undo()) afterChange("Undone."); return;
      case "b-redo": if (history.redo()) afterChange("Redone."); return;
      case "b-new": apply(emptyAssembly(), "Started a new robot."); return;
      case "b-sample": apply(sampleRobot(), "Loaded the sample drive base."); return;
      case "b-quickbuild": {
        const section = $<HTMLElement>("#b-qb");
        section.hidden = !section.hidden;
        target.setAttribute("aria-expanded", String(!section.hidden));
        if (!section.hidden) section.querySelector<HTMLElement>("button")?.focus();
        return;
      }
      case "b-save": void save(`${slug(design().name)}.evorobot.json`, "application/vnd.evo.robot+json", textBytes(JSON.stringify(design(), null, 2)), "Robot file saved."); return;
      case "b-open": void openRobot(); return;
      case "b-add-custom": void addCustom(); return;
      case "b-detail": {
        const detailed = target.getAttribute("aria-pressed") !== "true";
        target.setAttribute("aria-pressed", String(detailed));
        viewport?.setDetailed(detailed);
        announce(detailed ? "Showing detailed part models." : "Showing simple boxes (the shapes the checks use).");
        return;
      }
    }
  });

  root.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement | HTMLSelectElement;
    if (input.id === "robot-name" && input.value.trim()) apply({ ...design(), name: input.value.trim() }, "Robot renamed.");
    if (input.id === "b-kit") {
      const kit = kits.find((entry) => entry.sku === input.value)!;
      apply({ ...design(), kit: kit.sku as RobotAssembly["kit"] }, `Kit: ${kit.name} (${kit.sku}). Part counts and kit checks now use this kit.`);
      return;
    }
    if (input.id === "b-mode") apply({ ...design(), mode: input.value as RobotAssembly["mode"] }, `Rules mode: ${input.value}.`);
    if (input.id === "b-mech-kind") {
      mechanismKind = input.value as MechanismKind;
      renderPanel();
      $<HTMLElement>("#b-mech-kind").focus();
      return;
    }
    if (selected === null) return;
    switch (input.dataset.edit) {
      case "position": {
        const value = Number(input.value) / MM;
        if (!Number.isFinite(value)) return alertError("Enter a position in millimetres.");
        updateInstance(selected, (instance) => ({ ...instance, position_m: { ...instance.position_m, [input.dataset.axis!]: value } }), "Position updated.");
        return;
      }
      case "subsystem":
        updateInstance(selected, (instance) => ({ ...instance, subsystem: input.value === "" ? undefined : (Number(input.value) as 2 | 3) }), "Subsystem updated.");
        return;
      case "cut": {
        const holes = Number(input.value);
        const full = findPart(design().instances.find((instance) => instance.id === selected)!.partId)?.lengthHoles;
        updateInstance(selected, (instance) => ({ ...instance, cutToHoles: holes === full ? undefined : holes }), `Cut to ${holes} holes.`);
        return;
      }
    }
  });

  /** Builds a Quick Build robot as one undoable edit, and says what it adjusted or why it could not build. */
  function runQuickBuild(config: QuickBuildConfig, name: string): void {
    const status = $<HTMLElement>("#b-qb-status");
    const result = quickBuild(config);
    if (result.status === "unsupported") {
      status.textContent = `${name} cannot be built yet: ${result.reasons.join(" ")}`;
      return;
    }
    selected = null;
    const notes = result.adjustments.map((adjustment) => `${adjustment.what} ${adjustment.why}`).join(" ");
    if (apply({ ...result.assembly, name }, `Built ${name}.${notes === "" ? "" : ` ${notes}`}`)) {
      status.textContent = `Built ${name}. ${result.report.buildable && result.report.legal ? "It passes the build and rule checks." : "See the Checks tab for what still needs fixing."}${notes === "" ? "" : ` ${notes}`}`;
    }
  }

  root.addEventListener("submit", (event) => {
    const form = event.target as HTMLFormElement;
    event.preventDefault();
    if (form.id === "b-qb-form") {
      runQuickBuild(readQuickBuildForm(form, design().kit), "Quick Build robot");
      return;
    }
    if (form.id === "b-mech-form" && selected !== null) {
      const mount = form.querySelector<HTMLSelectElement>("#b-mech-mount");
      if (mount === null) return;
      const prefix = mechanismKind.split("-")[0]!;
      let index = 1;
      const used = new Set([...design().mechanisms.map((mechanism) => mechanism.id), ...design().instances.map((instance) => instance.id)]);
      while (used.has(`${prefix}-${index}`)) index += 1;
      try {
        const next = instantiateMechanism(design(), { id: `${prefix}-${index}`, kind: mechanismKind, params: readMechanismForm(form), mount: { instance: selected, hole: mount.value } });
        apply(next, `Added ${prefix}-${index} on ${selected}:${mount.value}.`);
      } catch (error) {
        alertError(error instanceof Error ? error.message : "That mechanism could not be added.");
      }
    }
  });

  root.addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.id === "b-filter") {
      filter = input.value;
      renderLibrary();
    }
    const jointId = input.dataset.joint;
    const joint = jointId === undefined ? undefined : design().joints.find((candidate) => candidate.id === jointId);
    if (joint !== undefined) {
      const q = Math.min(joint.limits[1], Math.max(joint.limits[0], Number(input.value)));
      jointPreview = { ...jointPreview, [joint.id]: q };
      const text = jointValueText(joint.kind, q);
      input.setAttribute("aria-valuetext", text);
      const output = root.querySelector<HTMLOutputElement>(`output[data-joint-value="${CSS.escape(joint.id)}"]`);
      if (output !== null) output.textContent = text;
      updateViewport();
    }
  });

  root.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    const typing = target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && !typing) {
      event.preventDefault();
      if (event.shiftKey ? history.redo() : history.undo()) afterChange(event.shiftKey ? "Redone." : "Undone.");
      return;
    }
    if (target.getAttribute("role") === "tab" && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      panel = PANELS[(PANELS.indexOf(panel) + (event.key === "ArrowRight" ? 1 : PANELS.length - 1)) % PANELS.length]!;
      renderPanel();
      $<HTMLElement>(`#tab-${panel}`).focus();
      return;
    }
    if (typing || selected === null || target.getAttribute("role") === "tab") return;
    const coarse = event.shiftKey;
    const handled = (() => {
      switch (event.key) {
        case "ArrowLeft": move("x", -1, coarse); return true;
        case "ArrowRight": move("x", 1, coarse); return true;
        case "ArrowUp": move("y", 1, coarse); return true;
        case "ArrowDown": move("y", -1, coarse); return true;
        case "PageUp": move("z", 1, coarse); return true;
        case "PageDown": move("z", -1, coarse); return true;
        case "r": case "R": rotate(event.altKey ? 1 : event.shiftKey ? 0 : 2); return true;
        case "f": case "F": showAttach(); return true;
        case "Delete": remove(); return true;
        default: return false;
      }
    })();
    if (handled) event.preventDefault();
  });

  async function save(name: string, mime: string, bytes: Uint8Array, message: string): Promise<void> {
    try {
      await platform.files.save({ suggestedName: name, mimeType: mime, bytes });
      announce(message);
    } catch (error) {
      alertError(`Could not save ${name}: ${error instanceof Error ? error.message : "unknown error"}. Check download permissions and try again.`);
    }
  }

  async function openRobot(): Promise<void> {
    const file = await platform.files.open({ accept: [".evorobot.json", ".json"] });
    if (file === null) return;
    try {
      const robot = loadRobotAssembly(JSON.parse(fileText(file)));
      selected = null;
      apply(robot, `Opened ${file.name}.`);
    } catch (error) {
      alertError(`Could not open ${file.name}: ${error instanceof Error ? error.message : "unknown format"}.`);
    }
  }

  async function addCustom(): Promise<void> {
    const stored = await platform.storage.read(IMPORTED_PART_KEY);
    if (stored === null) {
      alertError("No Part Lab part has been imported yet. In Part Lab, use “Import in simulator”, then try again.");
      return;
    }
    try {
      const design_ = loadPartDocument(JSON.parse(stored));
      const partKey = nextId("custom-part");
      const id = nextId("custom");
      const current = design();
      const instance: AssemblyInstance = { id, partId: `custom:${partKey}`, position_m: { x: 0, y: 0, z: holePitch_m }, rotation: [0, 0, 0] };
      if (apply({ ...current, customParts: [...current.customParts, { id: partKey, design: design_ }], instances: [...current.instances, instance] }, `Added custom part ${design_.name} (${design_.manufacturing}).`)) select(id);
    } catch (error) {
      alertError(`The imported part could not be used: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
  }

  function queueAutosave(): void {
    clearTimeout(saveTimer);
    $<HTMLElement>("#b-save-status").textContent = "Saving…";
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      pendingSave = platform.storage.write(BUILDER_AUTOSAVE_KEY, JSON.stringify(design())).then(
        () => { $<HTMLElement>("#b-save-status").textContent = "Saved locally"; },
        () => { $<HTMLElement>("#b-save-status").textContent = "Not saved: browser storage is full or blocked. Use Save to keep a file."; },
      );
    }, 400);
  }

  render();
  if (options.viewportFactory !== undefined) {
    const container = $<HTMLElement>("#b-viewport");
    viewport = await options.viewportFactory(container, (id) => select(id)).catch(() => null);
    container.querySelector(".viewport-fallback")?.replaceWith(Object.assign(document.createElement("p"), {
      className: "viewport-fallback",
      textContent: viewport === null ? "3D view unavailable (WebGL is off). Every action works from the part list and inspector." : "",
    }));
    render();
  }

  return {
    history,
    select,
    async flushAutosave() {
      if (saveTimer !== undefined) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        pendingSave = platform.storage.write(BUILDER_AUTOSAVE_KEY, JSON.stringify(design()));
      }
      await pendingSave;
    },
  };
}

async function loadAutosave(platform: PlatformServices): Promise<RobotAssembly> {
  try {
    const stored = await platform.storage.read(BUILDER_AUTOSAVE_KEY);
    if (stored !== null) return loadRobotAssembly(JSON.parse(stored));
  } catch {
    await platform.storage.remove(BUILDER_AUTOSAVE_KEY);
  }
  return sampleRobot();
}

function slug(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "robot";
}

function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

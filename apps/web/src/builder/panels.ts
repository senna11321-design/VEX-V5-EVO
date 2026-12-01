import {
  addOnKits,
  assemblyMass,
  billOfMaterials,
  builderDefaults,
  buildOrder,
  findPart,
  kitFor,
  kitQuantity,
  partLibrary,
  stepExportSupport,
  tippingEstimate,
  type AttachCandidate,
  type CheckReport,
  type MechanismKind,
  type PartGeometryBackend,
  type RobotAssembly,
} from "@evo/core";
import { esc } from "./html.js";
import { mechanismPanelHtml } from "./mechanism-ui.js";

/**
 * HTML for the builder's lists and panels. Each function is pure: it reads the
 * robot and view state and returns markup, so `app.ts` only wires events.
 */

export type Panel = "check" | "bom" | "outputs" | "mechanisms";
export const PANELS: readonly Panel[] = ["check", "bom", "outputs", "mechanisms"];

const MM = 1000;
const IN = 0.0254;

/** MIME type that carries a library part id during drag-and-drop. */
export const PART_DRAG_TYPE = "application/x-evo-part";

export const jointValueText = (kind: "revolute" | "linear", q: number) => (kind === "revolute" ? `${((q * 180) / Math.PI).toFixed(0)}°` : `${(q / IN).toFixed(2)} in`);

/** One slider per joint, between its limits, at the previewed value (0 when unset). */
export function jointsHtml(joints: RobotAssembly["joints"], preview: Readonly<Record<string, number>>): string {
  return joints.map((joint) => {
    const q = preview[joint.id] ?? 0;
    const step = joint.kind === "revolute" ? Math.PI / 180 : IN / 8;
    return `<label class="joint-row"><span>${esc(joint.id)} (${joint.kind === "revolute" ? "turns" : "slides"})</span><input type="range" data-joint="${esc(joint.id)}" min="${joint.limits[0]}" max="${joint.limits[1]}" step="${step}" value="${q}" aria-valuetext="${jointValueText(joint.kind, q)}" /><output data-joint-value="${esc(joint.id)}">${jointValueText(joint.kind, q)}</output></label>`;
  }).join("");
}

/** Kit parts matching the filter, each with how many are left in the robot's kit. Rows can be pressed or dragged. */
export function libraryHtml(design: RobotAssembly, filter: string): string {
  const counts = new Map<string, number>();
  design.instances.forEach((instance) => counts.set(instance.partId, (counts.get(instance.partId) ?? 0) + 1));
  const rows = partLibrary.filter((part) => part.family !== "screw" && part.family !== "nut" && part.name.toLowerCase().includes(filter.toLowerCase()));
  const robotKit = kitFor(design);
  return rows.map((part) => {
    const inKit = kitQuantity(robotKit, part.id);
    const kit = inKit === 0 ? undefined : inKit;
    const used = counts.get(part.id) ?? 0;
    const addOn = kit === undefined ? addOnKits.find((entry) => kitQuantity(entry, part.id) > 0) : undefined;
    const left = kit !== undefined ? `${Math.max(kit - used, 0)} of ${kit} left` : addOn !== undefined ? `add-on kit ${addOn.sku}: ${Math.max(kitQuantity(addOn, part.id) - used, 0)} of ${kitQuantity(addOn, part.id)} left` : "not in kit";
    return `<li><button type="button" class="part-row" draggable="true" data-action="add-part" data-part="${esc(part.id)}"><span>${esc(part.name)}</span><small>${left}</small></button></li>`;
  }).join("");
}

export function instancesHtml(design: RobotAssembly, selected: string | null, report: CheckReport): string {
  return design.instances.map((instance) => {
    const name = instance.partId.startsWith("custom:") ? `Custom: ${instance.partId.slice(7)}` : findPart(instance.partId)?.name ?? instance.partId;
    const flagged = report.issues.some((issue) => issue.severity === "error" && issue.instances.includes(instance.id));
    return `<li><button type="button" class="instance-row ${instance.id === selected ? "active" : ""}" data-action="select" data-id="${esc(instance.id)}" aria-current="${instance.id === selected}"><span>${esc(instance.label ?? instance.id)}</span><small>${esc(name)}${flagged ? " · ✕ has errors" : ""}</small></button></li>`;
  }).join("");
}

/** Move, rotate, cut, subsystem, attach and delete controls for the selected part. */
export function inspectorHtml(design: RobotAssembly, selected: string | null, attach: readonly AttachCandidate[] | null, report: CheckReport): string {
  const instance = design.instances.find((entry) => entry.id === selected);
  if (instance === undefined) return `<p class="helper-card">Select a part in the list above (or click it in the 3D view) to move, rotate, cut, or attach it.</p>`;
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
  return `<h2>${esc(instance.label ?? instance.id)}</h2><p class="muted-note">${esc(part?.name ?? instance.partId)} · rotation ${instance.rotation.map((turns) => turns * 90).join("°, ")}° (X, Y, Z)</p>
      <div class="field-grid three">${coordinate("x")}${coordinate("y")}${coordinate("z")}</div>
      <div class="button-grid" role="group" aria-label="Move by grid step (keyboard: arrows, Page Up/Down; Shift for 0.5 in)">${moveButtons}</div>
      <div class="button-grid" role="group" aria-label="Rotate (keyboard: R about Z, Shift+R about X, Alt+R about Y)">${rotateButtons}</div>
      ${subsystem}${cut}
      <button type="button" class="button primary full" data-action="attach" aria-keyshortcuts="F">Attach with a screw (F)</button>
      ${shaftTools}${candidates}
      ${issuesHere.length > 0 ? `<ul class="issue-mini">${issuesHere.map((issue) => `<li>${issue.severity === "error" ? "✕ Error" : "! Warning"}: ${esc(issue.message)}</li>`).join("")}</ul>` : ""}
      <button type="button" class="danger-quiet" data-action="delete">Delete part (Delete)</button>`;
}

export interface ResultsState {
  readonly panel: Panel;
  readonly design: RobotAssembly;
  readonly selected: string | null;
  readonly mechanismKind: MechanismKind;
  readonly report: CheckReport;
  readonly backend: PartGeometryBackend | undefined;
}

/** Contents of the results tab panel: checks, bill of materials, outputs, or mechanisms. */
export function resultsPanelHtml(state: ResultsState): string {
  const { panel, design, report, backend } = state;
  if (panel === "mechanisms") return mechanismPanelHtml(design, state.selected, state.mechanismKind);
  if (panel === "check") {
    const label = { error: "✕ Error", warning: "! Warning", info: "ℹ Note" } as const;
    return `<p class="summary-line"><b>${report.buildable ? "✓ Buildable" : "✕ Not buildable"}</b> · <b>${report.legal ? "✓ Rule checks pass" : "✕ Breaks rules"}</b> · ${esc(report.manual)}</p>
        <ol class="issue-list" aria-label="Check results">${report.issues.map((issue, index) => `<li class="issue ${issue.severity}"><button type="button" data-action="focus-issue" data-index="${index}"><b>${label[issue.severity]} · ${esc(issue.source)}</b> ${esc(issue.message)}<br/><span class="fix">Fix: ${esc(issue.fix)}</span></button>${issue.url === undefined ? "" : ` <a href="${esc(issue.url)}" target="_blank" rel="noreferrer">Rule ${esc(issue.source)} in the manual</a>`}</li>`).join("") || "<li>No issues.</li>"}</ol>`;
  }
  if (panel === "bom") {
    let rows: string;
    try {
      rows = billOfMaterials(design, backend).map((row) => `<tr><th scope="row">${esc(row.name)}</th><td>${row.quantity}</td><td>${row.kitQuantity ?? "—"}</td><td>${{ ok: "In kit", "over-kit": "✕ More than kit", "not-in-kit": "! Not in kit", custom: "Custom" }[row.status]}</td><td>${(row.unitMass_kg * 1000).toFixed(1)} g${row.massStatus === "placeholder" ? " (unmeasured)" : ""}</td></tr>`).join("");
    } catch (error) {
      rows = `<tr><td colspan="5">${esc(error instanceof Error ? error.message : "BOM unavailable")}</td></tr>`;
    }
    return `<table class="bom"><caption>Bill of materials against ${esc(kitFor(design).name)} (${esc(kitFor(design).sku)})</caption><thead><tr><th scope="col">Part</th><th scope="col">Used</th><th scope="col">In kit</th><th scope="col">Status</th><th scope="col">Unit mass</th></tr></thead><tbody>${rows}</tbody></table><button type="button" class="button secondary" data-action="export-bom">Export BOM (CSV)</button>`;
  }
  let summary: string;
  try {
    const mass = assemblyMass(design, undefined, backend);
    const tip = tippingEstimate(design, undefined, backend);
    const steps = buildOrder(design);
    const deg = (rad: number) => ((rad * 180) / Math.PI).toFixed(1);
    summary = `<dl class="metric-list"><div><dt>Total mass</dt><dd>${mass.mass_kg.toFixed(3)} kg (${(mass.mass_kg / 0.45359237).toFixed(2)} lb); ${(mass.unverifiedFraction * 100).toFixed(0)} % from unmeasured values</dd></div>
          <div><dt>Centre of mass</dt><dd>${(mass.centerOfMass_m.x * MM).toFixed(1)}, ${(mass.centerOfMass_m.y * MM).toFixed(1)}, ${(mass.centerOfMass_m.z * MM).toFixed(1)} mm</dd></div>
          <div><dt>Tipping risk</dt><dd>Weakest edge: margin ${(tip.weakest.margin_m * MM).toFixed(1)} mm, tips at ${deg(tip.weakest.tipAngle_rad)}° tilt or ${tip.weakest.tipAcceleration_m_s2.toFixed(1)} m/s² sideways. ${esc(tip.method)}</dd></div></dl>
          <h3>Build order</h3><ol class="build-order">${steps.map((step) => `<li>Add ${esc(step.add.join(", "))}${step.fasteners.length > 0 ? `; fasten ${esc(step.fasteners.join(", "))}` : ""}${step.shafts.length > 0 ? `; insert shafts ${esc(step.shafts.join(", "))}` : ""}</li>`).join("")}</ol>`;
  } catch (error) {
    summary = `<p class="helper-card">${esc(error instanceof Error ? error.message : "Outputs unavailable")}</p>`;
  }
  return `${summary}<div class="button-row"><button type="button" class="button secondary" data-action="export-drawing">Export dimensioned drawing (SVG)</button><button type="button" class="button secondary" data-action="export-stl">Export assembly (STL)</button></div><p class="muted-note">STEP export: ${esc(stepExportSupport.reason)}</p>`;
}

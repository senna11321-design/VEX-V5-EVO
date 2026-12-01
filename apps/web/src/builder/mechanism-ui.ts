import {
  armPresets,
  findMechanismDefinition,
  mechanismDefinitions,
  placeAssembly,
  quickBuildPresets,
  quickBuildWheels,
  type MechanismKind,
  type MechanismParam,
  type ParamValue,
  type QuickBuildConfig,
  type RobotAssembly,
} from "@evo/core";

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const kitBadge = { "base-kit": "Base kit", "pneumatics-addon": "Add-on kit, not in 276-7120/7130/7140", custom: "Custom" } as const;

const DEG = 180 / Math.PI;

/** Shown value for a parameter: angles in degrees at the UI boundary, everything else as stored. */
function displayValue(param: MechanismParam, value: ParamValue): string {
  return param.unit === "rad" && typeof value === "number" ? String(Math.round(value * DEG * 10) / 10) : String(value);
}

function paramField(param: MechanismParam): string {
  const id = `b-mech-param-${param.name}`;
  const unit = param.unit === "rad" ? "°" : param.unit === undefined ? "" : ` ${param.unit}`;
  const label = `${esc(param.label)}${unit === "" ? "" : ` (${esc(unit.trim())})`}`;
  const note = param.note === undefined ? "" : `<span class="muted-note" id="${id}-note">${esc(param.note)}</span>`;
  const described = param.note === undefined ? "" : ` aria-describedby="${id}-note"`;
  if (param.type === "enum") {
    const options = param.options!.map((option) => `<option value="${esc(String(option))}" ${option === param.default ? "selected" : ""}>${esc(String(option))}</option>`).join("");
    return `<label class="field" for="${id}"><span>${label}</span><select id="${id}" data-param="${esc(param.name)}" data-kind="enum"${described}>${options}</select></label>${note}`;
  }
  const toUi = (value: number) => (param.unit === "rad" ? Math.round(value * DEG * 10) / 10 : value);
  return `<label class="field" for="${id}"><span>${label}</span><input id="${id}" type="number" data-param="${esc(param.name)}" data-kind="${param.type}" data-unit="${esc(param.unit ?? "")}" min="${toUi(param.min!)}" max="${toUi(param.max!)}" step="${param.type === "integer" ? 1 : "any"}" value="${displayValue(param, param.default)}" required${described} /></label>${note}`;
}

/** Upward-facing holes on the selected plate, channel or angle, as mount choices. */
export function mountChoices(robot: RobotAssembly, selected: string | null): readonly string[] {
  if (selected === null) return [];
  const item = placeAssembly(robot).find((entry) => entry.instance.id === selected);
  if (item === undefined || !["plate", "channel", "angle"].includes(item.definition?.family ?? "")) return [];
  return [...item.worldHoles].filter(([, hole]) => Math.abs(Math.abs(hole.axis.z) - 1) < 1e-9).map(([id]) => id);
}

/** The Mechanisms results panel: what the robot has, and a form to add one on the selected part. */
export function mechanismPanelHtml(robot: RobotAssembly, selected: string | null, kind: MechanismKind): string {
  const existing = robot.mechanisms.map((mechanism) => {
    const definition = mechanismDefinitions.find((entry) => `${entry.id}@${entry.version}` === mechanism.definition);
    const joint = robot.joints.find((entry) => entry.moving.some((id) => id.startsWith(`${mechanism.id}.`)));
    const range = joint === undefined ? "" : joint.kind === "linear"
      ? ` · slides ${(joint.limits[0] * 1000).toFixed(0)} to ${(joint.limits[1] * 1000).toFixed(0)} mm`
      : ` · moves ${(joint.limits[0] * DEG).toFixed(0)}° to ${(joint.limits[1] * DEG).toFixed(0)}° from its start`;
    return `<li><b>${esc(mechanism.label ?? mechanism.id)}</b> · ${esc(definition?.name ?? mechanism.kind)} · <span class="kit-badge">${esc(kitBadge[definition?.kitLegality ?? "custom"])}</span>${esc(range)} <button type="button" data-action="remove-mechanism" data-id="${esc(mechanism.id)}">Remove ${esc(mechanism.label ?? mechanism.id)}</button></li>`;
  }).join("");
  const definition = findMechanismDefinition(kind);
  const kinds = mechanismDefinitions.map((entry) => `<option value="${entry.kind}" ${entry.kind === kind ? "selected" : ""} ${entry.available ? "" : "disabled"}>${esc(entry.name)}${entry.available ? "" : " (not available yet)"}</option>`).join("");
  const holes = mountChoices(robot, selected);
  const mount = holes.length === 0
    ? `<p class="helper-card" id="b-mech-mount-help">Select a plate, channel or angle in the parts list; the mechanism mounts on one of its upward holes.</p>`
    : `<label class="field" for="b-mech-mount"><span>Mount hole on ${esc(selected!)}</span><select id="b-mech-mount">${holes.map((hole) => `<option value="${esc(hole)}">${esc(hole)}</option>`).join("")}</select></label>`;
  const presets = armPresets.map((preset) => `<li><button type="button" data-action="arm-preset" data-id="${esc(preset.id)}">Add ${esc(preset.name.toLowerCase())}</button> <span class="muted-note">${esc(preset.description)}</span></li>`).join("");
  return `<h2 class="panel-heading">Mechanisms</h2>
    <ul class="mechanism-list" aria-label="Mechanisms on this robot">${existing || "<li>No mechanisms yet.</li>"}</ul>
    <h3 id="b-arm-presets">Arm presets</h3>
    <p class="muted-note">Adds a ready-made arm to this robot where it fits. Undo removes it.</p>
    <ul class="preset-list" aria-labelledby="b-arm-presets">${presets}</ul>
    <form id="b-mech-form" class="mechanism-form" aria-labelledby="b-mech-legend">
      <h3 id="b-mech-legend">Add a mechanism</h3>
      <label class="field" for="b-mech-kind"><span>Mechanism</span><select id="b-mech-kind">${kinds}</select></label>
      <p class="muted-note">${esc(definition.description)} <span class="kit-badge">${esc(kitBadge[definition.kitLegality])}</span></p>
      ${mount}
      ${definition.params.map(paramField).join("")}
      <button type="submit" class="button" ${holes.length === 0 ? 'disabled aria-describedby="b-mech-mount-help"' : ""}>Add ${esc(definition.name.toLowerCase())}</button>
    </form>`;
}

/** Reads the add-mechanism form back into SI parameter values. */
export function readMechanismForm(form: HTMLFormElement): Record<string, ParamValue> {
  const params: Record<string, ParamValue> = {};
  for (const field of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-param]")) {
    const name = field.dataset.param!;
    if (field.dataset.kind === "enum") {
      const numeric = Number(field.value);
      params[name] = field.value !== "" && Number.isFinite(numeric) ? numeric : field.value;
    } else {
      const value = Number(field.value);
      params[name] = field.dataset.unit === "rad" ? value / DEG : value;
    }
  }
  return params;
}

const select = (id: string, label: string, options: readonly [string, string][], value: string) =>
  `<label class="field" for="${id}"><span>${label}</span><select id="${id}">${options.map(([key, text]) => `<option value="${esc(key)}" ${key === value ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;

/** Quick Build: one-click presets and a short wizard form. */
export function quickBuildHtml(): string {
  const presets = quickBuildPresets.map((preset) => `<li><button type="button" data-action="qb-preset" data-id="${esc(preset.id)}">${esc(preset.name)}</button> <span class="muted-note">${esc(preset.description)}</span></li>`).join("");
  return `<h2 id="b-qb-title">Quick Build</h2>
    <p class="muted-note">Builds a whole robot that passes the checks, or says exactly what it left out. It replaces the current robot; Undo brings it back.</p>
    <h3>Presets</h3><ul class="preset-list">${presets}</ul>
    <form id="b-qb-form" aria-labelledby="b-qb-wizard">
      <h3 id="b-qb-wizard">Build your own</h3>
      ${select("b-qb-wheels", "Wheels", [["4", "4"], ["6", "6 (needs chain, not available yet)"], ["8", "8 (needs chain, not available yet)"]], "4")}
      ${select("b-qb-wheel", "Wheel type", Object.keys(quickBuildWheels).map((key) => [key, key]), "4in-omni")}
      ${select("b-qb-rpm", "Drive cartridge", [["200", "200 rpm (green)"], ["600", "600 rpm (blue)"]], "200")}
      ${select("b-qb-base", "Base", [["rectangular", "Rectangular (15×30 plate)"], ["compact", "Compact (plate cut to 22 holes)"], ["braced", "Braced (front C-channel)"]], "rectangular")}
      ${select("b-qb-arm", "Front mechanism", [["none", "None"], ["basic-arm-claw", "Arm with claw"], ["intake", "Intake rollers"], ["lift", "Lift"], ["elastic-arm", "Elastic striker"], ["pneumatic-arm", "Pneumatic arm (276-8750 add-on kit)"]], "none")}
      ${select("b-qb-flipper", "Flipper", [["none", "None"], ["front", "Front"], ["rear", "Rear"], ["dual", "Front and rear"]], "none")}
      <button type="submit" class="button">Build robot</button>
    </form>
    <p id="b-qb-status" role="status" aria-live="polite"></p>`;
}

export function readQuickBuildForm(form: HTMLFormElement, kit: QuickBuildConfig["kit"]): QuickBuildConfig {
  const value = (id: string) => form.querySelector<HTMLSelectElement>(`#${id}`)!.value;
  return {
    schemaVersion: 1,
    kit,
    drive: { wheels: Number(value("b-qb-wheels")) as 4 | 6 | 8, wheel: value("b-qb-wheel") as keyof typeof quickBuildWheels, cartridge_rpm: Number(value("b-qb-rpm")) as 200 | 600 },
    base: value("b-qb-base") as QuickBuildConfig["base"],
    arm: value("b-qb-arm") as QuickBuildConfig["arm"],
    flipper: value("b-qb-flipper") as QuickBuildConfig["flipper"],
  };
}

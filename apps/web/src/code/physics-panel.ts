import { SIM_PARAM_GROUPS, simParamBaseline, simParamStatus, validateSimOverrides } from "@evo/core";
import type { PlatformServices } from "@evo/platform";

export const PHYSICS_KEY = "evo.code.physics.v1";

const html = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const id = (path: string) => `c-phys-${path.replace(/[^\w]/g, "-")}`;

/**
 * Expert mode (Step 5): every editable physics parameter of the field
 * simulation, with its unit, default and provenance. Valid changes save
 * and apply from the next run; invalid ones are explained and not applied.
 */
export async function mountPhysicsPanel(container: HTMLElement, platform: PlatformServices, onChange: (overrides: Readonly<Record<string, number>>) => void): Promise<{ overrides(): Readonly<Record<string, number>> }> {
  const stored = await platform.storage.read(PHYSICS_KEY).catch(() => null);
  let overrides: Record<string, number> = validateSimOverrides(stored === null ? {} : (JSON.parse(stored) as Record<string, unknown>)).valid;

  container.innerHTML = `
    <p class="play-note">Every physics value the field simulation uses. Values marked <em>placeholder</em> are not published by VEX and are guesses until measured; values you entered on the <a href="#/calibrate">Calibrate page</a> show as <em>measured by user</em> and are the defaults here. Changes apply from the next run and are saved in this browser.</p>
    <p><button type="button" id="c-phys-reset">Reset all to defaults</button> <span id="c-phys-status" role="status" class="play-note"></span></p>
    ${SIM_PARAM_GROUPS.map((g) => `<fieldset class="phys-group"><legend>${html(g.title)}</legend>${g.params.map((p) => {
      const status = simParamStatus(p);
      return `<div class="phys-row"><label for="${id(p.path)}">${html(p.label)}${p.unit === "" ? "" : ` (${html(p.unit)})`}</label>
        <input id="${id(p.path)}" data-path="${p.path}" type="number" min="${p.min}" max="${p.max}" step="${p.step}" value="${overrides[p.path] ?? simParamBaseline(p.path)}" aria-describedby="${id(p.path)}-note">
        <span id="${id(p.path)}-note" class="phys-note">default ${simParamBaseline(p.path)}${status === undefined ? "" : `, ${html(status)}`}</span></div>`;
    }).join("")}</fieldset>`).join("")}`;
  const $ = <T extends HTMLElement>(s: string) => container.querySelector<T>(s)!;
  const changedCount = () => Object.entries(overrides).filter(([path, v]) => v !== simParamBaseline(path)).length;
  const commit = (message: string) => {
    // Keep only real changes.
    overrides = Object.fromEntries(Object.entries(overrides).filter(([path, v]) => v !== simParamBaseline(path)));
    void platform.storage.write(PHYSICS_KEY, JSON.stringify(overrides));
    onChange(overrides);
    $("#c-phys-status").textContent = message;
    for (const input of container.querySelectorAll<HTMLInputElement>("input[data-path]")) input.classList.toggle("phys-changed", overrides[input.dataset.path!] !== undefined);
  };

  container.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    const path = input.dataset.path;
    if (path === undefined) return;
    const value = input.value.trim() === "" ? Number.NaN : Number(input.value);
    const { valid, errors } = validateSimOverrides({ [path]: value });
    input.setAttribute("aria-invalid", String(errors.length > 0));
    if (errors.length > 0) { $("#c-phys-status").textContent = `${errors[0]} Not applied.`; return; }
    overrides = { ...overrides, ...valid };
    commit(`Saved. ${changedCount() === 0 ? "All values are defaults." : `${changedCount()} value${changedCount() === 1 ? "" : "s"} changed from the defaults.`}`);
  });
  container.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("button")?.id !== "c-phys-reset") return;
    overrides = {};
    for (const input of container.querySelectorAll<HTMLInputElement>("input[data-path]")) { input.value = String(simParamBaseline(input.dataset.path!)); input.removeAttribute("aria-invalid"); }
    commit("All values are back to the defaults.");
  });
  for (const input of container.querySelectorAll<HTMLInputElement>("input[data-path]")) input.classList.toggle("phys-changed", overrides[input.dataset.path!] !== undefined);
  return { overrides: () => overrides };
}

import { defaultProfile, describeBinding, describeControl, detectPadBinding, KEYBOARD_DEVICE, parseProfiles, V5_CONTROLS, type Binding, type ControlProfile, type RawPad, type V5Control } from "@evo/core";
import type { PlatformServices } from "@evo/platform";

/** Storage key for saved control profiles (one per device). */
export const CONTROLS_KEY = "evo.code.controls.v1";

export interface ControlsPanel {
  /** The saved (or default) profile for a device. */
  profile(device: string): ControlProfile;
  /** True while waiting for the input to bind; the page then ignores that input. */
  capturing(): boolean;
  /** Latest gamepad readings (polled by the page). */
  update(pads: readonly (RawPad & { readonly mapping?: string })[]): void;
  dispose(): void;
}

const html = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Controller mapping screen (Step 5): pick a device, see each V5 control's
 * binding, and change it by pressing the new key, button or stick direction.
 * Fully keyboard-operable: Change and Clear are buttons, Esc cancels a
 * capture, and profiles save per device as soon as they change. The input
 * test lists what the browser reports for each gamepad, for checking real
 * devices (V5 Controller over USB).
 */
export async function mountControlsPanel(container: HTMLElement, platform: PlatformServices): Promise<ControlsPanel> {
  let profiles = parseProfiles(await platform.storage.read(CONTROLS_KEY).catch(() => null));
  let device = KEYBOARD_DEVICE;
  let pads: readonly (RawPad & { readonly mapping?: string })[] = [];
  let capture: { control: V5Control; rest: RawPad | null } | null = null;

  container.innerHTML = `
    <p class="play-note">Choose which key, button or stick moves each V5 Controller control. Changes save for this device.</p>
    <p><label>Device <select id="c-map-device"></select></label> <button type="button" id="c-map-reset">Reset to defaults</button></p>
    <p id="c-map-status" class="play-note" role="status"></p>
    <table class="ports map-table"><caption class="visually-hidden">Control bindings</caption>
      <thead><tr><th scope="col">V5 control</th><th scope="col">Bound to</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody id="c-map-rows"></tbody></table>
    <details class="input-test"><summary>Input test (what the browser sees)</summary>
      <p class="play-note">Connect a gamepad and press a button so the browser lists it. To try a <strong>V5 Controller</strong>: with it powered off, connect it to this computer with a micro-USB cable, then press any button except Power. If it appears below, copy the report and send it with your OS and browser.</p>
      <pre id="c-pad-raw" class="code-preview" tabindex="0" aria-label="Gamepads the browser reports">No gamepads reported yet.</pre>
      <p><button type="button" id="c-pad-copy">Copy input report</button></p>
    </details>`;
  const $ = <T extends HTMLElement>(s: string) => container.querySelector<T>(s)!;
  const status = (text: string) => { $("#c-map-status").textContent = text; };

  const current = () => profiles[device] ?? defaultProfile(device);
  const save = async (profile: ControlProfile, message: string) => {
    profiles = { ...profiles, [profile.device]: profile };
    await platform.storage.write(CONTROLS_KEY, JSON.stringify(profiles));
    status(message);
  };
  const setBinding = (control: V5Control, binding: Binding | undefined) => {
    const p = current();
    const bindings = { ...p.bindings };
    if (binding === undefined) delete bindings[control];
    else {
      // One input drives one control: free it from any other control first.
      for (const c of V5_CONTROLS) if (c !== control && JSON.stringify(bindings[c]) === JSON.stringify(binding)) delete bindings[c];
      bindings[control] = binding;
    }
    void save({ ...p, bindings }, binding === undefined ? `${describeControl(control)} cleared. Saved.` : `${describeControl(control)} is now ${describeBinding(binding)}. Saved.`).then(renderRows);
  };

  const renderDevices = () => {
    const select = $<HTMLSelectElement>("#c-map-device");
    const ids = [KEYBOARD_DEVICE, ...new Set([...pads.map((p) => p.id), ...Object.keys(profiles).filter((d) => d !== KEYBOARD_DEVICE)])];
    const now = ids.map((d) => `${d}`).join("\n");
    if (select.dataset.ids === now) return;
    select.dataset.ids = now;
    select.innerHTML = ids.map((d) => `<option value="${html(d)}"${d === device ? " selected" : ""}>${d === KEYBOARD_DEVICE ? "Keyboard" : html(d)}${d !== KEYBOARD_DEVICE && !pads.some((p) => p.id === d) ? " (not connected)" : ""}</option>`).join("");
  };
  const renderRows = () => {
    const p = current();
    $("#c-map-rows").innerHTML = V5_CONTROLS.map((c) => {
      const waiting = capture?.control === c;
      const label = describeControl(c);
      const bound = waiting ? (device === KEYBOARD_DEVICE ? "Press a key… (Esc cancels)" : "Press a button or move a stick… (Esc cancels)") : describeBinding(p.bindings[c]);
      return `<tr${waiting ? ' class="capturing"' : ""}><th scope="row">${html(label)}</th><td>${html(bound)}</td><td><button type="button" data-change="${c}" aria-label="Change ${html(label)}">${waiting ? "Cancel" : "Change"}</button> <button type="button" data-clear="${c}" aria-label="Clear ${html(label)}"${p.bindings[c] === undefined ? " disabled" : ""}>Clear</button></td></tr>`;
    }).join("");
  };
  const render = () => { renderDevices(); renderRows(); };

  const stopCapture = (message?: string) => {
    const control = capture?.control;
    capture = null;
    window.removeEventListener("keydown", onCaptureKey, true);
    renderRows();
    if (message !== undefined) status(message);
    if (control !== undefined) container.querySelector<HTMLButtonElement>(`[data-change="${control}"]`)?.focus();
  };
  // Capture phase, so the key never reaches the Controller or the page.
  const onCaptureKey = (event: KeyboardEvent) => {
    if (capture === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape") { stopCapture("Change cancelled."); return; }
    if (device !== KEYBOARD_DEVICE) return;
    if (event.key === "Tab") { stopCapture("Change cancelled (Tab cannot be bound, so keyboard users can always move on)."); return; }
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const control = capture.control;
    stopCapture();
    setBinding(control, { kind: "key", key });
  };
  const startCapture = (control: V5Control) => {
    const pad = pads.find((p) => p.id === device) ?? null;
    if (device !== KEYBOARD_DEVICE && pad === null) { status("Connect this gamepad (press one of its buttons) before changing its controls."); return; }
    capture = { control, rest: pad };
    window.addEventListener("keydown", onCaptureKey, true);
    renderRows();
    status(device === KEYBOARD_DEVICE ? `Press the key for ${describeControl(control)}. Esc cancels.` : `Press the button or move the stick for ${describeControl(control)}. Esc cancels.`);
    container.querySelector<HTMLButtonElement>(`[data-change="${control}"]`)?.focus();
  };

  container.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest("button");
    if (target === null) return;
    const change = target.dataset.change as V5Control | undefined;
    const clear = target.dataset.clear as V5Control | undefined;
    if (change !== undefined) { if (capture?.control === change) stopCapture("Change cancelled."); else { if (capture !== null) stopCapture(); startCapture(change); } }
    if (clear !== undefined) setBinding(clear, undefined);
    if (target.id === "c-map-reset") {
      void save(defaultProfile(device), `${device === KEYBOARD_DEVICE ? "Keyboard" : "This gamepad"} is back to the default controls. Saved.`).then(renderRows);
    }
    if (target.id === "c-pad-copy") {
      const report = JSON.stringify({ userAgent: navigator.userAgent, gamepads: pads.map((p) => ({ id: p.id, mapping: p.mapping ?? "unknown", axes: p.axes.length, buttons: p.buttons.length })) }, null, 2);
      void (navigator.clipboard?.writeText(report) ?? Promise.reject(new Error("no clipboard"))).then(
        () => status("Input report copied."),
        () => status("Could not copy; select the text in the input test and copy it instead."),
      );
    }
  });
  container.addEventListener("change", (event) => {
    const select = event.target as HTMLSelectElement;
    if (select.id !== "c-map-device") return;
    if (capture !== null) stopCapture();
    device = select.value;
    status("");
    renderRows();
  });

  render();
  return {
    profile: (d) => profiles[d] ?? defaultProfile(d),
    capturing: () => capture !== null,
    update(next) {
      pads = next;
      renderDevices();
      const raw = next.length === 0 ? "No gamepads reported yet." : next.map((p, i) => `#${i} ${p.id}\n  mapping: ${p.mapping === undefined || p.mapping === "" ? "(none)" : p.mapping}\n  axes: ${p.axes.map((v) => v.toFixed(2)).join(" ")}\n  buttons pressed: ${p.buttons.flatMap((v, j) => (v > 0 ? [`${j}${v < 1 ? `(${v.toFixed(2)})` : ""}`] : [])).join(" ") || "none"}`).join("\n");
      const pre = $("#c-pad-raw");
      if (pre.textContent !== raw) pre.textContent = raw;
      if (capture !== null && capture.rest !== null) {
        const pad = next.find((p) => p.id === device);
        const binding = pad === undefined ? null : detectPadBinding(capture.rest, pad);
        if (binding !== null) {
          const control = capture.control;
          stopCapture();
          setBinding(control, binding);
        }
      }
    },
    dispose() { window.removeEventListener("keydown", onCaptureKey, true); },
  };
}

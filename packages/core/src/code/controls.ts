import defaults from "../../data/input-controls.json";
import { CONTROLLER_BUTTONS, type ControllerState } from "./v5-bridge.js";

/**
 * Remappable controls for the V5 Controller (Step 5 "Controller mapping
 * screen"). Each V5 stick direction ("axis3+", "axis3-", …) and each button
 * is one control, bound to a key, a gamepad button or one direction of a
 * gamepad axis. A V5 axis reads (plus − minus) × 100, so keys, sticks and
 * triggers all map the same way and any control can be rebound on its own.
 */
export const V5_AXIS_CONTROLS = ["axis1+", "axis1-", "axis2+", "axis2-", "axis3+", "axis3-", "axis4+", "axis4-"] as const;
export const V5_CONTROLS = [...V5_AXIS_CONTROLS, ...CONTROLLER_BUTTONS] as const;
export type V5Control = (typeof V5_CONTROLS)[number];

export type Binding =
  | { readonly kind: "key"; readonly key: string }
  | { readonly kind: "button"; readonly index: number }
  | { readonly kind: "axis"; readonly index: number; readonly sign: 1 | -1 };

/** "keyboard" or a gamepad's id string (as the browser reports it). */
export interface ControlProfile {
  readonly schemaVersion: 1;
  readonly device: string;
  readonly bindings: Readonly<Partial<Record<V5Control, Binding>>>;
}

/** Raw reading of one gamepad (same shape as the platform's GamepadState). */
export interface RawPad {
  readonly id: string;
  readonly axes: readonly number[];
  readonly buttons: readonly number[];
}

export const KEYBOARD_DEVICE = "keyboard";
export const CONTROL_THRESHOLDS = { deadzone: defaults.deadzone, button: defaults.buttonThreshold, capture: defaults.captureThreshold } as const;

export function defaultProfile(device: string): ControlProfile {
  const bindings: Partial<Record<V5Control, Binding>> = {};
  if (device === KEYBOARD_DEVICE) {
    for (const [control, key] of Object.entries(defaults.keyboard)) bindings[control as V5Control] = { kind: "key", key };
  } else {
    for (const [control, b] of Object.entries(defaults.standardGamepad) as [V5Control, { axis?: number; sign?: number; button?: number }][]) {
      bindings[control] = b.button !== undefined ? { kind: "button", index: b.button } : { kind: "axis", index: b.axis!, sign: b.sign === -1 ? -1 : 1 };
    }
  }
  return { schemaVersion: 1, device, bindings };
}

/** How strongly (0–1) a binding is active. */
function strength(binding: Binding | undefined, keys: ReadonlySet<string>, pad: RawPad | null): number {
  if (binding === undefined) return 0;
  if (binding.kind === "key") return keys.has(binding.key) ? 1 : 0;
  if (pad === null) return 0;
  if (binding.kind === "button") return pad.buttons[binding.index] ?? 0;
  const v = (pad.axes[binding.index] ?? 0) * binding.sign;
  return v < CONTROL_THRESHOLDS.deadzone ? 0 : Math.min(1, v);
}

/** The V5 Controller state that `profile` produces from held keys or a gamepad reading. */
export function readControls(profile: ControlProfile, keys: ReadonlySet<string>, pad: RawPad | null): ControllerState {
  const s = (c: V5Control) => strength(profile.bindings[c], keys, pad);
  const axis = (n: 1 | 2 | 3 | 4) => Math.round((s(`axis${n}+`) - s(`axis${n}-`)) * 100);
  const buttons = new Set<string>(CONTROLLER_BUTTONS.filter((b) => s(b) >= CONTROL_THRESHOLDS.button));
  return { axes: [axis(1), axis(2), axis(3), axis(4)], buttons };
}

/** Merges two controller states: the larger axis value wins, buttons are combined. */
export function mergeControls(a: ControllerState, b: ControllerState): ControllerState {
  const pick = (x: number, y: number) => (Math.abs(y) > Math.abs(x) ? y : x);
  return { axes: [pick(a.axes[0], b.axes[0]), pick(a.axes[1], b.axes[1]), pick(a.axes[2], b.axes[2]), pick(a.axes[3], b.axes[3])], buttons: new Set([...a.buttons, ...b.buttons]) };
}

/**
 * For "press the input you want": the gamepad input that changed most since
 * `rest` (a button pressed, or an axis moved past the capture threshold), or
 * null if nothing has yet.
 */
export function detectPadBinding(rest: RawPad, now: RawPad): Binding | null {
  let best: Binding | null = null;
  let amount: number = CONTROL_THRESHOLDS.capture;
  now.buttons.forEach((v, i) => {
    const change = v - (rest.buttons[i] ?? 0);
    if (change >= amount) { amount = change; best = { kind: "button", index: i }; }
  });
  now.axes.forEach((v, i) => {
    const change = v - (rest.axes[i] ?? 0);
    if (Math.abs(change) >= amount) { amount = Math.abs(change); best = { kind: "axis", index: i, sign: change > 0 ? 1 : -1 }; }
  });
  return best;
}

/** Short, human-readable name for a binding ("W", "Button 4", "Axis 1 −"). */
export function describeBinding(binding: Binding | undefined): string {
  if (binding === undefined) return "Not set";
  if (binding.kind === "key") return binding.key === " " ? "Space" : binding.key.length === 1 ? binding.key.toUpperCase() : binding.key;
  if (binding.kind === "button") return `Button ${binding.index}`;
  return `Axis ${binding.index} ${binding.sign > 0 ? "+" : "−"}`;
}

/** A label for a control ("Axis 3 up/forward (+)", "L1"). */
export function describeControl(control: V5Control): string {
  const m = /^axis(\d)([+-])$/.exec(control);
  if (m === null) return control;
  const names: Record<string, [string, string]> = { "1": ["right", "left"], "2": ["up", "down"], "3": ["up", "down"], "4": ["right", "left"] };
  const [plus, minus] = names[m[1]!]!;
  const stick = m[1] === "1" || m[1] === "2" ? "right stick" : "left stick";
  return `Axis ${m[1]} ${m[2] === "+" ? plus : minus} (${stick}, ${m[2] === "+" ? "+" : "−"})`;
}

/** Parses stored profiles, dropping anything malformed. */
export function parseProfiles(text: string | null): Record<string, ControlProfile> {
  if (text === null) return {};
  try {
    const raw = JSON.parse(text) as Record<string, ControlProfile>;
    const out: Record<string, ControlProfile> = {};
    for (const [device, p] of Object.entries(raw)) {
      if (p?.schemaVersion !== 1 || typeof p.bindings !== "object") continue;
      const bindings: Partial<Record<V5Control, Binding>> = {};
      for (const c of V5_CONTROLS) {
        const b = p.bindings[c];
        if (b?.kind === "key" && typeof b.key === "string") bindings[c] = { kind: "key", key: b.key };
        else if (b?.kind === "button" && Number.isInteger(b.index)) bindings[c] = { kind: "button", index: b.index };
        else if (b?.kind === "axis" && Number.isInteger(b.index) && (b.sign === 1 || b.sign === -1)) bindings[c] = { kind: "axis", index: b.index, sign: b.sign };
      }
      out[device] = { schemaVersion: 1, device, bindings };
    }
    return out;
  } catch {
    return {};
  }
}

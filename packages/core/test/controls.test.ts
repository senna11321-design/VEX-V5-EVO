import { describe, expect, it } from "vitest";
import { defaultProfile, describeBinding, detectPadBinding, KEYBOARD_DEVICE, mergeControls, parseProfiles, readControls, type ControlProfile } from "../src/index.js";

const pad = (axes: number[], pressed: number[] = []) => ({ id: "pad", axes, buttons: Array.from({ length: 16 }, (_, i) => (pressed.includes(i) ? 1 : 0)) });
const none = new Set<string>();

describe("V5 control mapping", () => {
  it("default keyboard: W and D give axis 3 = 100 and axis 4 = 100; Q is L1", () => {
    const state = readControls(defaultProfile(KEYBOARD_DEVICE), new Set(["w", "d", "q"]), null);
    expect(state.axes).toEqual([0, 0, 100, 100]);
    expect([...state.buttons]).toEqual(["L1"]);
  });

  it("opposite keys cancel (W + S = 0)", () => {
    expect(readControls(defaultProfile(KEYBOARD_DEVICE), new Set(["w", "s"]), null).axes[2]).toBe(0);
  });

  it("default gamepad: left stick up (axis 1 = −0.5) → V5 axis 3 = 50; right stick right 0.25 → axis 1 = 25", () => {
    // Standard mapping, y down: up is negative. axis3+ = axis 1 × −1 = 0.5 → 50.
    const state = readControls(defaultProfile("pad"), none, pad([0, -0.5, 0.25, 0], [0, 12]));
    expect(state.axes).toEqual([25, 0, 50, 0]);
    expect([...state.buttons].sort()).toEqual(["A", "Up"]);
  });

  it("ignores stick drift inside the dead zone (0.05 < 0.08)", () => {
    expect(readControls(defaultProfile("pad"), none, pad([0.05, -0.05, 0, 0])).axes).toEqual([0, 0, 0, 0]);
  });

  it("a remapped profile moves a control to another input", () => {
    const base = defaultProfile(KEYBOARD_DEVICE);
    const profile: ControlProfile = { ...base, bindings: { ...base.bindings, L1: { kind: "key", key: " " } } };
    expect([...readControls(profile, new Set([" "]), null).buttons]).toEqual(["L1"]);
    expect(readControls(profile, new Set(["q"]), null).buttons.size).toBe(0);
    expect(describeBinding(profile.bindings.L1)).toBe("Space");
  });

  it("detects the input pressed for rebinding (button, or the larger axis move with its sign)", () => {
    const rest = pad([0, 0, 0, 0]);
    expect(detectPadBinding(rest, pad([0.3, 0, 0, 0]))).toBeNull();
    expect(detectPadBinding(rest, pad([0, 0, 0, 0], [5]))).toEqual({ kind: "button", index: 5 });
    expect(detectPadBinding(rest, pad([0.2, 0, 0, -0.9]))).toEqual({ kind: "axis", index: 3, sign: -1 });
    // A trigger that rests at −1 (some browsers) is detected by its change, not its value.
    expect(detectPadBinding(pad([0, 0, 0, 0, -1]), pad([0, 0, 0, 0, 0.2]))).toEqual({ kind: "axis", index: 4, sign: 1 });
  });

  it("merges keyboard and gamepad: the larger axis wins, buttons combine", () => {
    const merged = mergeControls({ axes: [0, 0, 100, 0], buttons: new Set(["A"]) }, { axes: [30, 0, -40, 0], buttons: new Set(["B"]) });
    expect(merged.axes).toEqual([30, 0, 100, 0]);
    expect([...merged.buttons].sort()).toEqual(["A", "B"]);
  });

  it("stored profiles round-trip, and malformed entries are dropped", () => {
    const p = defaultProfile("pad");
    const parsed = parseProfiles(JSON.stringify({ pad: p, bad: { schemaVersion: 2 }, odd: { schemaVersion: 1, bindings: { L1: { kind: "axis", index: 1, sign: 3 }, A: { kind: "key", key: "x" } } } }));
    expect(parsed.pad).toEqual(p);
    expect(parsed.bad).toBeUndefined();
    expect(parsed.odd!.bindings).toEqual({ A: { kind: "key", key: "x" } });
    expect(parseProfiles("not json")).toEqual({});
  });
});

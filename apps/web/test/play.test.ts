// @vitest-environment jsdom
import axe from "axe-core";
import type { PlatformServices } from "@evo/platform";
import { describe, expect, it } from "vitest";
import { mountPlay } from "../src/play/app.js";

function platform(): PlatformServices {
  const values = new Map<string, string>();
  return {
    storage: { read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } },
    input: { readGamepads: async () => [] },
    files: { open: async () => null, save: async () => undefined },
  };
}

/** Mounts the field with a manual frame clock (no WebGL view in jsdom). */
async function mount() {
  document.body.innerHTML = `<main id="app"></main>`;
  const root = document.querySelector<HTMLElement>("#app")!;
  const frames: ((t: number) => void)[] = [];
  const handle = await mountPlay({ root, platform: platform(), schedule: (cb) => frames.push(cb) });
  let now = 0;
  /** Advances simulated wall time in 1/60 s frames. */
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 60); i += 1) {
      now += 1000 / 60;
      frames.shift()?.(now);
    }
  };
  return { root, handle, run };
}

describe("Override field page", () => {
  it("drives the robot forward while W is held", async () => {
    const { handle, run } = await mount();
    run(0.1);
    const start = handle.field!.snapshot().robots[0]!.position_m.x;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(1);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    expect(handle.field!.snapshot().robots[0]!.position_m.x - start).toBeGreaterThan(0.3);
    handle.dispose();
  });

  it("runs the match phases and announces them, ignoring the keyboard in Autonomous", async () => {
    const { root, handle, run } = await mount();
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    expect(handle.match.phase).toBe("autonomous");
    expect(root.querySelector("#p-time")!.textContent).toBe("0:15");
    const start = handle.field!.snapshot().robots[0]!.position_m.x;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(1);
    expect(Math.abs(handle.field!.snapshot().robots[0]!.position_m.x - start)).toBeLessThan(0.01);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    run(14.5);
    expect(handle.match.phase).toBe("driver");
    expect(root.querySelector("#p-status")!.textContent).toBe("Driver Control.");
    handle.dispose();
  });

  it("shows scores as text with labels and has no axe violations", async () => {
    const { root, handle, run } = await mount();
    run(0.1);
    expect(root.querySelector(".red-score")!.textContent).toMatch(/Red\s*0/);
    expect(root.querySelector("#p-toggles")!.textContent).toContain("red1 neutral");
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  });
});

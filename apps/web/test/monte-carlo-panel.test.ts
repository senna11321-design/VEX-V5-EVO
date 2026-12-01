// @vitest-environment jsdom
import axe from "axe-core";
import type { TrialResult } from "@evo/core";
import { describe, expect, it } from "vitest";
import { mountMonteCarloPanel } from "../src/code/monte-carlo-panel.js";

const trial = (index: number, dx_mm: number, score = 0, error?: string): TrialResult => ({ index, end: { x_m: 1 + dx_mm / 1000, y_m: 1, heading_rad: 0 }, score, ...(error === undefined ? {} : { error }) });

describe("Monte Carlo panel", () => {
  it("starts with the chosen runs and seed, reports the rate and 95 % interval, and re-judges when the rule changes", async () => {
    document.body.innerHTML = `<main id="p"></main>`;
    const root = document.querySelector<HTMLElement>("#p")!;
    const calls: [number, number][] = [];
    const panel = mountMonteCarloPanel(root, (runs, seed) => { calls.push([runs, seed]); return true; });
    const input = (id: string, value: string) => { const el = root.querySelector<HTMLInputElement>(id)!; el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
    input("#c-mc-runs", "4");
    input("#c-mc-seed", "9");
    root.querySelector<HTMLButtonElement>("#c-mc-start")!.click();
    expect(calls).toEqual([[4, 9]]);
    expect(root.querySelector<HTMLButtonElement>("#c-mc-start")!.disabled).toBe(true);
    const all = [trial(0, 0, 2), trial(1, 30, 2), trial(2, 80, 0), trial(3, 0, 2, "Line 3: NameError: name 'x' is not defined")];
    all.forEach((t, i) => panel.trial(t, i + 1, 4));
    panel.finished(all, false);
    // 2 of 4 within 50 mm (run 4 errored). Wilson 95 %: 2/4 → 15 % to 85 %.
    expect(root.querySelector("#c-mc-summary")!.textContent).toMatch(/2 of 4 runs succeeded \(50 %\)\. 95 % confidence interval: 15 % to 85 %\./);
    expect(root.querySelector("#c-mc-summary")!.textContent).toMatch(/1 run stopped with a program error/);
    expect(root.querySelector("#c-mc-rows")!.textContent).toMatch(/✗ Fail: Line 3: NameError/);
    // Change the rule to "red scores at least 2": runs 1 and 2 pass, the errored run still fails.
    root.querySelector<HTMLInputElement>("#c-mc-score")!.click();
    input("#c-mc-points", "2");
    expect(root.querySelector("#c-mc-summary")!.textContent).toMatch(/2 of 4 runs succeeded/);
    input("#c-mc-points", "0");
    expect(root.querySelector("#c-mc-summary")!.textContent).toMatch(/3 of 4 runs succeeded/);
    expect(root.querySelector<HTMLButtonElement>("#c-mc-start")!.disabled).toBe(false);
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });

  it("rejects out-of-range runs without starting", () => {
    document.body.innerHTML = `<main id="p"></main>`;
    const root = document.querySelector<HTMLElement>("#p")!;
    let started = false;
    mountMonteCarloPanel(root, () => { started = true; return true; });
    root.querySelector<HTMLInputElement>("#c-mc-runs")!.value = "0";
    root.querySelector<HTMLButtonElement>("#c-mc-start")!.click();
    expect(started).toBe(false);
    expect(root.querySelector("#c-mc-progress")!.textContent).toMatch(/between 1 and/);
  });
});

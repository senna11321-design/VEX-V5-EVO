// @vitest-environment jsdom
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import { mountTournament } from "../src/tournament/app.js";

function mount() {
  const root = document.createElement("main");
  document.body.replaceChildren(root);
  const handle = mountTournament({ root, yieldToPage: async () => {}, stepsPerSlice: 2400 });
  return { root, handle };
}

const set = (root: HTMLElement, id: string, value: string) => {
  const el = root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
  el.value = value;
};

describe("tournament page", () => {
  it("has labelled controls and no axe violations before a run", async () => {
    const { root } = mount();
    for (const id of ["tour-teams", "tour-matches", "tour-seed", "tour-length", "tour-bar"]) {
      expect(root.querySelector(`label[for="${id}"]`), id).not.toBeNull();
    }
    const report = await axe.run(root, { rules: { "color-contrast": { enabled: false } } });
    expect(report.violations.map((v) => v.id)).toEqual([]);
  });

  it("rejects an out-of-range Team count with an error message", () => {
    const { root, handle } = mount();
    set(root, "tour-teams", "3");
    root.querySelector<HTMLFormElement>("#tour-form")!.requestSubmit();
    expect(root.querySelector("#tour-error")!.textContent).toMatch(/Teams must be a whole number from 4 to 40/);
    expect(handle.running).toBeNull();
  });

  it("plays a short 4-Team tournament and fills in results and rankings", async () => {
    const { root, handle } = mount();
    set(root, "tour-teams", "4");
    set(root, "tour-matches", "1");
    set(root, "tour-length", "short");
    root.querySelector<HTMLFormElement>("#tour-form")!.requestSubmit();
    expect(root.querySelector<HTMLButtonElement>("#tour-start")!.disabled).toBe(true);
    await handle.running;
    expect(handle.results).toHaveLength(1);
    const rows = root.querySelectorAll("#tour-rankings tbody tr");
    expect(rows).toHaveLength(4);
    expect(root.querySelector("#tour-results tbody")!.textContent).toMatch(/Q1/);
    expect(root.querySelector("#tour-status")!.textContent).toMatch(/Qualification complete: 1 Matches/);
    expect(root.querySelector<HTMLProgressElement>("#tour-bar")!.value).toBe(1);
    expect(root.querySelector<HTMLButtonElement>("#tour-start")!.disabled).toBe(false);
    const report = await axe.run(root, { rules: { "color-contrast": { enabled: false } } });
    expect(report.violations.map((v) => v.id)).toEqual([]);
  }, 120_000);
});

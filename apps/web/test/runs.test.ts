// @vitest-environment jsdom
import Ajv2020 from "ajv/dist/2020.js";
import axe from "axe-core";
import comparisonSchema from "../../../docs/schemas/run-comparison.schema.json";
import type { RunEvent, RunRecord } from "@evo/core";
import type { FileSaveRequest, PlatformServices } from "@evo/platform";
import { describe, expect, it } from "vitest";
import { mountRuns } from "../src/runs/app.js";
import { deltaText, percentText } from "../src/runs/format.js";
import { listRuns, readPinnedBaseline, saveRun } from "../src/runs/store.js";

function run(id: string, label: string, createdAt: string, duration_ms: number, completed: boolean, splits: [string, number][], events: RunEvent[]): RunRecord {
  return {
    schemaVersion: 1,
    documentType: "evo-run",
    id,
    label,
    robot: { assemblyId: "sample", assemblyName: "Sample drive base", hash: "h" },
    kind: "driving-skills",
    createdAt,
    seed: 0,
    duration_ms,
    completed,
    splits: splits.map(([splitId, t_ms]) => ({ id: splitId, label: splitId === "split-1" ? "Split 1" : "Split 2", t_ms })),
    events,
  };
}

// Same numbers as the core fixture (packages/core/test/runs.test.ts): B is fastest, A is 1.50 s slower, C incomplete.
const runA = run("run-a", "Attempt A", "2026-11-01T10:00:00.000Z", 60000, true, [["split-1", 4000], ["split-2", 21000]], [
  { t_ms: 2000, kind: "action", action: "grab", target: "goal-1" },
  { t_ms: 20500, kind: "action", action: "stack", target: "goal-1" },
]);
const runB = run("run-b", "Attempt B", "2026-11-01T10:05:00.000Z", 58500, true, [["split-1", 4500], ["split-2", 19000]], [
  { t_ms: 2400, kind: "action", action: "grab", target: "goal-1" },
  { t_ms: 18800, kind: "action", action: "stack", target: "goal-1" },
]);
const runC = run("run-c", "Attempt, \"C\"", "2026-11-01T10:10:00.000Z", 30000, false, [["split-1", 3800]], []);

async function mount(records: RunRecord[] = [runA, runB, runC]) {
  const values = new Map<string, string>();
  const saves: FileSaveRequest[] = [];
  const services: PlatformServices = {
    storage: { read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } },
    input: { readGamepads: async () => [] },
    files: { open: async () => null, save: async (request) => { saves.push(request); } },
  };
  for (const record of records) await saveRun(services.storage, record);
  document.body.innerHTML = `<main id="app"></main>`;
  const root = document.querySelector<HTMLElement>("#app")!;
  const handle = await mountRuns({ root, platform: services });
  return { root, handle, services, saves };
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
/** A table row's cells joined by " | ". */
const rowText = (table: Element, first: string) => {
  const row = [...table.querySelectorAll("tbody tr")].find((tr) => text(tr.children[0]!).startsWith(first))!;
  return [...row.children].map((cell) => text(cell)).join(" | ");
};
const button = (root: HTMLElement, name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name)!;

describe("delta text", () => {
  it("says faster or slower in words with an arrow, never colour alone", () => {
    expect(deltaText(-420)).toEqual({ direction: "better", icon: "▼", text: "−0.42 s faster" });
    expect(deltaText(180)).toEqual({ direction: "worse", icon: "▲", text: "+0.18 s slower" });
    expect(deltaText(-4)).toEqual({ direction: "same", icon: "=", text: "0.00 s, same" });
    expect(deltaText(-400, { better: "earlier", worse: "later" }).text).toBe("−0.40 s earlier");
    expect(percentText(2.5641)).toBe("+2.6 %");
  });
});

describe("runs page", () => {
  it("lists saved runs and compares them with the fastest complete run", async () => {
    const { root, handle } = await mount();
    expect(root.querySelectorAll(".runs-table tbody tr")).toHaveLength(3);
    expect(handle.comparison!.baseline).toEqual({ runId: "run-b", mode: "fastest" });
    const totals = [...root.querySelectorAll("table")].find((t) => text(t.querySelector("caption")).startsWith("Total time"))!;
    expect(rowText(totals, "Attempt A")).toBe("Attempt A | 60.00 s | #2 | ▲ +1.50 s slower (+2.6 %)");
    expect(text(totals)).toContain("Not ranked (incomplete)");
    expect(text(totals)).toContain("This run is incomplete; no time comparison. Score at 30.00 s");
    const segments = [...root.querySelectorAll("table")].find((t) => text(t.querySelector("caption")).startsWith("Segments"))!;
    // Split 2 segment: A 17.00 s vs B 14.50 s = +2.50 s; C did not reach it.
    expect(rowText(segments, "Split 2")).toBe("Split 2 | 17.00 s ▲ +2.50 s slower | 14.50 s ★ BEST | Not reached | 14.50 s");
    expect(text(root)).toContain("Sum of best segments (frankensplit): 57.30 s");
    const actions = [...root.querySelectorAll("table")].find((t) => text(t.querySelector("caption")).includes("Action timing: Attempt A"))!;
    expect(rowText(actions, "grab")).toBe("grab goal-1 #1 | 2.00 s | 2.40 s | ▼ \u22120.40 s earlier");
    expect(root.querySelector(".timeline")!.getAttribute("role")).toBe("img");
    expect(root.querySelector(".timeline")!.getAttribute("aria-label")).toMatch(/Timeline from 0 to 60.00 s/);
  });

  it("renames a run with the keyboard form, keeping its id", async () => {
    const { root, services } = await mount();
    button(root, "Rename Attempt A").click();
    const input = root.querySelector<HTMLInputElement>("#r-rename-input")!;
    expect(document.activeElement).toBe(input);
    // The current label is selected, so typing replaces it.
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Attempt A".length]);
    input.value = "";
    input.form!.requestSubmit();
    expect(text(root.querySelector("#r-rename-error"))).toMatch(/Enter a label/);
    root.querySelector<HTMLInputElement>("#r-rename-input")!.value = "Best line";
    root.querySelector<HTMLInputElement>('input[name="team"]')!.value = "1234A";
    root.querySelector<HTMLInputElement>("#r-rename-input")!.form!.requestSubmit();
    await flush();
    const stored = (await listRuns(services.storage)).runs.find((r) => r.id === "run-a")!;
    expect(stored.label).toBe("Best line");
    expect(stored.team).toEqual({ number: "1234A" });
    expect(text(root.querySelector("#r-status"))).toBe("Renamed to Best line.");
    expect(document.activeElement).toBe(button(root, "Rename Best line"));
  });

  it("pins a baseline and uses it", async () => {
    const { root, handle, services } = await mount();
    button(root, "Pin Attempt A as baseline").click();
    await flush();
    expect(await readPinnedBaseline(services.storage)).toBe("run-a");
    expect(handle.comparison!.baseline).toEqual({ runId: "run-a", mode: "pinned" });
    expect(button(root, "Unpin Attempt A as baseline").getAttribute("aria-pressed")).toBe("true");
    // Opening the page again keeps using the pinned baseline.
    const again = await mountRuns({ root, platform: services });
    expect(again.comparison!.baseline).toEqual({ runId: "run-a", mode: "pinned" });
  });

  it("deletes only after confirmation, and Escape cancels", async () => {
    const { root, services } = await mount();
    button(root, "Delete Attempt B").click();
    expect(text(root.querySelector('[role="alert"]'))).toContain("This cannot be undone");
    expect(document.activeElement?.id).toBe("r-cancel-delete");
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect((await listRuns(services.storage)).runs).toHaveLength(3);
    button(root, "Delete Attempt B").click();
    button(root, "Delete run").click();
    await flush();
    expect((await listRuns(services.storage)).runs.map((r) => r.id)).toEqual(["run-a", "run-c"]);
    expect(text(root.querySelector("#r-status"))).toBe("Deleted Attempt B.");
  });

  it("explains when there is no baseline (no complete run selected)", async () => {
    const { root } = await mount();
    for (const id of ["run-a", "run-b"]) {
      const box = root.querySelector<HTMLInputElement>(`[data-select="${id}"]`)!;
      box.checked = false;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    }
    expect(text(root.querySelector(".helper-card"))).toMatch(/None of the selected runs is complete/);
  });

  it("exports the comparison as JSON and CSV through the FilePort", async () => {
    const { root, saves, handle } = await mount();
    root.querySelector<HTMLButtonElement>("#r-export-json")!.click();
    root.querySelector<HTMLButtonElement>("#r-export-csv")!.click();
    await flush();
    expect(saves.map((s) => [s.suggestedName, s.mimeType])).toEqual([["evo-run-comparison.json", "application/json"], ["evo-run-comparison.csv", "text/csv"]]);
    const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    expect(JSON.parse(decode(saves[0]!.bytes))).toEqual(JSON.parse(JSON.stringify(handle.comparison)));
    const validate = new Ajv2020({ strict: true, allowUnionTypes: true }).compile(comparisonSchema);
    expect(validate(JSON.parse(decode(saves[0]!.bytes))), JSON.stringify(validate.errors)).toBe(true);
    expect(decode(saves[1]!.bytes)).toContain('"Attempt, ""C"""');
    expect(text(root.querySelector("#r-status"))).toBe("Exported evo-run-comparison.csv.");
  });

  it("shows an empty state, and every control is labelled (axe, no violations)", async () => {
    const empty = await mount([]);
    expect(text(empty.root)).toContain("No runs saved yet");
    expect((await axe.run(empty.root, { resultTypes: ["violations"] })).violations.map((v) => v.id)).toEqual([]);
    const { root } = await mount();
    button(root, "Rename Attempt A").click();
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    for (const control of root.querySelectorAll("button, input, select")) {
      expect(control.tagName === "BUTTON" || control.closest("label") !== null || control.hasAttribute("aria-label")).toBe(true);
    }
  });

  it("handles a single run: it is its own baseline and the timeline asks for a second run", async () => {
    const { root, handle } = await mount([runA]);
    expect(handle.comparison!.baseline.runId).toBe("run-a");
    expect(text(root)).toContain("Select a second run to see both runs on one timeline.");
    expect(handle.comparison!.frankensplit.possibleSaving_ms).toBe(0);
  });

  it("falls back to the fastest run when the pinned baseline is deleted, and says so", async () => {
    const { root, handle, services } = await mount();
    button(root, "Pin Attempt A as baseline").click();
    await flush();
    expect(handle.comparison!.baseline.runId).toBe("run-a");
    button(root, "Delete Attempt A").click();
    button(root, "Delete run").click();
    await flush();
    expect(await readPinnedBaseline(services.storage)).toBeNull();
    expect(handle.comparison!.baseline).toEqual({ runId: "run-b", mode: "fastest" });
    expect(root.querySelector<HTMLSelectElement>("#r-mode")!.value).toBe("fastest");
    expect(text(root.querySelector("#r-status"))).toBe("Deleted Attempt A, the pinned baseline. Now comparing with the fastest complete run.");
  });

  it("keeps very long labels in full (wrapped, not cut) in the list and the names of its buttons", async () => {
    const long = "Skills attempt with the new six-wheel drive and a very long description ".repeat(3).trim();
    const { root } = await mount([{ ...runA, label: long }, runB]);
    expect(text(root.querySelector(".runs-table tbody th"))).toBe(long);
    expect(button(root, `Rename ${long}`)).toBeDefined();
  });
});

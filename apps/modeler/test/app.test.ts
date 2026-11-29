// @vitest-environment jsdom
import axe from "axe-core";
import { createDefaultPartDesign, PolygonExtrusionBackend, type PartDesignV1 } from "@evo/core";
import type { FilePort, PlatformServices } from "@evo/platform";
import { beforeEach, describe, expect, it } from "vitest";
import { AUTOSAVE_KEY, mountPartLab, type PartLabHandle } from "../src/app.js";

function memoryPlatform(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  const saved: { name: string; bytes: Uint8Array }[] = [];
  const files: FilePort = {
    open: async () => null,
    save: async (request) => {
      saved.push({ name: request.suggestedName, bytes: request.bytes });
    },
  };
  const platform: PlatformServices = {
    storage: {
      read: async (key) => values.get(key) ?? null,
      write: async (key, value) => {
        values.set(key, value);
      },
      remove: async (key) => {
        values.delete(key);
      },
    },
    input: { readGamepads: async () => [] },
    files,
  };
  return { platform, values, saved };
}

async function mount(seed?: Record<string, string>) {
  document.body.innerHTML = `<div id="app"></div>`;
  const root = document.querySelector<HTMLElement>("#app")!;
  const memory = memoryPlatform(seed);
  const handle = await mountPartLab({ root, platform: memory.platform, backend: new PolygonExtrusionBackend(), simulatorUrl: "http://localhost:5173/", openWindow: () => undefined });
  return { root, handle, ...memory };
}

async function expectNoAxeViolations(root: HTMLElement): Promise<void> {
  // jsdom has no layout, so axe reports colour contrast as "incomplete", not as a pass;
  // contrast is checked manually in a real browser (see docs/MODELER.md).
  const result = await axe.run(root, { resultTypes: ["violations"] });
  expect(result.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
}

const click = (root: HTMLElement, selector: string) => root.querySelector<HTMLElement>(selector)!.click();
const key = (target: Element, init: KeyboardEventInit) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
const change = (input: HTMLInputElement | HTMLSelectElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("change", { bubbles: true }));
};

describe("Part Lab editor", () => {
  let handle: PartLabHandle;
  let root: HTMLElement;
  beforeEach(async () => {
    ({ handle, root } = await mount());
  });

  it("has no automated accessibility violations on the part, edit, and print panels", async () => {
    await expectNoAxeViolations(root);
    click(root, '[data-action="add"][data-type="holePattern"]');
    await expectNoAxeViolations(root);
    click(root, '[data-action="select"][data-kind="sketch"]');
    await expectNoAxeViolations(root);
    click(root, "#tab-print");
    await expectNoAxeViolations(root);
  });

  it("labels every form control and gives every button a name", () => {
    click(root, '[data-action="select"][data-kind="sketch"]');
    for (const control of root.querySelectorAll<HTMLInputElement>("input, select")) {
      const labelled = control.labels?.length || control.getAttribute("aria-label") || control.getAttribute("aria-labelledby");
      expect(labelled, control.outerHTML.slice(0, 120)).toBeTruthy();
    }
    for (const button of root.querySelectorAll("button")) {
      expect((button.getAttribute("aria-label") ?? button.textContent ?? "").trim(), button.outerHTML.slice(0, 120)).not.toBe("");
    }
  });

  it("supports keyboard tab switching, point nudging, and undo/redo", () => {
    const partTab = root.querySelector<HTMLElement>("#tab-part")!;
    key(partTab, { key: "ArrowRight" });
    expect(root.querySelector("#tab-edit")!.getAttribute("aria-selected")).toBe("true");

    click(root, '[data-action="select"][data-kind="sketch"]');
    click(root, 'button[data-action="select-point"][data-id="sketch-1.p2"]');
    const before = handle.history.design.sketches[0]!.entities.find((entity) => entity.id === "sketch-1.p2")!;
    const viewport = root.querySelector<HTMLElement>("#viewport")!;
    key(viewport, { key: "ArrowRight", shiftKey: true });
    const after = handle.history.design.sketches[0]!.entities.find((entity) => entity.id === "sketch-1.p2")!;
    // Shift moves one VEX pitch (12.7 mm); the dragged point is held where it was moved.
    expect(after.type === "point" && before.type === "point" && after.x_m - before.x_m).toBeCloseTo(0.0127, 12);
    expect(root.querySelector("#status")!.textContent).toMatch(/Moved sketch-1\.p2 right by 12\.7 mm/);

    key(root, { key: "z", ctrlKey: true });
    expect(handle.history.design).toEqual(createDefaultPartDesign());
    key(root, { key: "z", ctrlKey: true, shiftKey: true });
    expect(handle.history.canUndo).toBe(true);
  });

  it("rejects an invalid edit with an alert and leaves history unchanged", () => {
    click(root, '[data-action="add"][data-type="hole"]');
    const design = handle.history.design;
    const diameter = root.querySelector<HTMLInputElement>('input[data-field="diameter_m"]')!;
    change(diameter, "500");
    expect(handle.history.design).toBe(design);
    expect(root.querySelector('[role="alert"]')!.textContent).toMatch(/outside the part; move it inward or make it smaller/);
  });

  it("autosaves through the storage port and saves files through the file port", async () => {
    const memory = await mount();
    click(memory.root, '[data-action="add"][data-type="hole"]');
    await memory.handle.flushAutosave();
    expect(JSON.parse(memory.values.get(AUTOSAVE_KEY)!).features).toHaveLength(2);
    click(memory.root, "#export-stl");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(memory.saved[0]!.name).toBe("custom-plate.stl");
  });

  it("restores and migrates a v1 autosave", async () => {
    const v1: PartDesignV1 = {
      schemaVersion: 1, documentType: "evo-parametric-part", id: "old", name: "Old plate", materialId: "sample.pla",
      sketch: { profile: "rectangle", width_m: 0.05, height_m: 0.03 }, extrusion: { thickness_m: 0.003 }, holePatterns: [],
    };
    const memory = await mount({ "evo.part-lab.autosave.v1": JSON.stringify(v1) });
    expect(memory.handle.history.design.schemaVersion).toBe(3);
    expect(memory.handle.history.design.manufacturing).toBe("3d-print");
    expect(memory.handle.history.design.name).toBe("Old plate");
  });
});

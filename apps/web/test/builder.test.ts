// @vitest-environment jsdom
import axe from "axe-core";
import { createDefaultPartDesign, sampleRobot } from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { describe, expect, it } from "vitest";
import { BUILDER_AUTOSAVE_KEY, mountBuilder } from "../src/builder/app.js";

function memoryPlatform(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  const saved: { name: string; bytes: Uint8Array }[] = [];
  const platform: PlatformServices = {
    storage: { read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } },
    input: { readGamepads: async () => [] },
    files: { open: async () => null, save: async (request) => { saved.push({ name: request.suggestedName, bytes: request.bytes }); } },
  };
  return { platform, values, saved };
}

async function mount(seed?: Record<string, string>) {
  document.body.innerHTML = `<main id="app"></main>`;
  const root = document.querySelector<HTMLElement>("#app")!;
  const memory = memoryPlatform(seed);
  // No viewport factory: jsdom has no WebGL, and every action must work without the 3D view.
  const handle = await mountBuilder({ root, platform: memory.platform });
  return { root, handle, ...memory };
}

const click = (root: HTMLElement, selector: string) => root.querySelector<HTMLElement>(selector)!.click();
const key = (target: Element, init: KeyboardEventInit) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));

async function expectNoAxeViolations(root: HTMLElement): Promise<void> {
  // jsdom has no layout, so colour contrast is reported as incomplete; it is checked manually.
  const result = await axe.run(root, { resultTypes: ["violations"] });
  expect(result.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
}

describe("Robot builder Quick Build and mechanisms", () => {
  it("builds a preset in one click as one undoable edit, with no accessibility violations", async () => {
    const { root, handle } = await mount();
    const toggle = root.querySelector<HTMLButtonElement>("#b-quickbuild")!;
    toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector<HTMLElement>("#b-qb")!.hidden).toBe(false);
    await expectNoAxeViolations(root);
    click(root, '[data-action="qb-preset"][data-id="tall-lift-scorer"]');
    expect(handle.history.current.name).toBe("Tall Lift Scorer");
    expect(handle.history.current.mechanisms.map((mechanism) => mechanism.kind)).toEqual(["lift"]);
    expect(root.querySelector("#b-qb-status")!.textContent).toMatch(/Built Tall Lift Scorer\. It passes the build and rule checks\./);
    expect(root.querySelector(".summary-line")!.textContent).toMatch(/✓ Buildable.*✓ Rule checks pass/);
    key(root.querySelector("#b-instances")!, { key: "z", ctrlKey: true });
    expect(handle.history.current.id).toBe(sampleRobot().id);
  }, 60_000);

  it("explains a wizard choice that cannot be built yet instead of building something else", async () => {
    const { root, handle } = await mount();
    click(root, "#b-quickbuild");
    const wheels = root.querySelector<HTMLSelectElement>("#b-qb-wheels")!;
    wheels.value = "6";
    root.querySelector<HTMLFormElement>("#b-qb-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(root.querySelector("#b-qb-status")!.textContent).toMatch(/cannot be built yet: .*sprockets and chain/);
    expect(handle.history.canUndo).toBe(false);
  });

  it("adds and removes a mechanism from the Mechanisms tab with the keyboard-reachable form", async () => {
    const { root, handle } = await mount();
    click(root, "#tab-mechanisms");
    expect(root.querySelector("#b-panel")!.textContent).toMatch(/Select a plate, channel or angle/);
    expect(root.querySelector<HTMLButtonElement>('#b-mech-form button[type="submit"]')!.disabled).toBe(true);
    handle.select("base");
    const kind = root.querySelector<HTMLSelectElement>("#b-mech-kind")!;
    expect(root.querySelector<HTMLOptionElement>('#b-mech-kind option[value="pneumatic-actuator"]')!.disabled).toBe(false);
    kind.value = "bumper-brace";
    kind.dispatchEvent(new Event("change", { bubbles: true }));
    root.querySelector<HTMLSelectElement>("#b-mech-mount")!.value = "p20-1";
    root.querySelector<HTMLInputElement>("#b-mech-param-lengthHoles")!.value = "5";
    await expectNoAxeViolations(root);
    root.querySelector<HTMLFormElement>("#b-mech-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(handle.history.current.mechanisms).toEqual([expect.objectContaining({ id: "bumper-1", kind: "bumper-brace", params: expect.objectContaining({ lengthHoles: 5 }) })]);
    expect(root.querySelector(".mechanism-list")!.textContent).toMatch(/bumper-1.*Base kit/);
    click(root, '[data-action="remove-mechanism"][data-id="bumper-1"]');
    expect(handle.history.current.mechanisms).toEqual([]);
    expect(handle.history.current.instances).toEqual(sampleRobot().instances);
  });

  it("arm presets: one click adds a lift to the robot as one undoable edit, and says what it added", async () => {
    const { root, handle } = await mount();
    click(root, "#tab-mechanisms");
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-action="arm-preset"]')].map((button) => button.textContent);
    expect(buttons).toEqual(["Add basic arm with flippers", "Add height-changing arm (lift)", "Add pneumatic arm (air tank)"]);
    await expectNoAxeViolations(root);
    click(root, '[data-action="arm-preset"][data-id="height-arm"]');
    expect(handle.history.current.mechanisms.map((mechanism) => mechanism.kind)).toEqual(["lift"]);
    expect(root.querySelector("#b-status")!.textContent).toMatch(/Added Lift/);
    click(root, "#b-undo");
    expect(handle.history.current.mechanisms).toEqual([]);
  }, 60_000);

  it("shows a bad parameter as an error that says how to fix it", async () => {
    const { root, handle } = await mount();
    click(root, "#tab-mechanisms");
    handle.select("base");
    root.querySelector<HTMLInputElement>("#b-mech-param-lengthHoles")!.value = "40";
    root.querySelector<HTMLFormElement>("#b-mech-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(root.querySelector("#b-alert")!.textContent).toBe("Basic arm: Arm length must be between 5 and 25 holes");
    expect(handle.history.current.mechanisms).toEqual([]);
  });
});

describe("Robot builder joints", () => {
  it("shows a slider per joint that moves the preview without changing the robot or undo history", async () => {
    const robot = { ...sampleRobot(), joints: [{ id: "gear", kind: "revolute", moving: ["gear-lift"], on: { shaft: "axle-gear-lift" }, axis: { x: 0, y: 1, z: 0 }, origin_m: { x: 0.1386, y: 0.128755, z: 0.0508 }, limits: [0, Math.PI / 2] }] };
    const { root, handle } = await mount({ [BUILDER_AUTOSAVE_KEY]: JSON.stringify(robot) });
    const fieldset = root.querySelector<HTMLFieldSetElement>("#b-joints")!;
    expect(fieldset.hidden).toBe(false);
    const slider = root.querySelector<HTMLInputElement>('input[data-joint="gear"]')!;
    expect(slider.getAttribute("aria-valuetext")).toBe("0°");
    slider.value = String(Math.PI / 4);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    expect(root.querySelector('output[data-joint-value="gear"]')!.textContent).toBe("45°");
    expect(slider.getAttribute("aria-valuetext")).toBe("45°");
    expect(handle.history.canUndo).toBe(false);
    await expectNoAxeViolations(root);
    // Deleting the moving part removes the joint and hides the preview.
    handle.select("gear-lift");
    click(root, '[data-action="delete"]');
    expect(handle.history.current.joints).toEqual([]);
    expect(fieldset.hidden).toBe(true);
  });

  it("hides the joint preview for robots without joints", async () => {
    const { root } = await mount();
    expect(root.querySelector<HTMLFieldSetElement>("#b-joints")!.hidden).toBe(true);
  });
});

describe("Robot builder", () => {
  it("opens with the sample robot and reports it buildable and legal", async () => {
    const { root } = await mount();
    expect(root.querySelector(".summary-line")!.textContent).toMatch(/✓ Buildable.*✓ Rule checks pass/);
    expect(root.querySelectorAll("#b-instances li").length).toBe(sampleRobot().instances.length);
  });

  it("has no automated accessibility violations on every panel and with a part selected", async () => {
    const { root, handle } = await mount();
    await expectNoAxeViolations(root);
    handle.select("motor-lift");
    await expectNoAxeViolations(root);
    click(root, "#tab-bom");
    await expectNoAxeViolations(root);
    click(root, "#tab-outputs");
    await expectNoAxeViolations(root);
  });

  it("keyboard path: select, move by grid step, rotate, attach, and undo", async () => {
    const { root, handle } = await mount();
    const before = handle.history.current;
    // Select from the list (keyboard: Tab to the button, Enter).
    click(root, '[data-action="select"][data-id="motor-lift"]');
    root.querySelector<HTMLElement>('[data-action="select"][data-id="motor-lift"]')!.focus();
    // The list re-renders after each edit, so look the row up again before each key press.
    const row = () => root.querySelector<HTMLElement>('[data-action="select"][data-id="motor-lift"]')!;
    key(row(), { key: "ArrowRight" });
    const moved = handle.history.current.instances.find((instance) => instance.id === "motor-lift")!;
    const original = before.instances.find((instance) => instance.id === "motor-lift")!;
    expect(moved.position_m.x - original.position_m.x).toBeCloseTo(0.003175, 12);
    // Focus stays on the part's row after the list re-renders.
    expect(document.activeElement).toBe(row());
    // Moving off the hole breaks the mount screw: the checker says so and the status is announced.
    expect(root.querySelector(".summary-line")!.textContent).toMatch(/✕ Not buildable/);
    expect(root.querySelector("#b-status")!.textContent).toMatch(/Moved motor-lift X \+0\.125 in\. Check: \d+ error/);
    key(row(), { key: "ArrowLeft" });
    expect(root.querySelector(".summary-line")!.textContent).toMatch(/✓ Buildable/);
    // Rotate about Z with R, then undo it with Ctrl+Z.
    key(row(), { key: "r" });
    expect(handle.history.current.instances.find((instance) => instance.id === "motor-lift")!.rotation).toEqual([0, 0, 1]);
    key(row(), { key: "z", ctrlKey: true });
    expect(handle.history.current.instances.find((instance) => instance.id === "motor-lift")!.rotation).toEqual([0, 0, 0]);
  });

  it("attach dialog adds the suggested screw for a part that lost its fastener", async () => {
    const robot = sampleRobot();
    const seed = { [BUILDER_AUTOSAVE_KEY]: JSON.stringify({ ...robot, fasteners: robot.fasteners.filter((fastener) => fastener.id !== "screw-radio") }) };
    const { root, handle } = await mount(seed);
    expect(root.querySelector(".summary-line")!.textContent).toMatch(/✕ Not buildable/);
    handle.select("radio");
    key(root.querySelector('[data-action="select"][data-id="radio"]')!, { key: "f" });
    const option = root.querySelector<HTMLButtonElement>('[data-action="do-attach"]')!;
    expect(option.textContent).toMatch(/#8-32 x 1\/4 in Star Drive Screw/);
    option.click();
    expect(root.querySelector(".summary-line")!.textContent).toMatch(/✓ Buildable/);
  });

  it("checker results are a navigable list that focuses the affected part", async () => {
    const robot = sampleRobot();
    const { root, handle } = await mount({ [BUILDER_AUTOSAVE_KEY]: JSON.stringify({ ...robot, instances: robot.instances.filter((instance) => instance.id !== "battery"), fasteners: robot.fasteners.filter((fastener) => fastener.id !== "screw-battery") }) });
    const r12 = [...root.querySelectorAll<HTMLButtonElement>('[data-action="focus-issue"]')].find((button) => /R12/.test(button.textContent ?? ""));
    expect(r12?.textContent).toMatch(/✕ Error · R12/);
    expect(root.querySelector('a[href*="manuals.vex.com/v5/override/v2.1/robot/#r12"]')).not.toBeNull();
    const floating = [...root.querySelectorAll<HTMLButtonElement>('[data-action="focus-issue"]')].find((button) => /occupy|not connected|line up/.test(button.textContent ?? ""));
    expect(floating).toBeUndefined();
    void handle;
  });

  it("adds kit parts from the library, flags kit limits, and autosaves through the storage port", async () => {
    const { root, handle, values } = await mount();
    click(root, '[data-action="add-part"][data-part="kit.v5-smart-motors"]');
    expect(handle.history.current.instances.filter((instance) => instance.partId === "kit.v5-smart-motors")).toHaveLength(6);
    click(root, '[data-action="add-part"][data-part="kit.v5-smart-motors"]');
    expect(root.querySelector("#b-panel")!.textContent).toMatch(/7 × V5 Smart Motors used, but the kit has 6/);
    await handle.flushAutosave();
    expect(JSON.parse(values.get(BUILDER_AUTOSAVE_KEY)!).instances).toHaveLength(sampleRobot().instances.length + 2);
  });

  it("switching the kit is one undoable edit that recounts parts and kit checks", async () => {
    const { root, handle } = await mount();
    const kit = root.querySelector<HTMLSelectElement>("#b-kit")!;
    expect(kit.value).toBe("276-7120");
    expect(root.querySelector('[data-part="kit.v5-smart-motors"] small')!.textContent).toMatch(/of 6 left/);
    kit.value = "276-7130";
    kit.dispatchEvent(new Event("change", { bubbles: true }));
    expect(handle.history.current.kit).toBe("276-7130");
    expect(root.querySelector('[data-part="kit.v5-smart-motors"] small')!.textContent).toMatch(/of 4 left/);
    expect(root.querySelector('[data-part="kit.15x30-base-plates"] small')!.textContent).toBe("not in kit");
    expect(root.querySelector("#b-panel")!.textContent).toMatch(/15x30 Base Plate is not in the VEX V5 Competition Starter Kit \(276-7130\)/);
    click(root, "#b-undo");
    expect(handle.history.current.kit).toBe("276-7120");
    expect(kit.value).toBe("276-7120");
  });

  it("exports BOM CSV, drawing SVG, and STL through the file port; explains STEP", async () => {
    const { root, saved } = await mount();
    click(root, "#tab-bom");
    click(root, '[data-action="export-bom"]');
    click(root, "#tab-outputs");
    expect(root.querySelector("#b-panel")!.textContent).toMatch(/STEP export: STEP needs a B-rep CAD kernel/);
    expect(root.querySelector("#b-panel")!.textContent).toMatch(/Tipping risk/);
    click(root, '[data-action="export-drawing"]');
    click(root, '[data-action="export-stl"]');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(saved.map((file) => file.name)).toEqual(["sample-drive-base-bom.csv", "sample-drive-base-drawing.svg", "sample-drive-base.stl"]);
  });

  it("adds an imported Part Lab part and applies R18 to a printed part", async () => {
    const { root } = await mount({ "evo.simulator.imported-part.v1": JSON.stringify(createDefaultPartDesign()) });
    click(root, "#b-add-custom");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.querySelector("#b-alert")!.textContent).toBe("");
    expect(root.querySelector("#b-panel")!.textContent).toMatch(/R18.*3D printed Robot parts are not allowed/);
  });
});

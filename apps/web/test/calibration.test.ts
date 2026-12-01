// @vitest-environment jsdom
import axe from "axe-core";
import { CALIBRATION_FIELDS, setMeasuredSimValues, applySimOverrides, simParamValue } from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { afterEach, describe, expect, it } from "vitest";
import procedure from "../../../docs/CALIBRATION.md?raw";
import { mountCalibration } from "../src/calibration/app.js";
import { applyCalibration, CALIBRATION_KEY, readCalibration } from "../src/calibration/store.js";

function memoryPlatform(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const platform = {
    storage: {
      read: async (key: string) => data.get(key) ?? null,
      write: async (key: string, value: string) => void data.set(key, value),
      remove: async (key: string) => void data.delete(key),
    },
  } as unknown as PlatformServices;
  return { data, platform };
}

async function mount(initial: Record<string, string> = {}) {
  const { data, platform } = memoryPlatform(initial);
  const root = document.createElement("main");
  document.body.replaceChildren(root);
  await mountCalibration({ root, platform });
  return { root, data };
}

const input = (root: HTMLElement, id: string) => root.querySelector<HTMLInputElement>(`#${id}`)!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function submit(root: HTMLElement) {
  root.querySelector<HTMLFormElement>("#cal-form")!.requestSubmit();
  await settle();
  await settle();
}

afterEach(() => {
  setMeasuredSimValues({});
  applySimOverrides({});
});

describe("calibration page", () => {
  it("has a labelled input for every field, links to its procedure, and no axe violations", async () => {
    const { root } = await mount();
    for (const field of CALIBRATION_FIELDS) {
      const value = input(root, `cal-${field.id}`);
      expect(root.querySelector(`label[for="cal-${field.id}"]`)?.textContent).toMatch(/Measured value/);
      expect(value.getAttribute("aria-describedby")).toContain(`cal-${field.id}-default`);
      expect(root.querySelector(`fieldset[data-field="${field.id}"] a[href$="#${field.procedure}"]`)).not.toBeNull();
    }
    // The Pin/Cup slide friction comes from override-sim.json (audit P3 changed it), so read it rather than hard-code it.
    expect(root.textContent).toContain(`Without a measurement: ${simParamValue("friction.objectOnTile")} from the data file (placeholder).`);
    expect(root.textContent).toContain("Without a measurement: 200 rpm from the data file (derived).");
    expect((await axe.run(root, { resultTypes: ["violations"] })).violations.map((v) => v.id)).toEqual([]);
  });

  it("every procedure named in the data has a section in docs/CALIBRATION.md", () => {
    for (const field of CALIBRATION_FIELDS) expect(procedure, field.procedure).toContain(`<a id="${field.procedure}"></a>`);
  });

  it("saves measured values in SI through the StoragePort, with date and note", async () => {
    const { root, data } = await mount();
    input(root, "cal-robotMass").value = "4.2";
    input(root, "cal-robotMass-date").value = "2026-12-01";
    input(root, "cal-robotMass-note").value = "Kitchen scale, 3 weighings, 4.19–4.21";
    input(root, "cal-motorFreeSpeed").value = "190";
    await submit(root);
    expect(root.querySelector("#cal-status")?.textContent).toBe("Saved 2 measured values. The Play and Code pages use them the next time they load.");
    const saved = JSON.parse(data.get(CALIBRATION_KEY)!);
    expect(saved.entries.robotMass).toEqual({ value: 4.2, measuredOn: "2026-12-01", note: "Kitchen scale, 3 weighings, 4.19–4.21" });
    // 190 rpm × 2π / 60 = 19.8968 rad/s
    expect(saved.entries.motorFreeSpeed.value).toBeCloseTo(19.8968, 4);
    // The page shows the value in use, converted back to rpm.
    expect(root.textContent).toContain("In use: 190 rpm, measured by user.");
    expect(input(root, "cal-motorFreeSpeed").value).toBe("190");
  });

  it("explains a wrong value next to its input, focuses it, and saves nothing", async () => {
    const { root, data } = await mount();
    input(root, "cal-robotMass").value = "45";
    input(root, "cal-objectSlideFriction").value = "0.4";
    await submit(root);
    expect(data.has(CALIBRATION_KEY)).toBe(false);
    expect(input(root, "cal-robotMass").getAttribute("aria-invalid")).toBe("true");
    expect(root.querySelector("#cal-robotMass-error")?.textContent).toBe("Robot weight must be between 0.5 and 30 kg. Check the unit and the measurement (docs/CALIBRATION.md).");
    expect(document.activeElement).toBe(input(root, "cal-robotMass"));
    expect(root.querySelector("#cal-status")?.textContent).toMatch(/^Not saved: 1 value needs fixing\./);
    expect((await axe.run(root, { resultTypes: ["violations"] })).violations.map((v) => v.id)).toEqual([]);
  });

  it("clears all measured values", async () => {
    const { root, data } = await mount({ [CALIBRATION_KEY]: JSON.stringify({ schemaVersion: 1, documentType: "evo-calibration", entries: { objectSlideFriction: { value: 0.41 } } }) });
    expect(input(root, "cal-objectSlideFriction").value).toBe("0.41");
    root.querySelector<HTMLButtonElement>("#cal-clear")!.click();
    await settle();
    expect(data.has(CALIBRATION_KEY)).toBe(false);
    expect(input(root, "cal-objectSlideFriction").value).toBe("");
    expect(root.querySelector("#cal-status")?.textContent).toBe("Cleared. The simulator uses its built-in values again.");
  });

  it("shows saved values that could not be used, with a fix", async () => {
    const { root } = await mount({ [CALIBRATION_KEY]: "{not json" });
    expect(root.querySelector("[role=alert]")?.textContent).toContain("The saved calibration values are damaged. Clear them on the Calibrate page and enter them again.");
  });
});

describe("applying calibration", () => {
  it("makes measured values the simulation defaults and returns the robot weight", async () => {
    const { platform } = memoryPlatform({ [CALIBRATION_KEY]: JSON.stringify({ schemaVersion: 1, documentType: "evo-calibration", entries: { robotMass: { value: 4.2 }, objectSlideFriction: { value: 0.41 } } }) });
    const applied = await applyCalibration(platform.storage);
    expect(applied.problems).toEqual([]);
    expect(applied.robotMass_kg).toBe(4.2);
    expect(applied.simValues).toEqual({ "friction.objectOnTile": 0.41 });
    expect(simParamValue("friction.objectOnTile")).toBe(0.41);
  });

  it("never throws when storage fails; it says how to fix it", async () => {
    const platform = { storage: { read: async () => { throw new Error("denied"); } } } as unknown as PlatformServices;
    const stored = await readCalibration(platform.storage);
    expect(stored.document.entries).toEqual({});
    expect(stored.problems[0]).toMatch(/Check that site data is allowed/);
  });
});

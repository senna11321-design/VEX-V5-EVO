// @vitest-environment jsdom
import axe from "axe-core";
import { driveSpecFromAssembly, sampleRobot } from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { describe, expect, it } from "vitest";
import { defaultPorts, mountCode, portProblems, PROGRAM_KEY, starterProgram } from "../src/code/app.js";

const spec = driveSpecFromAssembly(sampleRobot());

function platform(values = new Map<string, string>()): PlatformServices {
  return {
    storage: { read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } },
    input: { readGamepads: async () => [] },
    files: { open: async () => null, save: async () => undefined },
  };
}

describe("Code page helpers", () => {
  it("wires left drive motors first, then right, then mechanisms", () => {
    const ports = defaultPorts(spec);
    // Sample robot: in the robot frame the "*-right" motors sit on the left (+y) side.
    expect(ports["motor-front-right"]).toBe(1);
    expect(ports["motor-back-right"]).toBe(2);
    expect(ports["motor-front-left"]).toBe(3);
    expect(ports["motor-back-left"]).toBe(4);
    expect(ports["motor-lift"]).toBe(5);
  });

  it("writes a starter program that reverses mirrored motors, like a real V5 program", () => {
    const code = starterProgram(spec, defaultPorts(spec));
    expect(code).toContain("left_drive = MotorGroup(Motor(Ports.PORT1, GearSetting.RATIO_18_1, False), Motor(Ports.PORT2, GearSetting.RATIO_18_1, False))");
    expect(code).toContain("right_drive = MotorGroup(Motor(Ports.PORT3, GearSetting.RATIO_18_1, True), Motor(Ports.PORT4, GearSetting.RATIO_18_1, True))");
    expect(code).toContain("motor_lift = Motor(Ports.PORT5, GearSetting.RATIO_18_1, False)");
    expect(code).toContain("competition = Competition(driver_control, autonomous)");
  });

  it("reports two motors on one port", () => {
    expect(portProblems({ a: 1, b: 1, c: 2 })).toEqual(["Port 1 is used by a and b. Each Smart Port takes one device."]);
    expect(portProblems({ a: 1, b: 2 })).toEqual([]);
  });
});

describe("Code page", () => {
  it("opens with the starter program, maps keys to the Controller, and has no axe violations", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const handle = await mountCode({ root, platform: platform() });
    expect(root.querySelector<HTMLTextAreaElement>("#c-source")!.value).toContain("def driver_control():");
    // Without a worker, Python is reported unavailable rather than failing silently.
    expect(root.querySelector("#c-status")!.textContent).toMatch(/Python/);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "1" }));
    expect(root.querySelector("#c-controller-state")!.textContent).toBe("Axis 1 0, axis 2 0, axis 3 100, axis 4 0. Buttons: A.");
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "1" }));
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  });

  it("keeps the saved program and flags a port conflict before running", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const values = new Map([[PROGRAM_KEY, "from vex import *\n"]]);
    const handle = await mountCode({ root, platform: platform(values) });
    expect(root.querySelector<HTMLTextAreaElement>("#c-source")!.value).toBe("from vex import *\n");
    const select = root.querySelector<HTMLSelectElement>('select[data-motor="motor-lift"]')!;
    select.value = "1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelector("#c-port-problems")!.textContent).toMatch(/Port 1 is used by/);
    handle.dispose();
  });
});

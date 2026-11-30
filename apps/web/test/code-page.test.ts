// @vitest-environment jsdom
import axe from "axe-core";
import { driveSpecFromAssembly, sampleRobot } from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { describe, expect, it } from "vitest";
import { defaultPorts, drivetrainGeometry, MIN_PRESS_MS, mountCode, portProblems, PROGRAM_KEY, SENSORS_KEY, starterProgram } from "../src/code/app.js";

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

  it("adds a DriveTrain (or SmartDrive with an Inertial) and 3-wire sensors from the Ports table", () => {
    const g = drivetrainGeometry(spec)!;
    // Wheel travel is π × diameter of the powered wheels.
    const wheel = spec.wheels.find((w) => w.powered)!;
    expect(g.wheelTravel_mm).toBeCloseTo(Math.PI * wheel.radius_m * 2000, 0);
    const plain = starterProgram(spec, defaultPorts(spec));
    expect(plain).toContain(`drivetrain = DriveTrain(left_drive, right_drive, ${g.wheelTravel_mm}, ${g.trackWidth_mm}, ${g.wheelBase_mm}, MM)`);
    const smart = starterProgram(spec, defaultPorts(spec), { inertial: 9, threeWire: { a: { kind: "bumper" }, c: { kind: "potentiometer", motor: "motor-lift" } } });
    expect(smart).toContain("imu = Inertial(Ports.PORT9)");
    expect(smart).toContain("drivetrain = SmartDrive(left_drive, right_drive, imu,");
    expect(smart).toContain("bumper_a = Bumper(brain.three_wire_port.a)");
    expect(smart).toContain("potentiometer_c = Potentiometer(brain.three_wire_port.c)");
  });

  it("reports an Inertial Sensor sharing a motor's port", () => {
    expect(portProblems({ a: 1 }, 1)).toEqual(["Port 1 is used by a and the Inertial Sensor. Each Smart Port takes one device."]);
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

  it("assigns sensors in the Ports table and touches the Brain screen from the keyboard", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const values = new Map<string, string>();
    const handle = await mountCode({ root, platform: platform(values) });
    const inertial = root.querySelector<HTMLSelectElement>("select[data-inertial]")!;
    inertial.value = "9";
    inertial.dispatchEvent(new Event("change", { bubbles: true }));
    const portA = root.querySelector<HTMLSelectElement>('select[data-3wire="a"]')!;
    expect(portA.getAttribute("aria-label")).toBe("Device on 3-wire port A");
    portA.value = "sonar";
    portA.dispatchEvent(new Event("change", { bubbles: true }));
    expect(JSON.parse(values.get(SENSORS_KEY)!)).toEqual({ inertial: 9, threeWire: { a: { kind: "sonar" } } });
    const canvas = root.querySelector<HTMLCanvasElement>("#c-brain")!;
    expect(canvas.tabIndex).toBe(0);
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    expect(root.querySelector("#c-touch-state")!.textContent).toBe("Touching. Touch point 250, 120.");
    // Arrow keys on the Brain screen do not reach the Controller.
    expect(root.querySelector("#c-controller-state")!.textContent).toMatch(/Buttons: none/);
    canvas.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
    // A short tap is held for MIN_PRESS_MS so the program cannot miss it.
    expect(root.querySelector("#c-touch-state")!.textContent).toBe("Touching. Touch point 250, 120.");
    await new Promise((resolve) => setTimeout(resolve, MIN_PRESS_MS + 20));
    expect(root.querySelector("#c-touch-state")!.textContent).toBe("Not touched. Touch point 250, 120.");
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

  it("saves the finished run through the StoragePort when Save run is pressed", async () => {
    const { RunRecorder } = await import("@evo/core");
    const { listRuns } = await import("../src/runs/store.js");
    const run = new RunRecorder({ id: "code-run", label: "Program 10:00:00", kind: "program", robot: { assemblyId: "sample", assemblyName: "Sample", hash: "h" }, seed: 0 }).finish({ duration_ms: 1000, completed: true, createdAt: "2026-12-01T10:00:00.000Z" });
    // A stand-in worker: answers init with "ready" and lets the test send "done".
    const listeners: ((event: MessageEvent) => void)[] = [];
    const fake = {
      addEventListener: (_: string, listener: (event: MessageEvent) => void) => { listeners.push(listener); },
      postMessage: (message: { type: string }) => { if (message.type === "init") queueMicrotask(() => listeners.forEach((l) => l({ data: { type: "ready" } } as MessageEvent))); },
      terminate: () => undefined,
    } as unknown as Worker;
    const isolated = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
    Object.defineProperty(globalThis, "crossOriginIsolated", { value: true, configurable: true });
    try {
      const values = new Map<string, string>();
      document.body.innerHTML = `<main id="app"></main>`;
      const root = document.querySelector<HTMLElement>("#app")!;
      const handle = await mountCode({ root, platform: platform(values), createWorker: () => fake });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const save = root.querySelector<HTMLButtonElement>("#c-save-run")!;
      expect(save.disabled).toBe(true);
      listeners.forEach((l) => l({ data: { type: "done", result: { status: "finished" }, run } } as MessageEvent));
      expect(save.disabled).toBe(false);
      save.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect((await listRuns(platform(values).storage)).runs).toEqual([run]);
      expect(root.querySelector("#c-status")!.textContent).toBe("Run saved: Program 10:00:00, complete, 1.00 s. Compare it on the Runs page.");
      expect(save.disabled).toBe(true);
      handle.dispose();
    } finally {
      if (isolated === undefined) delete (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated;
      else Object.defineProperty(globalThis, "crossOriginIsolated", isolated);
    }
  });
});

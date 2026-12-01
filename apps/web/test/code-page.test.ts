// @vitest-environment jsdom
import axe from "axe-core";
import { driveSpecFromAssembly, sampleRobot } from "@evo/core";
import type { GamepadState, PlatformServices } from "@evo/platform";
import { describe, expect, it } from "vitest";
import type { Recording } from "@evo/core";
import { replaceFunction } from "../src/code/editor.js";
import { CONTROLS_KEY } from "../src/code/controls-panel.js";
import { PHYSICS_KEY } from "../src/code/physics-panel.js";
import { TUTORIAL_PROGRESS_KEY } from "../src/code/learn-panel.js";
import { defaultPorts, drivetrainGeometry, MIN_PRESS_MS, MODE_KEY, mountCode, PROGRAM_BACKUP_KEY, portProblems, PROGRAM_KEY, SENSORS_KEY, starterProgram } from "../src/code/app.js";

const spec = driveSpecFromAssembly(sampleRobot());

const saved: { name: string; text: string }[] = [];

function platform(values = new Map<string, string>(), pads: () => GamepadState[] = () => []): PlatformServices {
  return {
    storage: { read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } },
    input: { readGamepads: async () => pads() },
    files: { open: async () => null, save: async (request) => { saved.push({ name: request.suggestedName, text: new TextDecoder().decode(request.bytes) }); } },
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
    expect(handle.program).toContain("def driver_control():");
    // The CodeMirror editor is labelled and points at its keyboard help (Esc then Tab leaves it).
    const content = root.querySelector<HTMLElement>("#c-source .cm-content")!;
    expect(content.getAttribute("aria-label")).toBe("Python program");
    expect(content.getAttribute("aria-describedby")).toBe("c-editor-help");
    expect(root.querySelector("#c-editor-help")!.textContent).toMatch(/Esc then Tab/);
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

  it("switches the playground tabs by click and arrow keys, without moving the Controller", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const handle = await mountCode({ root, platform: platform() });
    const tab = (id: string) => root.querySelector<HTMLButtonElement>(`#c-tab-${id}`)!;
    const shown = () => [...root.querySelectorAll<HTMLElement>('[role="tabpanel"]')].filter((p) => !p.hidden).map((p) => p.id);
    expect(shown()).toEqual(["c-panel-brain"]);
    tab("controls").click();
    expect(shown()).toEqual(["c-panel-controls"]);
    expect(tab("controls").getAttribute("aria-selected")).toBe("true");
    expect(tab("brain").tabIndex).toBe(-1);
    // Beginner mode (the default): Physics is hidden, so Right from Controls wraps to Learn.
    expect(tab("physics").hidden).toBe(true);
    tab("controls").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(shown()).toEqual(["c-panel-learn"]);
    expect(document.activeElement).toBe(tab("learn"));
    // The arrow key switched tabs; it did not press the Controller's Right button.
    expect(root.querySelector("#c-controller-state")!.textContent).not.toMatch(/Right/);
    handle.dispose();
  });

  it("rebinds a keyboard control from the Controls tab, saves it, and Esc cancels a change", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const values = new Map<string, string>();
    const handle = await mountCode({ root, platform: platform(values) });
    const state = () => root.querySelector("#c-controller-state")!.textContent;
    root.querySelector<HTMLButtonElement>("#c-tab-controls")!.click();
    const change = root.querySelector<HTMLButtonElement>('[data-change="L1"]')!;
    change.click();
    expect(root.querySelector("#c-map-status")!.textContent).toMatch(/Press the key for L1/);
    // While waiting, the key is captured: it does not reach the Controller.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "e" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(root.querySelector("#c-map-rows")!.textContent).toMatch(/L1E/);
    expect(JSON.parse(values.get(CONTROLS_KEY)!).keyboard.bindings.L1).toEqual({ kind: "key", key: "e" });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "e" }));
    expect(state()).toMatch(/Buttons: L1\./);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "e" }));
    await new Promise((r) => setTimeout(r, MIN_PRESS_MS + 10));
    // Q no longer drives L1.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "q" }));
    expect(state()).toMatch(/Buttons: none\./);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "q" }));
    // Binding a key already in use moves it: W (axis 3 up) onto L2.
    root.querySelector<HTMLButtonElement>('[data-change="L2"]')!.click();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(root.querySelector("#c-map-status")!.textContent).toMatch(/L2 is now W/);
    expect(JSON.parse(values.get(CONTROLS_KEY)!).keyboard.bindings["axis3+"]).toBeUndefined();
    // Esc cancels without changing anything.
    root.querySelector<HTMLButtonElement>('[data-change="A"]')!.click();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(root.querySelector("#c-map-status")!.textContent).toBe("Change cancelled.");
    expect(document.activeElement).toBe(root.querySelector('[data-change="A"]'));
    root.querySelector<HTMLButtonElement>("#c-map-reset")!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.parse(values.get(CONTROLS_KEY)!).keyboard.bindings.L1).toEqual({ kind: "key", key: "q" });
    const result = await axe.run(root.querySelector("#c-panel-controls")!.parentElement!, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  });

  it("drives the Controller from a gamepad with its saved profile, and binds a gamepad input by moving it", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const values = new Map<string, string>();
    let pad: GamepadState = { id: "Test Pad", mapping: "standard", axes: [0, -0.5, 0, 0], buttons: Array.from({ length: 16 }, () => 0) };
    const handle = await mountCode({ root, platform: platform(values, () => [pad]) });
    const tick = () => new Promise((r) => setTimeout(r, 30));
    await tick();
    // Default standard mapping: left stick up 0.5 → axis 3 = 50.
    expect(root.querySelector("#c-controller-state")!.textContent).toMatch(/axis 3 50/);
    expect(root.querySelector("#c-pad-raw")!.textContent).toMatch(/Test Pad\n {2}mapping: standard/);
    const select = root.querySelector<HTMLSelectElement>("#c-map-device")!;
    select.value = "Test Pad";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    root.querySelector<HTMLButtonElement>('[data-change="R2"]')!.click();
    // Pressing button 9 binds it to R2.
    pad = { ...pad, buttons: pad.buttons.map((_, i) => (i === 9 ? 1 : 0)) };
    await tick();
    await tick();
    expect(JSON.parse(values.get(CONTROLS_KEY)!)["Test Pad"].bindings.R2).toEqual({ kind: "button", index: 9 });
    expect(root.querySelector("#c-controller-state")!.textContent).toMatch(/Buttons: R2\./);
    handle.dispose();
  });

  it("beginner mode: a lesson loads its code, keeps the learner's program, and restores it", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const values = new Map<string, string>([[PROGRAM_KEY, "# my own program\nprint(1)\n"]]);
    const handle = await mountCode({ root, platform: platform(values) });
    expect(root.querySelector<HTMLSelectElement>("#c-mode")!.value).toBe("beginner");
    root.querySelector<HTMLButtonElement>("#c-tab-learn")!.click();
    root.querySelector<HTMLButtonElement>('[data-lesson="first-move"]')!.click();
    expect(root.querySelector("#c-lesson-goal")!.textContent).toMatch(/400 to 600 mm/);
    root.querySelector<HTMLButtonElement>("#c-lesson-load")!.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(handle.program).toMatch(/drivetrain\.drive_for\(FORWARD, 500, MM\)\n$/);
    expect(handle.program).not.toContain("def autonomous");
    expect(values.get(PROGRAM_BACKUP_KEY)).toBe("# my own program\nprint(1)\n");
    // A second lesson does not overwrite the kept program.
    root.querySelector<HTMLButtonElement>('[data-lesson="turning"]')!.click();
    root.querySelector<HTMLButtonElement>("#c-lesson-load")!.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(values.get(PROGRAM_BACKUP_KEY)).toBe("# my own program\nprint(1)\n");
    const restore = root.querySelector<HTMLButtonElement>("#c-lesson-restore")!;
    expect(restore.hidden).toBe(false);
    restore.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(handle.program).toBe("# my own program\nprint(1)\n");
    expect(values.has(PROGRAM_BACKUP_KEY)).toBe(false);
    expect(values.has(TUTORIAL_PROGRESS_KEY)).toBe(false);
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  });

  it("expert mode: the Physics tab saves valid changes, explains invalid ones, shows a badge, and resets", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const values = new Map<string, string>();
    const handle = await mountCode({ root, platform: platform(values) });
    const mode = root.querySelector<HTMLSelectElement>("#c-mode")!;
    mode.value = "expert";
    mode.dispatchEvent(new Event("change", { bubbles: true }));
    expect(values.get(MODE_KEY)).toBe("expert");
    expect(root.querySelector<HTMLButtonElement>("#c-tab-physics")!.hidden).toBe(false);
    expect(root.querySelector<HTMLButtonElement>("#c-tab-learn")!.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>("#c-tab-physics")!.click();
    const field = (path: string) => root.querySelector<HTMLInputElement>(`input[data-path="${path}"]`)!;
    expect(root.querySelectorAll("input[data-path]").length).toBeGreaterThanOrEqual(30);
    field("motor.freeSpeed_rad_s").value = "10";
    field("motor.freeSpeed_rad_s").dispatchEvent(new Event("change", { bubbles: true }));
    expect(JSON.parse(values.get(PHYSICS_KEY)!)).toEqual({ "motor.freeSpeed_rad_s": 10 });
    expect(root.querySelector("#c-physics-badge")!.textContent).toBe("Physics changed: 1 value");
    expect(root.querySelector<HTMLElement>("#c-physics-badge")!.hidden).toBe(false);
    field("friction.objectOnTile").value = "7";
    field("friction.objectOnTile").dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelector("#c-phys-status")!.textContent).toBe("Pin/Cup on tile must be between 0 and 2. Not applied.");
    expect(field("friction.objectOnTile").getAttribute("aria-invalid")).toBe("true");
    expect(Object.keys(JSON.parse(values.get(PHYSICS_KEY)!))).toEqual(["motor.freeSpeed_rad_s"]);
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    root.querySelector<HTMLButtonElement>("#c-phys-reset")!.click();
    expect(JSON.parse(values.get(PHYSICS_KEY)!)).toEqual({});
    expect(root.querySelector<HTMLElement>("#c-physics-badge")!.hidden).toBe(true);
    // Back to beginner: the Physics tab hides and the selection falls back to Brain.
    mode.value = "beginner";
    mode.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelector<HTMLElement>("#c-panel-brain")!.hidden).toBe(false);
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
    expect(handle.program).toBe("from vex import *\n");
    const select = root.querySelector<HTMLSelectElement>('select[data-motor="motor-lift"]')!;
    select.value = "1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelector("#c-port-problems")!.textContent).toMatch(/Port 1 is used by/);
    handle.dispose();
  });

  it("exports the program as .py with the MicroPython check, and copies it", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const values = new Map([[PROGRAM_KEY, "from vex import *\nimport time\nprint(f\"{1}\")\n"]]);
    const handle = await mountCode({ root, platform: platform(values) });
    saved.length = 0;
    root.querySelector<HTMLButtonElement>("#c-export")!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(saved).toEqual([{ name: "evo-program.py", text: "from vex import *\nimport time\nprint(f\"{1}\")\n" }]);
    const check = root.querySelector("#c-check")!.textContent!;
    expect(check).toMatch(/Exported evo-program\.py\. 1 error and 1 warning for the V5 Brain/);
    expect(check).toMatch(/Error, line 2: "time" is not in the MicroPython modules VEX lists for the V5 Brain; use "utime" instead\./);
    expect(root.querySelector(".code-export")!.textContent).toMatch(/Not verified on a real robot/);
    // Clipboard: the app copies with navigator.clipboard when the browser allows it.
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => { copied.push(t); } }, configurable: true });
    root.querySelector<HTMLButtonElement>("#c-copy")!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(copied).toEqual([handle.program]);
    expect(root.querySelector("#c-check")!.textContent).toMatch(/^Copied the program\./);
    handle.dispose();
  });

  it("asks to run first before recording, then inserts a recording as autonomous() with a drift warning", async () => {
    document.body.innerHTML = `<main id="app"></main>`;
    const root = document.querySelector<HTMLElement>("#app")!;
    const handle = await mountCode({ root, platform: platform() });
    const record = root.querySelector<HTMLButtonElement>("#c-record")!;
    record.click();
    expect(root.querySelector("#c-record-state")!.textContent).toBe("Run your program first, then record while you drive.");
    expect(record.getAttribute("aria-pressed")).toBe("false");
    // A short recording: the lift (port 5) at 50 % for 0.1 s, then braked.
    const rec: Recording = {
      period_ms: 20,
      motors: [{ port: 5, reverse: false, drive: false }],
      samples: Array.from({ length: 10 }, (_, i) => ({ t_ms: i * 20, commands: { 5: i < 5 ? 50 : "brake" }, angles_deg: { 5: Math.min(i, 5) * 10 }, pose: { x_m: 0.35, y_m: 0.9, heading_rad: 0 }, controller: { axes: [0, 0, 0, 0], buttons: [] } })),
    };
    handle.receiveRecording(rec);
    expect(root.querySelector<HTMLElement>("#c-recorded")!.hidden).toBe(false);
    expect(root.querySelector(".record-warning")!.textContent).toMatch(/Warning: replayed commands drift on a real robot/);
    root.querySelector<HTMLButtonElement>("#c-insert-steps")!.click();
    // The starter program names the lift motor_lift, so the readable step uses that name.
    expect(handle.program).toMatch(/def autonomous\(\):\n {4}# Readable steps[\s\S]* {4}motor_lift\.spin_for\(FORWARD, 50, DEGREES, 50, PERCENT\)\n\n\ndef driver_control/);
    root.querySelector<HTMLButtonElement>("#c-insert-exact")!.click();
    expect(handle.program).toContain("    replay_port5.spin(FORWARD, 50, PERCENT)\n    wait(100, MSEC)\n    replay_port5.stop(BRAKE)\n    wait(100, MSEC)");
    expect(handle.program.match(/^def autonomous/gm)).toHaveLength(1);
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  });

  it("a run while a lesson is loaded uses clear floor and the lesson start; other runs use the match field", async () => {
    const posted: { type: string; layout?: string; start?: unknown }[] = [];
    const listeners: ((event: MessageEvent) => void)[] = [];
    const fake = {
      addEventListener: (_: string, listener: (event: MessageEvent) => void) => { listeners.push(listener); },
      postMessage: (message: { type: string }) => { posted.push(message); if (message.type === "init") queueMicrotask(() => listeners.forEach((l) => l({ data: { type: "ready" } } as MessageEvent))); },
      terminate: () => undefined,
    } as unknown as Worker;
    const isolated = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
    Object.defineProperty(globalThis, "crossOriginIsolated", { value: true, configurable: true });
    try {
      const { LESSON_START } = await import("@evo/core");
      document.body.innerHTML = `<main id="app"></main>`;
      const root = document.querySelector<HTMLElement>("#app")!;
      const handle = await mountCode({ root, platform: platform(new Map()), createWorker: () => fake });
      await new Promise((resolve) => setTimeout(resolve, 0));
      root.querySelector<HTMLButtonElement>("#c-run")!.click();
      expect(posted.filter((m) => m.type === "run").at(-1)).not.toHaveProperty("start");
      listeners.forEach((l) => l({ data: { type: "done", result: { status: "finished" } } } as MessageEvent));
      root.querySelector<HTMLButtonElement>("#c-tab-learn")!.click();
      root.querySelector<HTMLButtonElement>('[data-lesson="square"]')!.click();
      root.querySelector<HTMLButtonElement>("#c-lesson-load")!.click();
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
      root.querySelector<HTMLButtonElement>("#c-run")!.click();
      expect(posted.filter((m) => m.type === "run").at(-1)).toMatchObject({ layout: "empty", start: LESSON_START });
      handle.dispose();
    } finally {
      if (isolated === undefined) delete (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated;
      else Object.defineProperty(globalThis, "crossOriginIsolated", isolated);
    }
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

describe("replaceFunction", () => {
  it("replaces a top-level function and keeps what follows", () => {
    const src = "a = 1\n\ndef autonomous():\n    x = 1\n\n    y = 2\n\n\ndef other():\n    pass\n";
    expect(replaceFunction(src, "autonomous", "def autonomous():\n    pass\n")).toBe("a = 1\n\ndef autonomous():\n    pass\n\n\ndef other():\n    pass\n");
  });

  it("adds the function before Competition(...) or at the end", () => {
    expect(replaceFunction("x = 1\ncomp = Competition(d, a)\n", "autonomous", "def autonomous():\n    pass")).toBe("x = 1\ndef autonomous():\n    pass\n\n\ncomp = Competition(d, a)\n");
    expect(replaceFunction("x = 1\n", "autonomous", "def autonomous():\n    pass")).toBe("x = 1\n\n\ndef autonomous():\n    pass\n");
  });
});

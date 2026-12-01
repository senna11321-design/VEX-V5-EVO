import { CONTROLLER_BUTTONS, driveSpecFromAssembly, withRobotMass, KEYBOARD_DEVICE, LESSON_START, NOMINAL_START, tutorialProgram, type RunOutcome, mergeControls, readControls, type ControllerState, loadRobotAssembly, sampleRobot, THREE_WIRE_NAMES, THREE_WIRE_PORTS, type FieldSnapshot, type PortMap, type RobotAssembly, type RobotDriveSpec, type ScreenOp, type ThreeWireDevice, type ThreeWireMap, type ThreeWirePort, type RunRecord } from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { BUILDER_AUTOSAVE_KEY } from "../builder/autosave.js";
import { saveRun } from "../runs/store.js";
import type { FieldView, ViewRobot } from "../play/field-view.js";
import { exactReplay, readableSteps, type Recording } from "@evo/core";
import { createEditor, replaceFunction } from "./editor.js";
import { checkMicroPython, type CheckIssue } from "./micropython-check.js";
import { mountControlsPanel } from "./controls-panel.js";
import { mountMonteCarloPanel } from "./monte-carlo-panel.js";
import { mountLearnPanel } from "./learn-panel.js";
import { mountPhysicsPanel } from "./physics-panel.js";
import { applyCalibration } from "../calibration/store.js";
import { installTour, tourSteps } from "../help/tour.js";
import { CONTROL, REASON, type FromWorker, type ToWorker } from "./protocol.js";

const MS_PER_S = 1000;
export const PROGRAM_KEY = "evo.code.program.v1";
export const PORTS_KEY = "evo.code.ports.v1";
export const SENSORS_KEY = "evo.code.sensors.v1";
export const MODE_KEY = "evo.code.mode.v1";
/** The learner's own program, kept while a tutorial's code is in the editor. */
export const PROGRAM_BACKUP_KEY = "evo.code.program.backup.v1";

/** Sensors from the Ports table: the Inertial Sensor's Smart Port and the 3-wire devices. */
export interface SensorAssignment {
  readonly inertial: number | null;
  readonly threeWire: ThreeWireMap;
}

export const NO_SENSORS: SensorAssignment = { inertial: null, threeWire: {} };

/**
 * Shortest press the program sees, ms. A click or key tap can be shorter than
 * one simulation step (1/240 s); holding it this long lets button and screen
 * callbacks see every press.
 */
export const MIN_PRESS_MS = 50;

/** V5 Brain screen size in pixels (https://api.vex.com/v5/home/python/Screen.html: x 0–479, y 0–239). */
export const BRAIN_SCREEN = { width: 480, height: 240 } as const;

export interface CodeOptions {
  readonly root: HTMLElement;
  readonly platform: PlatformServices;
  readonly createView?: (container: HTMLElement, robots: readonly ViewRobot[]) => Promise<FieldView | null>;
  /** Creates the program worker; omitted in tests (no Python). */
  readonly createWorker?: () => Worker;
  /** URL of the self-hosted Pyodide files, ending in "/". */
  readonly pyodideURL?: string;
}

/** Motor instance → Smart Port (1–21), as chosen in the Ports table. */
export type PortAssignment = Readonly<Record<string, number>>;

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const ident = (id: string) => id.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^(\d)/, "_$1").toLowerCase();

/**
 * Default wiring: left drive motors first, then right, then the rest, from
 * port 1. Mirrored motors get `reverse=True` in the generated program (as a
 * real V5 program would), so FORWARD always drives the robot forward.
 */
export function defaultPorts(spec: RobotDriveSpec): PortAssignment {
  const out: Record<string, number> = {};
  const side = (s: "left" | "right") => [...new Set(spec.wheels.filter((w) => w.side === s && w.motor !== undefined).map((w) => w.motor!))];
  let port = 1;
  for (const id of [...side("left"), ...side("right"), ...(spec.motors ?? []).filter((m) => !m.drive).map((m) => m.id)]) {
    if (out[id] === undefined && port <= 21) out[id] = port++;
  }
  return out;
}

/** Ports table problems, in plain words. */
export function portProblems(assignment: PortAssignment, inertial: number | null = null): string[] {
  const byPort = new Map<number, string[]>();
  for (const [motor, port] of Object.entries(assignment)) byPort.set(port, [...(byPort.get(port) ?? []), motor]);
  if (inertial !== null) byPort.set(inertial, [...(byPort.get(inertial) ?? []), "the Inertial Sensor"]);
  return [...byPort].filter(([, motors]) => motors.length > 1).map(([port, motors]) => `Port ${port} is used by ${motors.join(" and ")}. Each Smart Port takes one device.`);
}

/**
 * Drivetrain geometry from the robot model, in millimetres: wheel travel
 * (π × diameter of the powered wheels), track width (left to right wheel
 * contacts) and wheel base (front to back contacts).
 */
export function drivetrainGeometry(spec: RobotDriveSpec): { wheelTravel_mm: number; trackWidth_mm: number; wheelBase_mm: number } | null {
  const powered = spec.wheels.filter((w) => w.powered);
  if (powered.length === 0) return null;
  const round = (v: number) => Math.round(v * 10) / 10;
  const xs = spec.wheels.map((w) => w.contact_m.x);
  const ys = spec.wheels.map((w) => w.contact_m.y);
  return {
    wheelTravel_mm: round(Math.PI * 2 * powered[0]!.radius_m * 1000),
    trackWidth_mm: round((Math.max(...ys) - Math.min(...ys)) * 1000),
    wheelBase_mm: round((Math.max(...xs) - Math.min(...xs)) * 1000),
  };
}

/** Starter program from the wiring: drive groups, drivetrain, other motors, sensors, arcade driver control, Competition. */
export function starterProgram(spec: RobotDriveSpec, assignment: PortAssignment, sensors: SensorAssignment = NO_SENSORS): string {
  const motorLine = (id: string) => {
    const wheel = spec.wheels.find((w) => w.motor === id);
    const reverse = wheel?.forwardSign === -1 ? "True" : "False";
    return `Motor(Ports.PORT${assignment[id]}, GearSetting.RATIO_18_1, ${reverse})`;
  };
  const group = (s: "left" | "right") => [...new Set(spec.wheels.filter((w) => w.side === s && w.motor !== undefined && assignment[w.motor] !== undefined).map((w) => w.motor!))];
  const others = (spec.motors ?? []).filter((m) => !m.drive && assignment[m.id] !== undefined);
  const lines = [
    "# V5 Python program (VEXcode V5 compatible API). Ports match the Ports table.",
    "from vex import *",
    "",
    "brain = Brain()",
    "controller = Controller()",
  ];
  for (const s of ["left", "right"] as const) {
    const ids = group(s);
    if (ids.length > 0) lines.push(`${s}_drive = MotorGroup(${ids.map(motorLine).join(", ")})`);
  }
  const hasDrive = group("left").length > 0 && group("right").length > 0;
  const geometry = drivetrainGeometry(spec);
  if (sensors.inertial !== null) lines.push(`imu = Inertial(Ports.PORT${sensors.inertial})`);
  if (hasDrive && geometry !== null) {
    const dims = `${geometry.wheelTravel_mm}, ${geometry.trackWidth_mm}, ${geometry.wheelBase_mm}, MM`;
    lines.push(sensors.inertial !== null
      ? `drivetrain = SmartDrive(left_drive, right_drive, imu, ${dims})  # wheel travel, track width, wheel base`
      : `drivetrain = DriveTrain(left_drive, right_drive, ${dims})  # wheel travel, track width, wheel base`);
  }
  for (const m of others) lines.push(`${ident(m.id)} = ${motorLine(m.id)}`);
  const sensorName: Record<ThreeWireDevice["kind"], [string, string]> = { bumper: ["bumper", "Bumper"], sonar: ["range_finder", "Sonar"], potentiometer: ["potentiometer", "Potentiometer"] };
  for (const port of THREE_WIRE_PORTS) {
    const device = sensors.threeWire[port];
    if (device === undefined) continue;
    const [name, cls] = sensorName[device.kind];
    lines.push(`${name}_${port} = ${cls}(brain.three_wire_port.${port})`);
  }
  lines.push(
    "",
    "",
    "def autonomous():",
    "    # Runs by itself for the first 0:15 of a match.",
    hasDrive ? "    left_drive.spin_for(FORWARD, 720, DEGREES, wait=False)\n    right_drive.spin_for(FORWARD, 720, DEGREES)" : "    wait(1, SECONDS)",
    "",
    "",
    "def driver_control():",
    "    # Runs for the 1:45 Driver Control Period. Left stick drives, right stick turns.",
    "    while True:",
    hasDrive ? "        forward = controller.axis3.position()\n        turn = controller.axis1.position()\n        left_drive.spin(FORWARD, forward + turn, PERCENT)\n        right_drive.spin(FORWARD, forward - turn, PERCENT)" : "        pass",
    "        wait(20, MSEC)",
    "",
    "",
    "competition = Competition(driver_control, autonomous)",
    "",
  );
  return lines.join("\n");
}

export async function mountCode(options: CodeOptions) {
  const { root, platform } = options;
  const isolated = typeof crossOriginIsolated === "boolean" && crossOriginIsolated;
  // Calibration mode (Step 6): measured values are the defaults here (Physics tab) and in the worker.
  const calibration = await applyCalibration(platform.storage);
  root.innerHTML = `
  <div class="vr-page">
  <header class="vr-toolbar">
    <a class="vr-brand" href="#/">EVO</a>
    <h1 class="vr-title">V5 Python</h1>
    <label class="vr-robot">Mode <select id="c-mode"><option value="beginner">Beginner</option><option value="expert">Expert</option></select></label>
    <label class="vr-robot">Robot <select id="c-robot"><option value="sample">Sample drive base</option><option value="builder">My robot from the builder</option></select></label>
    <div class="vr-actions" role="group" aria-label="Program">
      <button type="button" id="c-starter">New</button>
      <button type="button" id="c-export">Export .py</button>
      <button type="button" id="c-copy">Copy</button>
      <a href="#/runs" class="vr-link">Compare runs</a>
    </div>
    <span id="c-status" class="vr-status" role="status">Loading…</span>
  </header>
  <div class="code-layout">
    <section class="code-editor vr-card" aria-label="Program editor">
      <div class="vr-card-head"><h2>Program</h2><span class="vr-tag">VEX V5 Python</span></div>
      <div id="c-source" class="code-source"></div>
      <p id="c-editor-help" class="vr-hint">Tab indents. To leave the editor with the keyboard, press <kbd>Esc</kbd> then <kbd>Tab</kbd>.</p>
      <section class="vr-console" aria-labelledby="c-console-title">
        <h2 id="c-console-title" class="vr-console-title">Console</h2>
        <div id="c-errors" role="alert" class="code-errors"></div>
        <section class="code-export" aria-labelledby="c-export-title">
          <h3 id="c-export-title">Export for VEXcode V5</h3>
          <p class="play-note"><strong>Not verified on a real robot.</strong> Paste the program into a VEXcode V5 Python project. Before export it is checked against the MicroPython modules VEX lists for the V5 Brain (MicroPython 1.13, based on Python 3.4).</p>
          <div id="c-check" aria-live="polite"></div>
        </section>
      </section>
    </section>
    <section class="code-run vr-card" aria-label="Playground">
      <div class="vr-card-head vr-playground-head">
        <h2>Playground</h2>
        <span id="c-physics-badge" class="vr-badge" hidden></span>
        <div class="vr-run" role="group" aria-label="Run">
          <button type="button" id="c-run" class="vr-start">▶ Start</button>
          <button type="button" id="c-stop" class="vr-stop" disabled>■ Stop</button>
          <button type="button" id="c-match">Run match (0:15 + 1:45)</button>
          <button type="button" id="c-save-run" disabled>Save run</button>
        </div>
      </div>
      <div id="c-view" class="builder-viewport code-viewport" role="img" aria-label="3D view of the robot on the Override field."><p class="viewport-fallback"></p></div>
      <p class="vr-match" id="c-match-state"></p>
      <div class="vr-tabs" role="tablist" aria-label="Robot panels">
        <button type="button" role="tab" id="c-tab-learn" aria-controls="c-panel-learn" aria-selected="false" tabindex="-1">Learn</button>
        <button type="button" role="tab" id="c-tab-brain" aria-controls="c-panel-brain" aria-selected="true">Brain</button>
        <button type="button" role="tab" id="c-tab-controller" aria-controls="c-panel-controller" aria-selected="false" tabindex="-1">Controller</button>
        <button type="button" role="tab" id="c-tab-record" aria-controls="c-panel-record" aria-selected="false" tabindex="-1">Record</button>
        <button type="button" role="tab" id="c-tab-test" aria-controls="c-panel-test" aria-selected="false" tabindex="-1">Test</button>
        <button type="button" role="tab" id="c-tab-devices" aria-controls="c-panel-devices" aria-selected="false" tabindex="-1">Devices</button>
        <button type="button" role="tab" id="c-tab-controls" aria-controls="c-panel-controls" aria-selected="false" tabindex="-1">Controls</button>
        <button type="button" role="tab" id="c-tab-physics" aria-controls="c-panel-physics" aria-selected="false" tabindex="-1">Physics</button>
      </div>
      <div class="vr-panels">
        <div role="tabpanel" id="c-panel-learn" aria-labelledby="c-tab-learn" hidden><div id="c-learn"></div></div>
        <div role="tabpanel" id="c-panel-physics" aria-labelledby="c-tab-physics" hidden><div id="c-physics"></div></div>
        <div role="tabpanel" id="c-panel-brain" aria-labelledby="c-tab-brain">
          <figure class="brain-panel"><figcaption id="c-brain-caption">Brain screen (touch: click, or focus it and hold Space; arrow keys move the touch point)</figcaption><canvas id="c-brain" width="480" height="240" tabindex="0" role="button" aria-labelledby="c-brain-caption" aria-describedby="c-brain-text c-touch-state"></canvas><ul id="c-brain-text" class="visually-hidden"></ul><p id="c-touch-state" class="play-note">Not touched. Touch point 240, 120.</p></figure>
        </div>
        <div role="tabpanel" id="c-panel-controller" aria-labelledby="c-tab-controller" hidden>
          <section class="controller-panel" aria-label="Controller">
            <p class="play-note">Controller screen:</p><pre id="c-controller-screen" class="controller-screen"></pre>
            <p id="c-controller-state" class="play-note"></p>
            <details><summary>Keyboard controls</summary><ul class="play-help">
              <li>Default: left stick <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> (axis 3 / axis 4), right stick <kbd>I</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> (axis 2 / axis 1).</li>
              <li>L1 <kbd>Q</kbd>, L2 <kbd>Z</kbd>, R1 <kbd>O</kbd>, R2 <kbd>M</kbd>; A B X Y <kbd>1</kbd>–<kbd>4</kbd>; arrows: arrow keys. Change any of them on the Controls tab.</li>
              <li>Keys work when the editor isn't focused (press <kbd>Esc</kbd> in the editor to leave it). A gamepad works any time.</li>
            </ul></details>
          </section>
        </div>
        <div role="tabpanel" id="c-panel-record" aria-labelledby="c-tab-record" hidden>
          <p><button type="button" id="c-record" aria-pressed="false" aria-describedby="c-record-help">● Record</button> <span id="c-record-state" role="status"></span></p>
          <p id="c-record-help" class="play-note">While your program runs, Record samples the motor commands your driving produces (50 times a second), then turns them into an <code>autonomous()</code> you can insert.</p>
          <div id="c-recorded" hidden>
            <p class="record-warning"><strong>⚠ Warning:</strong> replayed commands drift on a real robot (battery level, wheel slip, field differences). Readable steps with a SmartDrive (Inertial heading) drift less.</p>
            <div class="vr-actions" role="group" aria-label="Recorded driving">
              <button type="button" id="c-insert-exact">Insert exact replay</button>
              <button type="button" id="c-insert-steps">Insert readable steps</button>
            </div>
            <details><summary>Preview the generated code</summary><pre id="c-recorded-steps" class="code-preview" tabindex="0" aria-label="Readable steps"></pre><pre id="c-recorded-exact" class="code-preview" tabindex="0" aria-label="Exact replay"></pre></details>
          </div>
        </div>
        <div role="tabpanel" id="c-panel-test" aria-labelledby="c-tab-test" hidden><div id="c-montecarlo"></div></div>
        <div role="tabpanel" id="c-panel-controls" aria-labelledby="c-tab-controls" hidden><div id="c-controls"></div></div>
        <div role="tabpanel" id="c-panel-devices" aria-labelledby="c-tab-devices" hidden>
          <table class="ports"><caption class="visually-hidden">Smart Ports</caption><thead><tr><th scope="col">Device</th><th scope="col">Smart Port</th></tr></thead><tbody id="c-ports"></tbody></table>
          <table class="ports"><caption class="visually-hidden">3-wire ports</caption><thead><tr><th scope="col">3-wire port</th><th scope="col">Device</th></tr></thead><tbody id="c-3wire"></tbody></table>
          <p class="play-note">Sensors sit on the robot's front (Bumper, Range Finder) or on a motor's shaft (Potentiometer) until the builder places them.</p><p id="c-port-problems" class="code-errors"></p>
        </div>
      </div>
    </section>
  </div>
  </div>`;
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const setStatus = (text: string) => { $("#c-status").textContent = text; };
  if (calibration.problems.length > 0) setStatus(`Some measured values were not used: ${calibration.problems.join(" ")}`);
  /** The last finished run (Delta System), until it is saved or a new run starts. */
  let lastRun: RunRecord | null = null;

  // Robot panel tabs (WAI-ARIA tabs pattern: arrow keys, Home and End move between tabs).
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('.vr-tabs [role="tab"]')];
  const selectTab = (tab: HTMLButtonElement) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(`#${t.getAttribute("aria-controls")!}`).hidden = !on;
    }
  };
  for (const tab of tabs) {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", (event) => {
      // Only the tabs shown in this mode.
      const shown = tabs.filter((t) => !t.hidden);
      const i = shown.indexOf(tab);
      const next = event.key === "ArrowRight" ? shown[(i + 1) % shown.length] : event.key === "ArrowLeft" ? shown[(i - 1 + shown.length) % shown.length] : event.key === "Home" ? shown[0] : event.key === "End" ? shown[shown.length - 1] : undefined;
      if (next === undefined) return;
      event.preventDefault();
      // Keep the arrow keys from also driving the virtual controller.
      event.stopPropagation();
      selectTab(next);
      next.focus();
    });
  }

  let assembly: RobotAssembly = sampleRobot();
  /** True when `assembly` is the user's builder robot, which a measured weight applies to. */
  let builderRobot = false;
  const robotMass = () => (builderRobot ? calibration.robotMass_kg : undefined);
  let spec = driveSpecFromAssembly(assembly);
  let assignment: PortAssignment = defaultPorts(spec);
  let sensors: SensorAssignment = NO_SENSORS;
  let view: FieldView | null = null;
  // The latest field state, redrawn when the view is rebuilt (new robot).
  let lastSnapshot: FieldSnapshot | null = null;
  let worker: Worker | null = null;
  let ready = false;
  const control = isolated ? new Int32Array(new SharedArrayBuffer(CONTROL.length * 4)) : new Int32Array(CONTROL.length);
  const interrupt = isolated ? new Uint8Array(new SharedArrayBuffer(1)) : new Uint8Array(1);

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const editor = createEditor($("#c-source"), (await platform.storage.read(PROGRAM_KEY)) ?? starterProgram(spec, assignment, sensors), {
    label: "Python program",
    describedBy: "c-editor-help",
    onChange: (text) => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => void platform.storage.write(PROGRAM_KEY, text), 400);
    },
  });
  const setProgram = (text: string) => {
    editor.set(text);
    void platform.storage.write(PROGRAM_KEY, text);
  };

  // ---------- export (MicroPython check) ----------
  const showCheck = (issues: readonly CheckIssue[], action: string) => {
    const errors = issues.filter((i) => i.severity === "error").length;
    const summary = issues.length === 0 ? `${action} No MicroPython problems found.` : `${action} ${errors} error${errors === 1 ? "" : "s"} and ${issues.length - errors} warning${issues.length - errors === 1 ? "" : "s"} for the V5 Brain:`;
    $("#c-check").innerHTML = `<p>${esc(summary)}</p>${issues.length === 0 ? "" : `<ul class="check-list">${issues.map((i) => `<li><strong>${i.severity === "error" ? "Error" : "Warning"}</strong>, line ${i.line}: ${esc(i.message)}</li>`).join("")}</ul>`}`;
  };
  const exportProgram = async () => {
    const text = editor.get();
    const issues = checkMicroPython(text);
    await platform.files.save({ suggestedName: "evo-program.py", mimeType: "text/x-python", bytes: new TextEncoder().encode(text) });
    showCheck(issues, "Exported evo-program.py.");
  };
  const copyProgram = async () => {
    const text = editor.get();
    const issues = checkMicroPython(text);
    try {
      if (typeof navigator === "undefined" || navigator.clipboard === undefined) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      showCheck(issues, "Copied the program.");
    } catch {
      showCheck(issues, "This browser did not allow copying; use Export .py instead.");
    }
  };

  // ---------- record → code ----------
  let running = false;
  let recording: Recording | null = null;
  const setRecording = (on: boolean) => {
    Atomics.store(control, CONTROL.record, on ? 1 : 0);
    const button = $<HTMLButtonElement>("#c-record");
    button.setAttribute("aria-pressed", String(on));
    button.textContent = on ? "■ Stop recording" : "● Record";
    $("#c-record-state").textContent = on ? "Recording…" : "";
  };
  /** The program's own variable names for mechanism motors, when it uses the starter names. */
  const mechanismNames = (rec: Recording): Record<number, string> => {
    const text = editor.get();
    const names: Record<number, string> = {};
    for (const m of rec.motors) {
      const found = new RegExp(`^(\\w+)\\s*=\\s*Motor\\(Ports\\.PORT${m.port}\\b`, "m").exec(text);
      if (found !== null) names[m.port] = found[1]!;
    }
    return names;
  };
  const generated = () => {
    if (recording === null) return null;
    const geometry = drivetrainGeometry(spec);
    return {
      exact: exactReplay(recording),
      steps: readableSteps(recording, { trackWidth_mm: geometry?.trackWidth_mm ?? 1, motorNames: mechanismNames(recording) }),
    };
  };
  const showRecording = (rec: Recording) => {
    recording = rec;
    setRecording(false);
    const code = generated()!;
    $("#c-recorded").hidden = false;
    $("#c-recorded-steps").textContent = code.steps;
    $("#c-recorded-exact").textContent = code.exact;
    $("#c-record-state").textContent = `Recorded ${(rec.samples.length * rec.period_ms / 1000).toFixed(1)} s (${rec.samples.length} samples). Insert it as autonomous() below.`;
  };
  const insertRecording = (kind: "exact" | "steps") => {
    const code = generated();
    if (code === null) return;
    const text = editor.get();
    setProgram(replaceFunction(text, "autonomous", code[kind]));
    const needsDrivetrain = kind === "steps" && !/^drivetrain\s*=/m.test(text);
    $("#c-record-state").textContent = `Inserted ${kind === "exact" ? "the exact replay" : "readable steps"} as autonomous().${needsDrivetrain ? " Readable steps use `drivetrain`: press New starter program or define one." : ""}`;
  };

  const renderPorts = () => {
    const motors = spec.motors ?? [];
    $("#c-ports").innerHTML = motors.map((m) => `<tr><th scope="row">${esc(m.id)}${m.drive ? " (drive)" : ""}</th><td><select data-motor="${esc(m.id)}" aria-label="Smart Port for ${esc(m.id)}"><option value="">Not plugged in</option>${Array.from({ length: 21 }, (_, i) => `<option value="${i + 1}" ${assignment[m.id] === i + 1 ? "selected" : ""}>Port ${i + 1}</option>`).join("")}</select></td></tr>`).join("");
    const portOptions = (selected: number | null | undefined) => `<option value="">Not plugged in</option>${Array.from({ length: 21 }, (_, i) => `<option value="${i + 1}" ${selected === i + 1 ? "selected" : ""}>Port ${i + 1}</option>`).join("")}`;
    $("#c-ports").insertAdjacentHTML("beforeend", `<tr><th scope="row">Inertial Sensor</th><td><select data-inertial aria-label="Smart Port for the Inertial Sensor">${portOptions(sensors.inertial)}</select></td></tr>`);
    const value = (d: ThreeWireDevice | undefined) => (d === undefined ? "" : d.kind === "potentiometer" ? `potentiometer:${d.motor}` : d.kind);
    $("#c-3wire").innerHTML = THREE_WIRE_PORTS.map((port) => {
      const current = value(sensors.threeWire[port]);
      const options = [["", "Nothing"], ["bumper", `${THREE_WIRE_NAMES.bumper} (front)`], ["sonar", `${THREE_WIRE_NAMES.sonar} (front)`], ...motors.map((m) => [`potentiometer:${m.id}`, `${THREE_WIRE_NAMES.potentiometer} on ${m.id}`])];
      return `<tr><th scope="row">${port.toUpperCase()}</th><td><select data-3wire="${port}" aria-label="Device on 3-wire port ${port.toUpperCase()}">${options.map(([v, label]) => `<option value="${esc(v!)}" ${v === current ? "selected" : ""}>${esc(label!)}</option>`).join("")}</select></td></tr>`;
    }).join("");
    $("#c-port-problems").textContent = portProblems(assignment, sensors.inertial).join(" ");
  };
  const portMap = (): PortMap => ({
    ...Object.fromEntries(Object.entries(assignment).map(([instance, port]) => [port, { kind: "motor" as const, instance }])),
    ...(sensors.inertial === null ? {} : { [sensors.inertial]: { kind: "inertial" as const } }),
  });
  const saveSensors = () => void platform.storage.write(SENSORS_KEY, JSON.stringify(sensors));

  const brainText = (ops: readonly ScreenOp[]) => {
    const canvas = $<HTMLCanvasElement>("#c-brain");
    const g = canvas.getContext("2d");
    if (g !== null) {
      g.fillStyle = "#000";
      g.fillRect(0, 0, BRAIN_SCREEN.width, BRAIN_SCREEN.height);
      g.strokeStyle = g.fillStyle = "#fff";
      g.font = "16px monospace";
      for (const op of ops) {
        // V5 rows are 20 px apart; columns about 10 px wide in the default monospace font.
        if (op.op === "text") g.fillText(op.text, (op.column - 1) * 10 + 2, op.row * 20 - 4);
        if (op.op === "rect") g.strokeRect(op.x, op.y, op.w, op.h);
        if (op.op === "circle") { g.beginPath(); g.arc(op.x, op.y, op.r, 0, 2 * Math.PI); g.stroke(); }
        if (op.op === "line") { g.beginPath(); g.moveTo(op.x1, op.y1); g.lineTo(op.x2, op.y2); g.stroke(); }
      }
    }
    $("#c-brain-text").innerHTML = ops.filter((o) => o.op === "text").map((o) => `<li>${esc((o as { text: string }).text)}</li>`).join("");
    if (touch.pressing && g !== null) {
      // Show where the screen is being touched (a ring, so it is not a colour-only cue).
      g.strokeStyle = "#ffd54a";
      g.beginPath(); g.arc(touch.x, touch.y, 8, 0, 2 * Math.PI); g.stroke();
    }
  };

  // Brain screen touch: pointer, or keyboard (Space/Enter held, arrows move the point).
  const touch = { pressing: false, x: BRAIN_SCREEN.width / 2, y: BRAIN_SCREEN.height / 2 };
  let touchDownAt = 0;
  let touchRelease: ReturnType<typeof setTimeout> | undefined;
  const brainCanvas = $<HTMLCanvasElement>("#c-brain");
  const writeTouch = () => {
    Atomics.store(control, CONTROL.touchPressing, touch.pressing ? 1 : 0);
    Atomics.store(control, CONTROL.touchX, Math.round(touch.x));
    Atomics.store(control, CONTROL.touchY, Math.round(touch.y));
    $("#c-touch-state").textContent = `${touch.pressing ? "Touching" : "Not touched"}. Touch point ${Math.round(touch.x)}, ${Math.round(touch.y)}.`;
  };
  /** Press or release the screen; a release comes no sooner than MIN_PRESS_MS after the press. */
  const setTouch = (pressing: boolean) => {
    clearTimeout(touchRelease);
    if (pressing) {
      if (!touch.pressing) touchDownAt = performance.now();
      touch.pressing = true;
      writeTouch();
      return;
    }
    const left = MIN_PRESS_MS - (performance.now() - touchDownAt);
    if (left > 0 && touch.pressing) {
      touchRelease = setTimeout(() => setTouch(false), left);
      return;
    }
    touch.pressing = false;
    writeTouch();
  };
  const pointerTouch = (event: PointerEvent, pressing: boolean) => {
    const rect = brainCanvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      touch.x = Math.max(0, Math.min(BRAIN_SCREEN.width - 1, ((event.clientX - rect.left) / rect.width) * BRAIN_SCREEN.width));
      touch.y = Math.max(0, Math.min(BRAIN_SCREEN.height - 1, ((event.clientY - rect.top) / rect.height) * BRAIN_SCREEN.height));
    }
    setTouch(pressing);
  };
  brainCanvas.addEventListener("pointerdown", (e) => { brainCanvas.setPointerCapture?.(e.pointerId); pointerTouch(e, true); });
  brainCanvas.addEventListener("pointermove", (e) => { if (touch.pressing) pointerTouch(e, true); });
  brainCanvas.addEventListener("pointerup", (e) => pointerTouch(e, false));
  brainCanvas.addEventListener("pointercancel", (e) => pointerTouch(e, false));
  const TOUCH_STEP = 10;
  brainCanvas.addEventListener("keydown", (event) => {
    const move: Record<string, [number, number]> = { ArrowLeft: [-TOUCH_STEP, 0], ArrowRight: [TOUCH_STEP, 0], ArrowUp: [0, -TOUCH_STEP], ArrowDown: [0, TOUCH_STEP] };
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      setTouch(true);
      return;
    } else if (move[event.key] !== undefined) {
      touch.x = Math.max(0, Math.min(BRAIN_SCREEN.width - 1, touch.x + move[event.key]![0]));
      touch.y = Math.max(0, Math.min(BRAIN_SCREEN.height - 1, touch.y + move[event.key]![1]));
    } else return;
    // Keep these keys for the Brain screen (not the Controller) while it has focus.
    event.preventDefault();
    event.stopPropagation();
    writeTouch();
  });
  brainCanvas.addEventListener("keyup", (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    setTouch(false);
  });
  brainCanvas.addEventListener("blur", () => { if (touch.pressing) setTouch(false); });

  const controls = await mountControlsPanel($("#c-controls"), platform);
  const pressed = new Set<string>();
  let padState: ControllerState | null = null;
  const writeController = () => {
    const keys = readControls(controls.profile(KEYBOARD_DEVICE), pressed, null);
    const state = padState === null ? keys : mergeControls(keys, padState);
    const { axes, buttons } = state;
    axes.forEach((v, i) => Atomics.store(control, CONTROL.axis1 + i, Math.round(v)));
    Atomics.store(control, CONTROL.buttons, CONTROLLER_BUTTONS.reduce((mask, b, i) => mask | (buttons.has(b) ? 1 << i : 0), 0));
    $("#c-controller-state").textContent = `Axis 1 ${axes[0]}, axis 2 ${axes[1]}, axis 3 ${axes[2]}, axis 4 ${axes[3]}. Buttons: ${buttons.size === 0 ? "none" : [...buttons].join(", ")}.`;
  };
  const isBound = (key: string) => Object.values(controls.profile(KEYBOARD_DEVICE).bindings).some((b) => b.kind === "key" && b.key === key);
  const onKey = (event: KeyboardEvent, down: boolean) => {
    if (controls.capturing()) return;
    const target = event.target as HTMLElement | null;
    if (target !== null && (["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName) || target.isContentEditable)) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    // A key may have been unbound while held: always let it go.
    if (!isBound(key) && !(pressed.has(key) && !down)) return;
    event.preventDefault();
    clearTimeout(keyRelease.get(key));
    if (down) {
      if (!pressed.has(key)) keyDownAt.set(key, performance.now());
      pressed.add(key);
    } else {
      // Hold short taps for MIN_PRESS_MS so the program sees them.
      const left = MIN_PRESS_MS - (performance.now() - (keyDownAt.get(key) ?? 0));
      if (left > 0) {
        keyRelease.set(key, setTimeout(() => { pressed.delete(key); writeController(); }, left));
        return;
      }
      pressed.delete(key);
    }
    writeController();
  };
  const keyDownAt = new Map<string, number>();
  const keyRelease = new Map<string, ReturnType<typeof setTimeout>>();
  const keydown = (e: KeyboardEvent) => onKey(e, true);
  const keyup = (e: KeyboardEvent) => onKey(e, false);
  window.addEventListener("keydown", keydown);
  window.addEventListener("keyup", keyup);
  const pollPad = setInterval(() => {
    void platform.input.readGamepads().then((pads) => {
      controls.update(pads);
      const pad = pads[0];
      const next = pad === undefined || controls.capturing() ? null : readControls(controls.profile(pad.id), new Set(), pad);
      if (next === null && padState === null) return;
      padState = next;
      writeController();
    }).catch(() => undefined);
  }, 20);

  const loadRobot = async () => {
    builderRobot = false;
    if ($<HTMLSelectElement>("#c-robot").value === "builder") {
      const saved = await platform.storage.read(BUILDER_AUTOSAVE_KEY);
      if (saved === null) { setStatus("No builder robot is saved yet; using the sample drive base."); assembly = sampleRobot(); }
      else { assembly = loadRobotAssembly(JSON.parse(saved)); builderRobot = true; }
    } else assembly = sampleRobot();
    spec = withRobotMass(driveSpecFromAssembly(assembly), robotMass());
    const saved = await platform.storage.read(PORTS_KEY);
    const stored = saved === null ? null : (JSON.parse(saved) as PortAssignment);
    const known = new Set((spec.motors ?? []).map((m) => m.id));
    assignment = stored !== null && Object.keys(stored).every((id) => known.has(id)) ? stored : defaultPorts(spec);
    const savedSensors = await platform.storage.read(SENSORS_KEY);
    const storedSensors = savedSensors === null ? null : (JSON.parse(savedSensors) as SensorAssignment);
    // Potentiometers must sit on a motor this robot has.
    const sensorsValid = storedSensors !== null && Object.values(storedSensors.threeWire).every((d) => d.kind !== "potentiometer" || known.has(d.motor));
    sensors = sensorsValid ? storedSensors : NO_SENSORS;
    renderPorts();
    view?.dispose();
    const container = $("#c-view");
    container.querySelector("canvas")?.remove();
    view = options.createView === undefined ? null : await options.createView(container, [{ id: "red1", assembly, spec }]).catch(() => null);
    if (lastSnapshot !== null) view?.render(lastSnapshot);
  };

  const startWorker = () => {
    if (options.createWorker === undefined) { setStatus("Python is not available here."); return; }
    if (!isolated) {
      setStatus("Python needs this page to be cross-origin isolated. Reload the page; if this stays, your browser blocked the helper service worker.");
      $<HTMLButtonElement>("#c-run").disabled = $<HTMLButtonElement>("#c-match").disabled = true;
      return;
    }
    worker?.terminate();
    worker = options.createWorker();
    ready = false;
    setStatus("Starting Python (first time downloads about 10 MB)…");
    worker.addEventListener("message", (event: MessageEvent<FromWorker>) => {
      const m = event.data;
      if (m.type === "ready") { ready = true; setStatus("Ready. Run your program."); }
      if (m.type === "failed") setStatus(m.message);
      if (m.type === "pose") {
        lastSnapshot = m.snapshot;
        view?.render(m.snapshot);
      }
      if (m.type === "frame") {
        lastSnapshot = m.snapshot;
        trackRun(m.snapshot, m.screen);
        view?.render(m.snapshot);
        brainText(m.screen);
        $("#c-controller-screen").textContent = m.controllerScreen.rows.join("\n");
        if (m.controllerScreen.rumble !== null) setStatus(`Controller rumble: ${m.controllerScreen.rumble}`);
        $("#c-match-state").textContent = m.phase === "free" ? `Running · ${m.time_s.toFixed(1)} s · red ${m.score.red}, blue ${m.score.blue}` : `${m.phase} · ${Math.ceil(m.timeLeft_s)} s left · red ${m.score.red}, blue ${m.score.blue}`;
      }
      if (m.type === "recording") showRecording(m.recording);
      if (m.type === "trial") monteCarlo.trial(m.result, m.done, m.runs);
      if (m.type === "montecarloDone") {
        testing = false;
        $<HTMLButtonElement>("#c-stop").disabled = true;
        for (const id of ["#c-run", "#c-match"]) $<HTMLButtonElement>(id).disabled = false;
        setStatus(m.cancelled ? "Test stopped." : "Test finished.");
        monteCarlo.finished(m.results, m.cancelled);
      }
      if (m.type === "done") {
        running = false;
        lastRun = m.run ?? null;
        $<HTMLButtonElement>("#c-save-run").disabled = lastRun === null;
        const state = $("#c-match-state");
        state.textContent = (state.textContent ?? "").replace(/^Running/, "Ended");
        const end = lastSnapshot?.robots[0];
        if (end !== undefined) learn.runDone({ status: m.result.status, start: runStart(), end: { x_m: end.position_m.x, y_m: end.position_m.y, heading_rad: end.heading_rad }, maxTravel_mm: runTrack.maxTravel_mm, source: runTrack.source, screenText: runTrack.screenText } satisfies RunOutcome);
        setRecording(false);
        $<HTMLButtonElement>("#c-stop").disabled = true;
        const r = m.result;
        $("#c-errors").textContent = r.status === "error" ? `${r.error.line === undefined ? "" : `Line ${r.error.line}: `}${r.error.message}` : "";
        if (r.status === "error" && r.error.line !== undefined) editor.selectLine(r.error.line);
        setStatus(r.status === "error" ? "The program stopped with an error." : r.status === "stopped" ? "Stopped." : m.final !== undefined ? `Match over: red ${m.final.red}, blue ${m.final.blue}. ${m.final.summary}` : "Program finished.");
      }
    });
    const message: ToWorker = { type: "init", assembly, ports: portMap(), threeWire: sensors.threeWire, indexURL: options.pyodideURL ?? "./pyodide/", control: control.buffer as SharedArrayBuffer, interrupt: interrupt.buffer as SharedArrayBuffer, simOverrides: physics.overrides(), measured: { sim: calibration.simValues, ...(robotMass() === undefined ? {} : { robotMass_kg: robotMass() }) } };
    worker.postMessage(message);
  };

  const run = (mode: "free" | "match") => {
    if (testing) { setStatus("A test is running; stop it first."); return; }
    const problems = portProblems(assignment, sensors.inertial);
    if (problems.length > 0) { $("#c-errors").textContent = problems.join(" "); return; }
    if (worker === null || !ready) { setStatus("Python is still starting."); return; }
    $("#c-errors").textContent = "";
    $<HTMLButtonElement>("#c-stop").disabled = false;
    lastRun = null;
    $<HTMLButtonElement>("#c-save-run").disabled = true;
    setStatus(mode === "match" ? "Match running: autonomous first." : "Running.");
    running = true;
    runTrack = { maxTravel_mm: 0, source: editor.get(), screenText: [] };
    worker.postMessage({ type: "run", code: editor.get(), mode, ...(lessonLoaded ? { layout: "empty" as const, start: LESSON_START } : {}) } satisfies ToWorker);
  };

  let testing = false;
  const monteCarlo = mountMonteCarloPanel($("#c-montecarlo"), (runs, seed) => {
    const problems = portProblems(assignment, sensors.inertial);
    if (problems.length > 0) { monteCarlo.refused(problems.join(" ")); return false; }
    if (worker === null || !ready) { monteCarlo.refused("Python is still starting."); return false; }
    if (running) { monteCarlo.refused("Stop the running program first."); return false; }
    testing = true;
    $<HTMLButtonElement>("#c-stop").disabled = false;
    for (const id of ["#c-run", "#c-match"]) $<HTMLButtonElement>(id).disabled = true;
    setStatus(`Testing autonomous() ${runs} times…`);
    worker.postMessage({ type: "montecarlo", code: editor.get(), runs, seed } satisfies ToWorker);
    return true;
  });

  root.addEventListener("click", (event) => {
    const id = (event.target as HTMLElement).closest("button")?.id;
    if (id === "c-run") run("free");
    if (id === "c-match") run("match");
    if (id === "c-stop") {
      Atomics.store(control, CONTROL.reason, REASON.stop);
      interrupt[0] = 2;
      setStatus("Stopping…");
    }
    if (id === "c-save-run" && lastRun !== null) {
      const record = lastRun;
      void saveRun(platform.storage, record).then(
        () => {
          lastRun = null;
          $<HTMLButtonElement>("#c-save-run").disabled = true;
          setStatus(`Run saved: ${record.label}, ${record.completed ? "complete" : "incomplete"}, ${(record.duration_ms / MS_PER_S).toFixed(2)} s. Compare it on the Runs page.`);
        },
        (error: unknown) => setStatus(`The run could not be saved (${error instanceof Error ? error.message : "storage error"}). Free some browser storage and try again.`),
      );
    }
    if (id === "c-starter") setProgram(starterProgram(spec, assignment, sensors));
    if (id === "c-export") void exportProgram();
    if (id === "c-copy") void copyProgram();
    if (id === "c-record") {
      const on = Atomics.load(control, CONTROL.record) !== 1;
      if (on && !running) { $("#c-record-state").textContent = "Run your program first, then record while you drive."; return; }
      setRecording(on);
    }
    if (id === "c-insert-exact") insertRecording("exact");
    if (id === "c-insert-steps") insertRecording("steps");
  });
  root.addEventListener("change", (event) => {
    const target = event.target as HTMLSelectElement;
    if (target.id === "c-robot") void loadRobot().then(startWorker);
    if (target.dataset.inertial !== undefined) {
      sensors = { ...sensors, inertial: target.value === "" ? null : Number(target.value) };
      renderPorts();
      saveSensors();
      startWorker();
    }
    const wirePort = target.dataset["3wire"] as ThreeWirePort | undefined;
    if (wirePort !== undefined) {
      const next: Partial<Record<ThreeWirePort, ThreeWireDevice>> = { ...sensors.threeWire };
      const [kind, motorId] = target.value.split(":");
      if (kind === "bumper" || kind === "sonar") next[wirePort] = { kind };
      else if (kind === "potentiometer" && motorId !== undefined) next[wirePort] = { kind, motor: motorId };
      else delete next[wirePort];
      sensors = { ...sensors, threeWire: next };
      renderPorts();
      saveSensors();
      startWorker();
    }
    const motor = target.dataset.motor;
    if (motor !== undefined) {
      const next = { ...assignment };
      if (target.value === "") delete next[motor];
      else next[motor] = Number(target.value);
      assignment = next;
      renderPorts();
      void platform.storage.write(PORTS_KEY, JSON.stringify(assignment));
      startWorker();
    }
  });

  // ---------- beginner and expert modes ----------
  let runTrack: { maxTravel_mm: number; source: string; screenText: readonly string[] } = { maxTravel_mm: 0, source: "", screenText: [] };
  function trackRun(snapshot: FieldSnapshot, screen: readonly ScreenOp[]): void {
    const r = snapshot.robots[0];
    if (r !== undefined) runTrack.maxTravel_mm = Math.max(runTrack.maxTravel_mm, Math.hypot(r.position_m.x - runStart().x_m, r.position_m.y - runStart().y_m) * 1000);
    runTrack.screenText = screen.filter((o) => o.op === "text").map((o) => (o as { text: string }).text);
  }
  /** While a lesson is loaded, runs use clear floor (Goals kept) and start in open floor: lessons are about code, not dodging. */
  let lessonLoaded = false;
  const runStart = () => (lessonLoaded ? LESSON_START : NOMINAL_START);
  const learn = await mountLearnPanel($("#c-learn"), platform, {
    load: (tutorial) => {
      void platform.storage.read(PROGRAM_BACKUP_KEY).then(async (backup) => {
        // Keep the learner's own program once; later lessons don't overwrite the backup.
        if (backup === null) await platform.storage.write(PROGRAM_BACKUP_KEY, editor.get());
        setProgram(tutorialProgram(starterProgram(spec, assignment, sensors), tutorial));
        learn.setBackup(true);
        lessonLoaded = true;
      });
    },
    restore: () => {
      void platform.storage.read(PROGRAM_BACKUP_KEY).then(async (backup) => {
        if (backup === null) return;
        setProgram(backup);
        await platform.storage.remove(PROGRAM_BACKUP_KEY);
        learn.setBackup(false);
        lessonLoaded = false;
      });
    },
  });
  learn.setBackup((await platform.storage.read(PROGRAM_BACKUP_KEY)) !== null);
  lessonLoaded = (await platform.storage.read(PROGRAM_BACKUP_KEY)) !== null;
  const showPhysicsBadge = (overrides: Readonly<Record<string, number>>) => {
    const n = Object.keys(overrides).length;
    $("#c-physics-badge").hidden = n === 0;
    $("#c-physics-badge").textContent = `Physics changed: ${n} value${n === 1 ? "" : "s"}`;
  };
  const physics = await mountPhysicsPanel($("#c-physics"), platform, (overrides) => {
    showPhysicsBadge(overrides);
    worker?.postMessage({ type: "physics", overrides } satisfies ToWorker);
  });
  showPhysicsBadge(physics.overrides());
  const setMode = (mode: "beginner" | "expert") => {
    $<HTMLSelectElement>("#c-mode").value = mode;
    $("#c-tab-learn").hidden = mode !== "beginner";
    $("#c-tab-physics").hidden = mode !== "expert";
    const selected = tabs.find((t) => t.getAttribute("aria-selected") === "true");
    if (selected === undefined || selected.hidden) selectTab($("#c-tab-brain"));
  };
  setMode((await platform.storage.read(MODE_KEY)) === "expert" ? "expert" : "beginner");
  $("#c-mode").addEventListener("change", (event) => {
    const mode = (event.target as HTMLSelectElement).value === "expert" ? "expert" : "beginner";
    setMode(mode);
    void platform.storage.write(MODE_KEY, mode);
    setStatus(mode === "expert" ? "Expert mode: the Physics tab shows every simulation value." : "Beginner mode: the Learn tab has guided lessons.");
  });

  await loadRobot();
  writeController();
  writeTouch();
  startWorker();
  await installTour({ root, storage: platform.storage, page: "code", buttonHost: $(".vr-toolbar"), steps: tourSteps.code });
  return {
    get assignment() { return assignment; },
    dispose() {
      clearInterval(pollPad);
      controls.dispose();
      clearTimeout(touchRelease);
      keyRelease.forEach((t) => clearTimeout(t));
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      worker?.terminate();
      view?.dispose();
      editor.destroy();
    },
    /** The editor's program text. */
    get program() { return editor.get(); },
    /** For tests: show a recording as if the worker had sent it. */
    receiveRecording(rec: Recording) { showRecording(rec); },
  };
}

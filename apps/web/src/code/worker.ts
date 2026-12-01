/// <reference lib="webworker" />
import {
  CONTROLLER_BUTTONS,
  createMatch,
  driveSpecFromAssembly,
  evaluateField,
  FieldRunCapture,
  hashText,
  OverrideFieldSim,
  Recorder,
  scoreMatch,
  startMatch,
  stepMatch,
  timeRemaining_s,
  applySimOverrides,
  setMeasuredSimValues,
  withRobotMass,
  NOMINAL_START,
  V5Bridge,
  variations,
  type FieldState,
  type MatchState,
  type PortMap,
  type RobotAssembly,
  type ThreeWireMap,
  type TrialResult,
} from "@evo/core";
import { CONTROL, REASON, type FromWorker, type ToWorker } from "./protocol.js";
import { runTrial } from "./monte-carlo-run.js";
import { PythonRuntime, type InterruptReason } from "./runtime.js";

/**
 * Program worker: owns the field simulation, the match clock and Python, so a
 * running program can read the controller and pace `wait()` to real time
 * without blocking the page (ADR 0005).
 */
declare const self: DedicatedWorkerGlobalScope;
const post = (message: FromWorker) => self.postMessage(message);
const FRAME_INTERVAL_MS = 1000 / 30;
/** HH:MM:SS inside an ISO 8601 time stamp (default run label). */
const ISO_TIME = [11, 19] as const;

let runtime: PythonRuntime | null = null;
let control: Int32Array | null = null;
let assembly: RobotAssembly | null = null;
let ports: PortMap = {};
let threeWire: ThreeWireMap = {};
/** Calibration mode: measured weight of the robot (kg), applied to every field this worker builds. */
let robotMass_kg: number | undefined;
const robotSpec = (robot: RobotAssembly) => withRobotMass(driveSpecFromAssembly(robot), robotMass_kg);

self.addEventListener("message", (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === "init") void init(message);
  if (message.type === "run") void run(message.code, message.mode, message.layout ?? "headToHead", message.start);
  if (message.type === "physics") applyPhysics(message.overrides);
  if (message.type === "montecarlo") void monteCarlo(message.code, message.runs, message.seed);
});

async function init(message: Extract<ToWorker, { type: "init" }>): Promise<void> {
  try {
    control = new Int32Array(message.control);
    assembly = message.assembly;
    ports = message.ports;
    threeWire = message.threeWire;
    robotMass_kg = message.measured?.robotMass_kg;
    // Measured values are the defaults; expert overrides go on top.
    const problems = setMeasuredSimValues(message.measured?.sim ?? {});
    if (problems.length > 0) post({ type: "failed", message: `Some measured values were not applied: ${problems.join(" ")}` });
    applyPhysics(message.simOverrides);
    // Show the robot at its start pose right away (Python takes a while to load).
    const field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec: robotSpec(assembly) }]);
    post({ type: "pose", snapshot: field.snapshot() });
    field.dispose();
    const { loadPyodide } = (await import(/* @vite-ignore */ `${message.indexURL}pyodide.mjs`)) as typeof import("pyodide");
    runtime ??= await PythonRuntime.create(() => loadPyodide({ indexURL: message.indexURL }), new Uint8Array(message.interrupt));
    post({ type: "ready" });
  } catch (error) {
    post({ type: "failed", message: `Python could not start: ${error instanceof Error ? error.message : String(error)}` });
  }
}

async function run(code: string, mode: "free" | "match", layout: "headToHead" | "empty", start?: { readonly x_m: number; readonly y_m: number; readonly heading_rad: number }): Promise<void> {
  if (runtime === null || control === null || assembly === null) return;
  const c = control;
  const py = runtime;
  const spec = robotSpec(assembly);
  const field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec, ...(start === undefined ? {} : { start }) }], { layout });
  const driveMotors = new Set(spec.wheels.map((w) => w.motor).filter((m) => m !== undefined));
  const drivePorts = new Set(Object.entries(ports).filter(([, d]) => d.kind === "motor" && driveMotors.has(d.instance)).map(([p]) => Number(p)));
  let recorder: Recorder | null = null;
  const finishRecording = () => {
    if (recorder === null) return;
    post({ type: "recording", recording: recorder.recording() });
    recorder = null;
  };
  let match: MatchState | null = mode === "match" ? startMatch(createMatch("headToHead")) : null;
  let autoState: FieldState | null = null;
  let final: { red: number; blue: number; summary: string } | undefined;
  const startReal = performance.now();
  let lastFrame = -Infinity;
  Atomics.store(c, CONTROL.reason, REASON.none);
  // Delta System: record the run in simulated time (docs/RUNS.md "Capture").
  const runAssembly = assembly;
  const capture = new FieldRunCapture(field, {
    id: crypto.randomUUID(),
    label: `${mode === "match" ? "Program match" : "Program"} ${new Date().toISOString().slice(...ISO_TIME)}`,
    kind: mode === "match" ? "head-to-head" : "program",
    robot: { assemblyId: runAssembly.id, assemblyName: runAssembly.name, hash: hashText(JSON.stringify(runAssembly)) },
    seed: 0,
    robotId: "red1",
    alliance: "red",
  }, match === null ? "free" : match.phase);
  const controls = (): Record<string, number> => {
    const values: Record<string, number> = {};
    for (let i = 0; i < 4; i += 1) values[`axis${i + 1}`] = Atomics.load(c, CONTROL.axis1 + i);
    const mask = Atomics.load(c, CONTROL.buttons);
    CONTROLLER_BUTTONS.forEach((b, i) => { values[b] = (mask >> i) & 1; });
    return values;
  };

  const controller = () => ({
    axes: [Atomics.load(c, CONTROL.axis1), Atomics.load(c, CONTROL.axis1 + 1), Atomics.load(c, CONTROL.axis1 + 2), Atomics.load(c, CONTROL.axis1 + 3)] as [number, number, number, number],
    buttons: new Set<string>(CONTROLLER_BUTTONS.filter((_, i) => (Atomics.load(c, CONTROL.buttons) >> i) & 1)),
  });
  const bridge: V5Bridge = new V5Bridge(field, "red1", ports, {
    controller,
    // Record button (shared memory, since Python blocks this worker's message loop).
    beforeStep: (steps) => {
      const on = Atomics.load(c, CONTROL.record) === 1;
      if (on && recorder === null) recorder = new Recorder(bridge, field, "red1", drivePorts, controller);
      if (!on) finishRecording();
      recorder?.onStep(steps);
    },
    afterStep: (time_s) => {
      if (match !== null) {
        const before = match.phase;
        const result = stepMatch(match, 1 / 240, false);
        match = result.state;
        for (const e of result.events) {
          if (e.kind !== "phase") continue;
          if (before === "autonomous") autoState = field.fieldState();
          if (before === "autonomous" || (before === "driver" && e.phase === "scoring")) {
            Atomics.store(c, CONTROL.reason, REASON.periodEnd);
            py.interrupt();
          }
        }
      }
      capture.afterStep(controls(), match?.phase);
      // Pace simulated time to real time.
      const ahead = startReal + time_s * 1000 - performance.now();
      if (ahead > 1) Atomics.wait(c, CONTROL.pace, 0, ahead);
      const now = performance.now();
      if (now - lastFrame >= FRAME_INTERVAL_MS) {
        lastFrame = now;
        sendFrame(time_s);
      }
    },
    checkInterrupt: () => py.checkInterrupt(),
    phase: () => (match === null ? "free" : match.phase),
    touch: () => ({ pressing: Atomics.load(c, CONTROL.touchPressing) === 1, x: Atomics.load(c, CONTROL.touchX), y: Atomics.load(c, CONTROL.touchY) }),
  }, { threeWire });

  function sendFrame(time_s: number): void {
    const live = evaluateField(field.fieldState(), "final");
    post({ type: "frame", snapshot: field.snapshot(), time_s, screen: bridge.screenOps(), controllerScreen: bridge.takeControllerScreen(), phase: match?.phase ?? "free", timeLeft_s: match === null ? 0 : timeRemaining_s(match), score: { red: live.red, blue: live.blue } });
  }

  const takeInterrupt = (): InterruptReason | null => {
    const reason = Atomics.exchange(c, CONTROL.reason, REASON.none);
    return reason === REASON.stop ? "stop" : reason === REASON.periodEnd ? "period-end" : null;
  };
  const result = await py.run(code, bridge, { mode, takeInterrupt });
  finishRecording();
  if (match !== null && match.phase !== "autonomous") {
    const score = scoreMatch(autoState ?? field.fieldState(), field.fieldState());
    final = { red: score.red, blue: score.blue, summary: score.bonus.reason };
  }
  // The last state (a short program may end before the first paced frame).
  sendFrame(bridge.timeMs() / 1000);
  // Complete: a match whose clock ran out, or a free program that finished.
  const completed = match !== null ? capture.ended : result.status === "finished";
  const runRecord = capture.finish({ completed, createdAt: new Date().toISOString(), ...(final === undefined ? {} : { score: { red: final.red, blue: final.blue } }) });
  post({ type: "done", result, run: runRecord, ...(final === undefined ? {} : { final }) });
  field.dispose();
}

/** Monte Carlo test: trials one after another, unpaced, reporting each. */
async function monteCarlo(code: string, runs: number, seed: number): Promise<void> {
  if (runtime === null || control === null || assembly === null) return;
  const c = control;
  const spec = robotSpec(assembly);
  const motorPorts = Object.entries(ports).filter(([, d]) => d.kind === "motor").map(([p]) => Number(p));
  const cancelled = () => Atomics.load(c, CONTROL.reason) === REASON.stop;
  Atomics.store(c, CONTROL.reason, REASON.none);
  const results: TrialResult[] = [];
  for (const variation of variations(runs, seed, motorPorts, NOMINAL_START)) {
    if (cancelled()) break;
    const result = await runTrial(runtime, code, spec, ports, threeWire, variation, cancelled);
    if (cancelled()) break;
    results.push(result);
    post({ type: "trial", result, done: results.length, runs });
  }
  post({ type: "montecarloDone", results, cancelled: cancelled() });
  Atomics.store(c, CONTROL.reason, REASON.none);
}

/** Expert mode: physics values for this worker's simulations (defaults for any not given). */
function applyPhysics(overrides: Readonly<Record<string, number>>): void {
  const problems = applySimOverrides(overrides);
  if (problems.length > 0) post({ type: "failed", message: `Some physics values were not applied: ${problems.join(" ")}` });
}

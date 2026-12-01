/// <reference lib="webworker" />
import {
  CONTROLLER_BUTTONS,
  createMatch,
  driveSpecFromAssembly,
  evaluateField,
  OverrideFieldSim,
  scoreMatch,
  startMatch,
  stepMatch,
  timeRemaining_s,
  V5Bridge,
  type FieldState,
  type MatchState,
  type PortMap,
  type RobotAssembly,
  type ThreeWireMap,
} from "@evo/core";
import { CONTROL, REASON, type FromWorker, type ToWorker } from "./protocol.js";
import { PythonRuntime, type InterruptReason } from "./runtime.js";

/**
 * Program worker: owns the field simulation, the match clock and Python, so a
 * running program can read the controller and pace `wait()` to real time
 * without blocking the page (ADR 0005).
 */
declare const self: DedicatedWorkerGlobalScope;
const post = (message: FromWorker) => self.postMessage(message);
const FRAME_INTERVAL_MS = 1000 / 30;

let runtime: PythonRuntime | null = null;
let control: Int32Array | null = null;
let assembly: RobotAssembly | null = null;
let ports: PortMap = {};
let threeWire: ThreeWireMap = {};

self.addEventListener("message", (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === "init") void init(message);
  if (message.type === "run") void run(message.code, message.mode);
});

async function init(message: Extract<ToWorker, { type: "init" }>): Promise<void> {
  try {
    control = new Int32Array(message.control);
    assembly = message.assembly;
    ports = message.ports;
    threeWire = message.threeWire;
    const { loadPyodide } = (await import(/* @vite-ignore */ `${message.indexURL}pyodide.mjs`)) as typeof import("pyodide");
    runtime ??= await PythonRuntime.create(() => loadPyodide({ indexURL: message.indexURL }), new Uint8Array(message.interrupt));
    post({ type: "ready" });
  } catch (error) {
    post({ type: "failed", message: `Python could not start: ${error instanceof Error ? error.message : String(error)}` });
  }
}

async function run(code: string, mode: "free" | "match"): Promise<void> {
  if (runtime === null || control === null || assembly === null) return;
  const c = control;
  const py = runtime;
  const field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec: driveSpecFromAssembly(assembly) }]);
  let match: MatchState | null = mode === "match" ? startMatch(createMatch("headToHead")) : null;
  let autoState: FieldState | null = null;
  let final: { red: number; blue: number; summary: string } | undefined;
  const startReal = performance.now();
  let lastFrame = -Infinity;
  Atomics.store(c, CONTROL.reason, REASON.none);

  const bridge = new V5Bridge(field, "red1", ports, {
    controller: () => ({
      axes: [Atomics.load(c, CONTROL.axis1), Atomics.load(c, CONTROL.axis1 + 1), Atomics.load(c, CONTROL.axis1 + 2), Atomics.load(c, CONTROL.axis1 + 3)],
      buttons: new Set(CONTROLLER_BUTTONS.filter((_, i) => (Atomics.load(c, CONTROL.buttons) >> i) & 1)),
    }),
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
      // Pace simulated time to real time.
      const ahead = startReal + time_s * 1000 - performance.now();
      if (ahead > 1) Atomics.wait(c, CONTROL.pace, 0, ahead);
      const now = performance.now();
      if (now - lastFrame >= FRAME_INTERVAL_MS) {
        lastFrame = now;
        const live = evaluateField(field.fieldState(), "final");
        post({ type: "frame", snapshot: field.snapshot(), time_s, screen: bridge.screenOps(), controllerScreen: bridge.takeControllerScreen(), phase: match?.phase ?? "free", timeLeft_s: match === null ? 0 : timeRemaining_s(match), score: { red: live.red, blue: live.blue } });
      }
    },
    checkInterrupt: () => py.checkInterrupt(),
    phase: () => (match === null ? "free" : match.phase),
    touch: () => ({ pressing: Atomics.load(c, CONTROL.touchPressing) === 1, x: Atomics.load(c, CONTROL.touchX), y: Atomics.load(c, CONTROL.touchY) }),
  }, { threeWire });

  const takeInterrupt = (): InterruptReason | null => {
    const reason = Atomics.exchange(c, CONTROL.reason, REASON.none);
    return reason === REASON.stop ? "stop" : reason === REASON.periodEnd ? "period-end" : null;
  };
  const result = await py.run(code, bridge, { mode, takeInterrupt });
  if (match !== null && match.phase !== "autonomous") {
    const score = scoreMatch(autoState ?? field.fieldState(), field.fieldState());
    final = { red: score.red, blue: score.blue, summary: score.bonus.reason };
  }
  post({ type: "done", result, ...(final === undefined ? {} : { final }) });
  field.dispose();
}

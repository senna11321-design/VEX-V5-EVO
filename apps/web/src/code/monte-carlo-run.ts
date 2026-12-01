import { createMatch, evaluateField, OverrideFieldSim, startMatch, stepMatch, V5Bridge, type MatchState, type PortMap, type RobotDriveSpec, type ThreeWireMap, type TrialResult, type Variation } from "@evo/core";
import type { InterruptReason, PythonRuntime } from "./runtime.js";

const STEP_S = 1 / 240;

/**
 * One Monte Carlo trial: the program's `autonomous()` (or, without a
 * Competition, its top level) for the Autonomous Period, as fast as the
 * computer allows, with the trial's start pose, motor strengths and sensor
 * seed. Returns where the robot ended and the red score.
 */
export async function runTrial(runtime: PythonRuntime, code: string, spec: RobotDriveSpec, ports: PortMap, threeWire: ThreeWireMap, variation: Variation, cancelled: () => boolean = () => false, layout: "headToHead" | "empty" = "headToHead"): Promise<TrialResult> {
  // The real match layout by default, so contact with game objects is part of the test.
  const field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec, start: variation.start }], { layout });
  try {
    let match: MatchState = startMatch(createMatch("headToHead"));
    let pending: InterruptReason | null = null;
    const stop = () => {
      if (pending !== null) return;
      pending = "stop";
      runtime.interrupt();
    };
    const bridge = new V5Bridge(field, "red1", ports, {
      controller: () => ({ axes: [0, 0, 0, 0], buttons: new Set() }),
      afterStep: () => {
        match = stepMatch(match, STEP_S, false).state;
        // The trial ends with the Autonomous Period (or when the tester is stopped).
        if (match.phase !== "autonomous" || cancelled()) stop();
      },
      checkInterrupt: () => runtime.checkInterrupt(),
      phase: () => "autonomous",
    }, { threeWire, seed: variation.sensorSeed, motorGain: variation.motorGain });
    const takeInterrupt = (): InterruptReason | null => {
      const reason = pending ?? (cancelled() ? "stop" : null);
      pending = null;
      return reason;
    };
    const result = await runtime.run(code, bridge, { mode: "match", takeInterrupt });
    const r = field.snapshot().robots[0]!;
    const score = evaluateField(field.fieldState(), "autonomous").red;
    return {
      index: variation.index,
      end: { x_m: r.position_m.x, y_m: r.position_m.y, heading_rad: r.heading_rad },
      score,
      ...(result.status === "error" ? { error: `${result.error.line === undefined ? "" : `Line ${result.error.line}: `}${result.error.message}` } : {}),
    };
  } finally {
    field.dispose();
  }
}

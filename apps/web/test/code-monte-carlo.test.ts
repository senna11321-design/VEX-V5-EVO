// @vitest-environment node
import { driveSpecFromAssembly, judgeTrials, sampleRobot, variations, type PortMap, type TrialResult } from "@evo/core";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { drivetrainGeometry } from "../src/code/app.js";
import { runTrial } from "../src/code/monte-carlo-run.js";
import { PythonRuntime } from "../src/code/runtime.js";

/** Step 5: Monte Carlo tester on real Python (Pyodide). */
const spec = driveSpecFromAssembly(sampleRobot());
const ports: PortMap = {
  1: { kind: "motor", instance: "motor-front-left", reversed: true },
  2: { kind: "motor", instance: "motor-back-left", reversed: true },
  3: { kind: "motor", instance: "motor-front-right" },
  4: { kind: "motor", instance: "motor-back-right" },
};
const g = drivetrainGeometry(spec)!;
const setup = (body: string) => `from vex import *
right_drive = MotorGroup(Motor(Ports.PORT1), Motor(Ports.PORT2))
left_drive = MotorGroup(Motor(Ports.PORT3), Motor(Ports.PORT4))
drivetrain = DriveTrain(left_drive, right_drive, ${g.wheelTravel_mm}, ${g.trackWidth_mm}, ${g.wheelBase_mm}, MM)
def autonomous():
${body}
def driver_control():
    pass
competition = Competition(driver_control, autonomous)
`;
const nominal = { x_m: 0.35, y_m: 0.9, heading_rad: 0 };

let runtime: PythonRuntime;
beforeAll(async () => {
  runtime = await PythonRuntime.create(() => loadPyodide());
}, 60_000);

async function trials(code: string, runs: number, seed = 1, layout: "headToHead" | "empty" = "empty"): Promise<TrialResult[]> {
  const out: TrialResult[] = [];
  for (const v of variations(runs, seed, [1, 2, 3, 4], nominal)) out.push(await runTrial(runtime, code, spec, ports, {}, v, () => false, layout));
  return out;
}

describe("Monte Carlo tester", () => {
  it("on an empty field, a straight drive_for passes every trial; adding a turn in place makes it less consistent", async () => {
    const criterion = { kind: "nearNominal", tolerance_mm: 50, tolerance_deg: 5 } as const;
    const straight = judgeTrials(await trials(setup("    drivetrain.drive_for(FORWARD, 600, MM)"), 6), criterion);
    // Unvaried run: 600 mm forward from x 0.35 (±15 mm, as in the C2 drive test).
    expect(Math.abs(straight.trials[0]!.end.x_m - 0.95)).toBeLessThanOrEqual(0.015);
    // Start jitter ±10 mm and ±1° move a 600 mm drive's end by at most ≈ 10 + 600 × sin 1° ≈ 20 mm.
    expect(straight.successes).toBe(6);
    expect(Math.max(...straight.trials.map((t) => t.distance_mm))).toBeGreaterThan(1);
    expect(straight.low).toBeGreaterThan(0.5);
    // A skid-steer turn with ±3 % motor strength differences lets the centre wander; the tester shows it.
    const turning = judgeTrials(await trials(setup("    drivetrain.drive_for(FORWARD, 600, MM)\n    drivetrain.turn_for(RIGHT, 90, DEGREES)"), 6), criterion);
    expect(turning.successes).toBeLessThan(straight.successes);
    expect(turning.trials.every((t) => t.headingError_deg <= 5)).toBe(true);
  }, 240_000);

  it("is repeatable on the match field: the same seed gives the same trials", async () => {
    const code = setup("    left_drive.spin(FORWARD, 60, PERCENT)\n    right_drive.spin(FORWARD, 40, PERCENT)\n    wait(1.2, SECONDS)\n    left_drive.stop()\n    right_drive.stop()");
    const a = await trials(code, 3, 42, "headToHead");
    const b = await trials(code, 3, 42, "headToHead");
    expect(b).toEqual(a);
  }, 240_000);

  it("a program error fails its trial and is reported", async () => {
    const results = await trials(setup("    drivetrain.drive_for(FORWARD, 100, MM)\n    undefined_name()"), 2);
    expect(results.every((r) => /NameError/.test(r.error ?? ""))).toBe(true);
    expect(judgeTrials(results, { kind: "nearNominal", tolerance_mm: 50, tolerance_deg: 5 }).successes).toBe(0);
  }, 240_000);
});

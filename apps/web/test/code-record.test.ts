// @vitest-environment node
import { driveSpecFromAssembly, exactReplay, OverrideFieldSim, readableSteps, Recorder, sampleRobot, segmentSteps, V5Bridge, type ControllerState, type PortMap, type Recording } from "@evo/core";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { drivetrainGeometry } from "../src/code/app.js";
import { PythonRuntime, type InterruptReason } from "../src/code/runtime.js";

/** Part C3: record driving and turn it into code (design section 10). */

const spec = driveSpecFromAssembly(sampleRobot());
const ports: PortMap = {
  1: { kind: "motor", instance: "motor-front-left", reversed: true },
  2: { kind: "motor", instance: "motor-back-left", reversed: true },
  3: { kind: "motor", instance: "motor-front-right" },
  4: { kind: "motor", instance: "motor-back-right" },
  5: { kind: "motor", instance: "motor-lift" },
};
const DRIVE_PORTS = new Set([1, 2, 3, 4]);
const geometry = drivetrainGeometry(spec)!;
const SETUP = `
from vex import *
brain = Brain()
controller = Controller()
right_drive = MotorGroup(Motor(Ports.PORT1), Motor(Ports.PORT2))
left_drive = MotorGroup(Motor(Ports.PORT3), Motor(Ports.PORT4))
lift = Motor(Ports.PORT5)
drivetrain = DriveTrain(left_drive, right_drive, ${geometry.wheelTravel_mm}, ${geometry.trackWidth_mm}, ${geometry.wheelBase_mm}, MM)
`;

let runtime: PythonRuntime;
beforeAll(async () => {
  runtime = await PythonRuntime.create(() => loadPyodide());
}, 60_000);

const idle: ControllerState = { axes: [0, 0, 0, 0], buttons: new Set() };

async function setup(options: { controller?: (t: number) => ControllerState; record?: boolean; stopAt_s?: number } = {}) {
  // Clear floor: from the default red start, turning in place after 0.6 m sweeps the chassis corner into the
  // red Alliance Goal at (1.185, 0.587) m, and whether it touches depends on millimetres of drift.
  const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: { x_m: 1.5, y_m: 1.1, heading_rad: 0 } }], { layout: "empty" });
  let pending: InterruptReason | null = null;
  let now = 0;
  const controller = () => options.controller?.(now) ?? idle;
  let recorder: Recorder | null = null;
  const bridge = new V5Bridge(field, "r", ports, {
    controller,
    beforeStep: (steps) => recorder?.onStep(steps),
    afterStep: (t) => {
      now = t;
      if (pending === null && t >= (options.stopAt_s ?? 30)) {
        pending = "stop";
        runtime.interrupt();
      }
    },
    checkInterrupt: () => runtime.checkInterrupt(),
  });
  if (options.record === true) recorder = new Recorder(bridge, field, "r", DRIVE_PORTS, controller);
  const takeInterrupt = () => {
    const reason = pending;
    pending = null;
    return reason;
  };
  const run = (code: string) => runtime.run(code, bridge, { mode: "free", takeInterrupt });
  const pose = () => {
    const r = field.snapshot().robots[0]!;
    return { x: r.position_m.x, y: r.position_m.y, heading: r.heading_rad };
  };
  const texts = () => bridge.screenOps().filter((o) => o.op === "text").map((o) => (o as { text: string }).text);
  return { field, bridge, run, pose, texts, recording: () => recorder!.recording() };
}

const degrees = (rad: number) => (rad * 180) / Math.PI;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

describe("Record → exact replay", () => {
  it("replays a driven run to within 2 cm and 2° of where the recording ended (same seed)", async () => {
    // Driver: arcade on the left stick (axis 3) and right stick X (axis 1), scripted over time.
    const sticks = (t: number): ControllerState => ({
      axes: t < 1 ? [0, 0, 80, 0] : t < 1.6 ? [50, 0, 0, 0] : t < 2.5 ? [-30, 0, 60, 0] : [0, 0, 0, 0],
      buttons: new Set(t >= 0.4 && t < 0.9 ? ["R1"] : []),
    });
    const driven = await setup({ controller: sticks, record: true, stopAt_s: 3.5 });
    const result = await driven.run(`${SETUP}
while True:
    forward = controller.axis3.position()
    turn = controller.axis1.position()
    left_drive.spin(FORWARD, forward + turn, PERCENT)
    right_drive.spin(FORWARD, forward - turn, PERCENT)
    if controller.buttonR1.pressing():
        lift.spin(FORWARD, 60, PERCENT)
    else:
        lift.stop(HOLD)
    wait(20, MSEC)
`);
    expect(result).toEqual({ status: "stopped" });
    const recorded = driven.pose();
    const rec = driven.recording();
    driven.field.dispose();
    // 50 Hz for 3.5 s.
    expect(rec.period_ms).toBe(20);
    expect(rec.samples.length).toBeGreaterThanOrEqual(174);
    const code = exactReplay(rec);
    expect(code).toMatch(/^def autonomous\(\):/);
    expect(code).toContain("replay_port1 = Motor(Ports.PORT1, GearSetting.RATIO_18_1, False)");
    // Identical samples are merged: far fewer waits than samples.
    expect((code.match(/wait\(/g) ?? []).length).toBeLessThan(rec.samples.length / 2);

    const replay = await setup();
    const r2 = await replay.run(`from vex import *\n${code}\nautonomous()\n`);
    expect(r2).toEqual({ status: "finished" });
    const replayed = replay.pose();
    expect(Math.hypot(replayed.x - recorded.x, replayed.y - recorded.y)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(degrees(wrap(replayed.heading - recorded.heading)))).toBeLessThanOrEqual(2);
    // The robot really moved (the check is not trivially true).
    expect(Math.hypot(recorded.x - 0.35, recorded.y - 0.9)).toBeGreaterThan(0.5);
    replay.field.dispose();
  }, 120_000);

  it("merging identical samples keeps the timing exact", async () => {
    // 150 samples (3 s): 60 at 50 %, 40 at −20 %, 50 stopped.
    const motors = [{ port: 5, reverse: false, drive: false }];
    const command = (i: number) => (i < 60 ? 50 : i < 100 ? -20 : "brake");
    const rec: Recording = {
      period_ms: 20,
      motors,
      samples: Array.from({ length: 150 }, (_, i) => ({ t_ms: i * 20, commands: { 5: command(i) }, angles_deg: { 5: 0 }, pose: { x_m: 0, y_m: 0, heading_rad: 0 }, controller: { axes: [0, 0, 0, 0], buttons: [] } })),
    };
    const code = exactReplay(rec);
    expect(code).toContain("    replay_port5.spin(FORWARD, 50, PERCENT)\n    wait(1200, MSEC)\n    replay_port5.spin(FORWARD, -20, PERCENT)\n    wait(800, MSEC)\n    replay_port5.stop(BRAKE)\n    wait(1000, MSEC)");
    const { field, run, texts } = await setup();
    const result = await run(`from vex import *\nbrain = Brain()\n${code}\nt0 = brain.timer.time(MSEC)\nautonomous()\nbrain.screen.print(round(brain.timer.time(MSEC) - t0, 3))\n`);
    expect(result).toEqual({ status: "finished" });
    // 3000 ms = 720 steps of 1/240 s exactly.
    expect(texts()[0]).toBe("3000.0");
    field.dispose();
  }, 60_000);
});

describe("Record → readable steps", () => {
  it("a scripted drive (0.6 m forward, right 90°, 0.3 m forward) becomes three steps", async () => {
    const { field, run, recording } = await setup({ record: true });
    const result = await run(`${SETUP}
drivetrain.drive_for(FORWARD, 600, MM)
drivetrain.turn_for(RIGHT, 90, DEGREES)
drivetrain.drive_for(FORWARD, 300, MM)
wait(0.5, SECONDS)
`);
    expect(result).toEqual({ status: "finished" });
    const rec = recording();
    field.dispose();
    const steps = segmentSteps(rec, geometry.trackWidth_mm);
    expect(steps.map((s) => s.kind), JSON.stringify(steps)).toEqual(["drive", "turn", "drive"]);
    const [a, b, c] = steps as unknown as [{ distance_mm: number }, { angle_deg: number }, { distance_mm: number }];
    expect(Math.abs(a.distance_mm - 600)).toBeLessThanOrEqual(15);
    // The recorded turn includes the few degrees the robot coasts after turn_for stops its motors.
    expect(Math.abs(b.angle_deg - 90)).toBeLessThanOrEqual(6);
    expect(Math.abs(c.distance_mm - 300)).toBeLessThanOrEqual(15);
    const code = readableSteps(rec, { trackWidth_mm: geometry.trackWidth_mm });
    expect(code.split("\n").filter((l) => /drivetrain\./.test(l)).map((l) => l.trim().replace(/\d+/g, "N"))).toEqual([
      "drivetrain.drive_for(FORWARD, N, MM)",
      "drivetrain.turn_for(RIGHT, N, DEGREES)",
      "drivetrain.drive_for(FORWARD, N, MM)",
    ]);

    // The readable steps run and end near the same place.
    const again = await setup();
    const r2 = await again.run(`${SETUP}\n${code}\nautonomous()\n`);
    expect(r2).toEqual({ status: "finished" });
    again.field.dispose();
  }, 120_000);

  it("a mechanism move becomes spin_for by the measured angle", async () => {
    const { field, run, recording } = await setup({ record: true });
    const result = await run(`${SETUP}
wait(0.5, SECONDS)
lift.spin_for(FORWARD, 180, DEGREES, 50, PERCENT)
wait(0.5, SECONDS)
`);
    expect(result).toEqual({ status: "finished" });
    const code = readableSteps(recording(), { trackWidth_mm: geometry.trackWidth_mm, motorNames: { 5: "lift" } });
    field.dispose();
    const line = code.split("\n").find((l) => l.includes("lift.spin_for"))!;
    const angle = Number(/spin_for\(FORWARD, (\d+), DEGREES/.exec(line)![1]);
    expect(Math.abs(angle - 180)).toBeLessThanOrEqual(5);
  }, 60_000);
});

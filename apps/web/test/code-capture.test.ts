// @vitest-environment node
import { driveSpecFromAssembly, FieldRunCapture, OverrideFieldSim, sampleRobot, V5Bridge, type PortMap, type RunRecord } from "@evo/core";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { PythonRuntime } from "../src/code/runtime.js";

// Same wiring as code-runtime.test.ts (the sample robot's mirrored left motors are reversed).
const ports: PortMap = {
  1: { kind: "motor", instance: "motor-front-left", reversed: true },
  2: { kind: "motor", instance: "motor-back-left", reversed: true },
  3: { kind: "motor", instance: "motor-front-right" },
  4: { kind: "motor", instance: "motor-back-right" },
};

const program = `
from vex import *
left = MotorGroup(Motor(Ports.PORT1), Motor(Ports.PORT2))
right = MotorGroup(Motor(Ports.PORT3), Motor(Ports.PORT4))
left.spin(FORWARD, 60, PERCENT)
right.spin(FORWARD, 60, PERCENT)
wait(800, MSEC)
left.stop()
right.stop()
wait(200, MSEC)
`;

let runtime: PythonRuntime;
beforeAll(async () => {
  runtime = await PythonRuntime.create(() => loadPyodide());
}, 60_000);

/** Runs the program on a fresh field with capture hooked into every step, as the code worker does. */
async function recordProgram(id: string): Promise<{ record: RunRecord; x_m: number; moved_m: number }> {
  const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec: driveSpecFromAssembly(sampleRobot()) }], { layout: "empty" });
  const start_m = field.snapshot().robots[0]!.position_m.x;
  const capture = new FieldRunCapture(field, { id, label: "Program", kind: "program", robot: { assemblyId: "sample", assemblyName: "Sample", hash: "h" }, seed: 0, robotId: "r", alliance: "red" }, "free");
  const bridge = new V5Bridge(field, "r", ports, {
    controller: () => ({ axes: [0, 0, 0, 0], buttons: new Set() }),
    afterStep: () => capture.afterStep({ axis3: 0 }),
    checkInterrupt: () => runtime.checkInterrupt(),
  });
  const result = await runtime.run(program, bridge, { mode: "free", takeInterrupt: () => null });
  expect(result).toEqual({ status: "finished" });
  const record = capture.finish({ completed: true, createdAt: "2026-12-01T10:00:00.000Z" });
  const x_m = field.snapshot().robots[0]!.position_m.x;
  field.dispose();
  return { record, x_m, moved_m: x_m - start_m };
}

describe("run capture from a V5 Python program", () => {
  it("two recorded runs of the same program give identical records", async () => {
    const first = await recordProgram("prog");
    const second = await recordProgram("prog");
    expect(second.record).toEqual(first.record);
    expect(second.x_m).toBe(first.x_m);
    // wait(800) + wait(200) = 1000 ms = 240 steps of 1/240 s; the robot really drove.
    expect(first.record.duration_ms).toBeCloseTo(1000, 6);
    expect(first.moved_m).toBeGreaterThan(0.2);
    expect(first.record.completed).toBe(true);
    expect(first.record.kind).toBe("program");
  }, 60_000);
});

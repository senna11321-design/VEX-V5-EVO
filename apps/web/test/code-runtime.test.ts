// @vitest-environment node
import { driveSpecFromAssembly, OverrideFieldSim, sampleRobot, V5Bridge, type ControllerState, type PortMap } from "@evo/core";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { PythonRuntime, type InterruptReason } from "../src/code/runtime.js";

// Sample robot wiring for the tests (the Ports table in the editor).
const ports: PortMap = {
  // The sample's "left" motors face −y (mirrored), so they are wired reversed, as on a real robot.
  1: { kind: "motor", instance: "motor-front-left", reversed: true },
  2: { kind: "motor", instance: "motor-back-left", reversed: true },
  3: { kind: "motor", instance: "motor-front-right" },
  4: { kind: "motor", instance: "motor-back-right" },
  5: { kind: "motor", instance: "motor-lift" },
};

let runtime: PythonRuntime;
beforeAll(async () => {
  runtime = await PythonRuntime.create(() => loadPyodide());
}, 60_000);

async function setup(options: { controller?: ControllerState; at?: { time_s: number; reason: InterruptReason }; phase?: (t: number) => "free" | "autonomous" | "driver" } = {}) {
  const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec: driveSpecFromAssembly(sampleRobot()) }], { layout: "empty" });
  let pending: InterruptReason | null = null;
  let now = 0;
  let lastPhase = options.phase?.(0) ?? "free";
  const bridge = new V5Bridge(field, "r", ports, {
    controller: () => options.controller ?? { axes: [0, 0, 0, 0], buttons: new Set() },
    afterStep: (t) => {
      now = t;
      if (options.at !== undefined && pending === null && t >= options.at.time_s) {
        pending = options.at.reason;
        runtime.interrupt();
      }
      const phase = options.phase?.(t) ?? "free";
      if (phase !== lastPhase && lastPhase === "autonomous") {
        pending = "period-end";
        runtime.interrupt();
      }
      lastPhase = phase;
    },
    checkInterrupt: () => runtime.checkInterrupt(),
    phase: () => options.phase?.(now) ?? "free",
  });
  const takeInterrupt = () => {
    const reason = pending;
    pending = null;
    return reason;
  };
  return { field, bridge, takeInterrupt };
}

describe("V5 Python on the simulator (Pyodide)", () => {
  it("spin_for turns a motor 360 degrees and wait() advances simulated time exactly", async () => {
    const { field, bridge, takeInterrupt } = await setup();
    const result = await runtime.run(`
from vex import *
lift = Motor(Ports.PORT5)
lift.spin_for(FORWARD, 360, DEGREES)
brain = Brain()
brain.screen.print(round(lift.position(DEGREES)))
start = brain.timer.time(MSEC)
wait(1, SECONDS)
brain.screen.next_row()
brain.screen.print(round(brain.timer.time(MSEC) - start))
`, bridge, { mode: "free", takeInterrupt });
    expect(result).toEqual({ status: "finished" });
    const texts = bridge.screenOps().filter((o) => o.op === "text").map((o) => (o as { text: string }).text);
    expect(Math.abs(Number(texts[0]) - 360)).toBeLessThanOrEqual(5);
    // wait(1, SECONDS) = 240 steps of 1/240 s.
    expect(texts[1]).toBe("1000");
    field.dispose();
  }, 60_000);

  it("drives forward with two motor groups", async () => {
    const { field, bridge, takeInterrupt } = await setup();
    const x0 = field.snapshot().robots[0]!.position_m.x;
    const result = await runtime.run(`
from vex import *
left = MotorGroup(Motor(Ports.PORT1), Motor(Ports.PORT2))
right = MotorGroup(Motor(Ports.PORT3), Motor(Ports.PORT4))
left.spin(FORWARD, 50, PERCENT)
right.spin(FORWARD, 50, PERCENT)
wait(1, SECONDS)
left.stop()
right.stop()
`, bridge, { mode: "free", takeInterrupt });
    expect(result).toEqual({ status: "finished" });
    // 50 % of the 1.064 m/s free speed for about 1 s, less the start-up.
    const moved = field.snapshot().robots[0]!.position_m.x - x0;
    expect(moved).toBeGreaterThan(0.35);
    expect(moved).toBeLessThan(0.6);
    field.dispose();
  }, 60_000);

  it("reads the controller and stops an endless loop when Stop is pressed", async () => {
    const { field, bridge, takeInterrupt } = await setup({ controller: { axes: [0, 0, 75, 0], buttons: new Set(["A"]) }, at: { time_s: 0.5, reason: "stop" } });
    const result = await runtime.run(`
from vex import *
controller = Controller()
brain = Brain()
brain.screen.print(controller.axis3.position(), controller.buttonA.pressing())
while True:
    wait(10, MSEC)
`, bridge, { mode: "free", takeInterrupt });
    expect(result).toEqual({ status: "stopped" });
    expect(bridge.screenOps()[0]).toMatchObject({ op: "text", text: "75 True" });
    expect(bridge.timeMs()).toBeGreaterThanOrEqual(500);
    field.dispose();
  }, 60_000);

  it("runs autonomous until the period ends, then driver_control (Competition)", async () => {
    const { field, bridge, takeInterrupt } = await setup({ phase: (t) => (t < 2 ? "autonomous" : "driver"), at: { time_s: 3, reason: "stop" } });
    const result = await runtime.run(`
from vex import *
brain = Brain()
def autonomous():
    brain.screen.print("auto", competition.is_autonomous())
    while True:
        wait(20, MSEC)
def driver_control():
    brain.screen.next_row()
    brain.screen.print("driver", competition.is_driver_control())
    while True:
        wait(20, MSEC)
competition = Competition(driver_control, autonomous)
`, bridge, { mode: "match", takeInterrupt });
    expect(result).toEqual({ status: "stopped" });
    const texts = bridge.screenOps().filter((o) => o.op === "text").map((o) => (o as { text: string }).text);
    expect(texts).toEqual(["auto True", "driver True"]);
    field.dispose();
  }, 60_000);

  it("explains unsupported devices, empty ports and Python errors with the line number", async () => {
    const { field, bridge, takeInterrupt } = await setup();
    const unsupported = await runtime.run("from vex import *\nimu = Inertial(Ports.PORT9)\n", bridge, { mode: "free", takeInterrupt });
    expect(unsupported).toMatchObject({ status: "error", error: { line: 2 } });
    expect(unsupported.status === "error" && unsupported.error.message).toMatch(/Inertial is not simulated yet/);
    const empty = await runtime.run("from vex import *\nm = Motor(Ports.PORT9)\n", bridge, { mode: "free", takeInterrupt });
    expect(empty.status === "error" && empty.error.message).toMatch(/Nothing is plugged into port 9/);
    const typo = await runtime.run("from vex import *\n\nwiat(10)\n", bridge, { mode: "free", takeInterrupt });
    expect(typo).toMatchObject({ status: "error", error: { line: 3 } });
    expect(typo.status === "error" && typo.error.message).toMatch(/NameError/);
    field.dispose();
  }, 60_000);
});

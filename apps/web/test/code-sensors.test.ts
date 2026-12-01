// @vitest-environment node
import { driveSpecFromAssembly, OverrideFieldSim, sampleRobot, V5Bridge, type ControllerState, type PortMap, type ThreeWireMap, type TouchState } from "@evo/core";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { PythonRuntime, type InterruptReason } from "../src/code/runtime.js";

/**
 * Part C2: DriveTrain/SmartDrive, the Inertial Sensor, 3-wire sensors and
 * callbacks, run as real Python programs against the simulated field.
 */

const spec = driveSpecFromAssembly(sampleRobot());
const ports: PortMap = {
  1: { kind: "motor", instance: "motor-front-left", reversed: true },
  2: { kind: "motor", instance: "motor-back-left", reversed: true },
  3: { kind: "motor", instance: "motor-front-right" },
  4: { kind: "motor", instance: "motor-back-right" },
  5: { kind: "motor", instance: "motor-lift" },
  9: { kind: "inertial" },
};
const threeWire: ThreeWireMap = { a: { kind: "bumper" }, b: { kind: "sonar" }, c: { kind: "potentiometer", motor: "motor-lift" } };

// Drivetrain geometry of the sample robot, as a team would measure it:
// wheel travel = π × wheel diameter; track width = distance between the left and right wheel contacts.
const wheel = spec.wheels.find((w) => w.powered)!;
const WHEEL_TRAVEL_MM = Math.PI * 2 * wheel.radius_m * 1000;
const ys = spec.wheels.map((w) => w.contact_m.y);
const TRACK_MM = (Math.max(...ys) - Math.min(...ys)) * 1000;
// The sample's ports 1–2 motors sit on the robot's right (−y) side in its own frame: see code-runtime.test.ts.
const SETUP = `
from vex import *
brain = Brain()
right_drive = MotorGroup(Motor(Ports.PORT1), Motor(Ports.PORT2))
left_drive = MotorGroup(Motor(Ports.PORT3), Motor(Ports.PORT4))
`;

let runtime: PythonRuntime;
beforeAll(async () => {
  runtime = await PythonRuntime.create(() => loadPyodide());
}, 60_000);

interface SetupOptions {
  readonly start?: { x_m: number; y_m: number; heading_rad: number };
  readonly controller?: (t: number) => ControllerState;
  readonly touch?: (t: number) => TouchState;
  readonly stopAt_s?: number;
}

async function setup(options: SetupOptions = {}) {
  const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, ...(options.start === undefined ? {} : { start: options.start }) }], { layout: "empty" });
  let pending: InterruptReason | null = null;
  let now = 0;
  const bridge = new V5Bridge(field, "r", ports, {
    controller: () => options.controller?.(now) ?? { axes: [0, 0, 0, 0], buttons: new Set() },
    touch: () => options.touch?.(now) ?? { pressing: false, x: 0, y: 0 },
    afterStep: (t) => {
      now = t;
      // Safety net: a program that never ends is stopped after 20 s of simulated time.
      if (pending === null && t >= (options.stopAt_s ?? 20)) {
        pending = "stop";
        runtime.interrupt();
      }
    },
    checkInterrupt: () => runtime.checkInterrupt(),
  }, { threeWire });
  const takeInterrupt = () => {
    const reason = pending;
    pending = null;
    return reason;
  };
  const run = (code: string) => runtime.run(code, bridge, { mode: "free", takeInterrupt });
  const texts = () => bridge.screenOps().filter((o) => o.op === "text").map((o) => (o as { text: string }).text);
  return { field, bridge, run, texts };
}

const degrees = (rad: number) => (rad * 180) / Math.PI;
const wrap180 = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

describe("DriveTrain and SmartDrive", () => {
  it("drive_for(FORWARD, 500, MM) drives 500 mm ± 10 mm", async () => {
    const { field, run } = await setup();
    const p0 = field.snapshot().robots[0]!.position_m;
    const result = await run(`${SETUP}
drivetrain = DriveTrain(left_drive, right_drive, ${WHEEL_TRAVEL_MM}, ${TRACK_MM}, 200, MM)
drivetrain.drive_for(FORWARD, 500, MM)
wait(0.5, SECONDS)
`);
    expect(result).toEqual({ status: "finished" });
    const p1 = field.snapshot().robots[0]!.position_m;
    expect(Math.abs(Math.hypot(p1.x - p0.x, p1.y - p0.y) * 1000 - 500)).toBeLessThanOrEqual(10);
    field.dispose();
  }, 60_000);

  it("turn_for(RIGHT, 90, DEGREES) turns 90° ± 2° clockwise", async () => {
    const { field, run } = await setup();
    const h0 = field.robotHeading("r");
    const result = await run(`${SETUP}
drivetrain = DriveTrain(left_drive, right_drive, ${WHEEL_TRAVEL_MM}, ${TRACK_MM}, 200, MM)
drivetrain.turn_for(RIGHT, 90, DEGREES)
wait(0.5, SECONDS)
`);
    expect(result).toEqual({ status: "finished" });
    // The field measures heading counter-clockwise; a right turn is −90°.
    expect(Math.abs(wrap180(degrees(field.robotHeading("r") - h0)) + 90)).toBeLessThanOrEqual(2);
    field.dispose();
  }, 60_000);

  it("SmartDrive turn_to_heading uses the Inertial Sensor; heading reads clockwise", async () => {
    const { field, run, texts } = await setup();
    const h0 = field.robotHeading("r");
    const result = await run(`${SETUP}
imu = Inertial(Ports.PORT9)
drivetrain = SmartDrive(left_drive, right_drive, imu, ${WHEEL_TRAVEL_MM}, ${TRACK_MM}, 200, MM)
drivetrain.turn_to_heading(90, DEGREES)
wait(0.3, SECONDS)
brain.screen.print(round(imu.heading(), 1))
brain.screen.next_row()
drivetrain.turn_for(LEFT, 45, DEGREES)
wait(0.3, SECONDS)
brain.screen.print(round(drivetrain.heading(), 1), round(imu.rotation(), 1))
`);
    expect(result).toEqual({ status: "finished" });
    const [first, second] = texts();
    expect(Math.abs(Number(first) - 90)).toBeLessThanOrEqual(2);
    const [heading, rotation] = second!.split(" ").map(Number);
    expect(Math.abs(heading! - 45)).toBeLessThanOrEqual(2);
    expect(Math.abs(rotation! - 45)).toBeLessThanOrEqual(2);
    // The robot really turned: net 45° clockwise on the field (−45° counter-clockwise).
    expect(Math.abs(wrap180(degrees(field.robotHeading("r") - h0)) + 45)).toBeLessThanOrEqual(2);
    field.dispose();
  }, 60_000);

  it("Inertial heading follows an encoder-only turn (seeded noise stays small)", async () => {
    const { field, run, texts } = await setup();
    const h0 = field.robotHeading("r");
    const result = await run(`${SETUP}
imu = Inertial(Ports.PORT9)
drivetrain = DriveTrain(left_drive, right_drive, ${WHEEL_TRAVEL_MM}, ${TRACK_MM}, 200, MM)
drivetrain.turn_for(LEFT, 90, DEGREES)
wait(0.3, SECONDS)
brain.screen.print(round(imu.heading(), 1), round(imu.rotation(), 1))
`);
    expect(result).toEqual({ status: "finished" });
    const [heading, rotation] = texts()[0]!.split(" ").map(Number);
    // VEX rotation is clockwise; the field heading is counter-clockwise.
    const turned = -wrap180(degrees(field.robotHeading("r") - h0));
    // Left 90° → rotation about −90, heading about 270; and it agrees with the field within 0.5°.
    expect(Math.abs(rotation! + 90)).toBeLessThanOrEqual(2);
    expect(Math.abs(heading! - 270)).toBeLessThanOrEqual(2);
    expect(Math.abs(rotation! - turned)).toBeLessThanOrEqual(0.5);
    field.dispose();
  }, 60_000);
});

describe("3-wire sensors", () => {
  it("Sonar reads the distance to the wall ahead (hand-computed) and None when out of range", async () => {
    // Robot at y = 0.9 m facing −y (heading −90°): the wall's inner face is at y = 0, the sonar on the
    // front face at y = 0.9 − halfExtents.x. Nothing else is on that line (Loaders sit at x ≤ 0.145 m).
    const start = { x_m: 0.35, y_m: 0.9, heading_rad: -Math.PI / 2 };
    const expected_mm = (0.9 - spec.halfExtents_m.x) * 1000;
    const { field, run, texts } = await setup({ start });
    const result = await run(`${SETUP}
sonar = Sonar(brain.three_wire_port.b)
wait(0.2, SECONDS)
brain.screen.print(sonar.distance(MM), sonar.found_object())
`);
    expect(result).toEqual({ status: "finished" });
    const [distance, found] = texts()[0]!.split(" ");
    // Noise amplitude 2 mm (placeholder data) plus a little settling of the chassis.
    expect(Math.abs(Number(distance) - expected_mm)).toBeLessThanOrEqual(4);
    expect(found).toBe("True");
    field.dispose();

    // Facing the far wall from the near corner: 3.5 m is beyond the 3.0 m range → None.
    const far = await setup({ start: { x_m: 0.35, y_m: 1.78, heading_rad: 0 } });
    const r2 = await far.run(`${SETUP}
sonar = Sonar(brain.three_wire_port.b)
brain.screen.print(sonar.distance(MM), sonar.found_object())
`);
    expect(r2).toEqual({ status: "finished" });
    // The Midfield Goal is on this line (x 1.78 m), so the sonar sees it instead: in range.
    const seen = Number(far.texts()[0]!.split(" ")[0]);
    expect(Math.abs(seen - (1.78308 - 0.071374 - 0.35 - spec.halfExtents_m.x) * 1000)).toBeLessThanOrEqual(4);
    far.field.dispose();
    const empty = await setup({ start: { x_m: 0.35, y_m: 1.5, heading_rad: 0 } });
    const r3 = await empty.run(`${SETUP}
sonar = Sonar(brain.three_wire_port.b)
brain.screen.print(sonar.distance(MM), sonar.found_object())
`);
    expect(r3).toEqual({ status: "finished" });
    // y = 1.5 m passes between the Goals; the far wall is 3.566 − 0.35 − halfExtents.x ≈ 3.0+ m away.
    const farWall = 3.566414 - 0.35 - spec.halfExtents_m.x;
    expect(farWall).toBeGreaterThan(3.0);
    expect(empty.texts()[0]).toBe("None False");
    empty.field.dispose();
  }, 60_000);

  it("Bumper is pressed once the robot's front reaches the wall", async () => {
    const { field, run, texts } = await setup({ start: { x_m: 0.35, y_m: 0.6, heading_rad: -Math.PI / 2 } });
    const result = await run(`${SETUP}
bumper = Bumper(brain.three_wire_port.a)
brain.screen.print(bumper.pressing())
left_drive.spin(FORWARD, 30, PERCENT)
right_drive.spin(FORWARD, 30, PERCENT)
t = 0
while not bumper.pressing() and t < 3000:
    wait(10, MSEC)
    t += 10
left_drive.stop()
right_drive.stop()
brain.screen.next_row()
brain.screen.print(bumper.pressing(), t < 3000)
`);
    expect(result).toEqual({ status: "finished" });
    expect(texts()).toEqual(["False", "True True"]);
    // Front face at the wall (within the 6 mm contact distance).
    expect(field.snapshot().robots[0]!.position_m.y - spec.halfExtents_m.x).toBeLessThanOrEqual(0.01);
    field.dispose();
  }, 60_000);

  it("Potentiometer reads the assigned motor's angle; a wrong device type is explained", async () => {
    const { field, run, texts } = await setup();
    const result = await run(`${SETUP}
pot = Potentiometer(brain.three_wire_port.c)
lift = Motor(Ports.PORT5)
lift.spin_for(FORWARD, 90, DEGREES)
brain.screen.print(round(pot.angle(DEGREES)), round(pot.angle(PERCENT)))
`);
    expect(result).toEqual({ status: "finished" });
    const [deg, pct] = texts()[0]!.split(" ").map(Number);
    expect(Math.abs(deg! - 90)).toBeLessThanOrEqual(5);
    // 90 of 250 degrees = 36 %.
    expect(Math.abs(pct! - 36)).toBeLessThanOrEqual(2);
    const wrong = await run("from vex import *\nbrain = Brain()\ns = Sonar(brain.three_wire_port.a)\n");
    expect(wrong.status === "error" && wrong.error.message).toMatch(/3-wire port A has a Bumper Switch, not a Range Finder/);
    const empty = await run("from vex import *\nbrain = Brain()\ns = Bumper(brain.three_wire_port.h)\n");
    expect(empty.status === "error" && empty.error.message).toMatch(/Nothing is plugged into 3-wire port H/);
    field.dispose();
  }, 60_000);
});

describe("Callbacks and events", () => {
  it("a button callback fires once per press, even inside a long wait()", async () => {
    // A pressed 0.20–0.40 s and 0.60–0.70 s; the program waits 1 s in one call.
    const pressedAt = (t: number) => (t >= 0.2 && t < 0.4) || (t >= 0.6 && t < 0.7);
    const { field, run, texts } = await setup({ controller: (t) => ({ axes: [0, 0, 0, 0], buttons: new Set(pressedAt(t) ? ["A"] : []) }) });
    const result = await run(`
from vex import *
brain = Brain()
controller = Controller()
count = {"pressed": 0, "released": 0, "at": []}
def on_press(tag):
    count["pressed"] += 1
    count["at"].append(brain.timer.time(MSEC))
def on_release():
    count["released"] += 1
controller.buttonA.pressed(on_press, ("A",))
controller.buttonA.released(on_release)
wait(1, SECONDS)
brain.screen.print(count["pressed"], count["released"], [round(t, -1) for t in count["at"]])
brain.program_stop()
`);
    expect(result).toEqual({ status: "finished" });
    // Fired twice (two presses), each within one dispatch interval (10 ms) of the press.
    expect(texts()[0]).toBe("2 2 [210.0, 610.0]");
    field.dispose();
  }, 60_000);

  it("Brain screen touch: pressing, position and pressed callback; the program keeps running for callbacks", async () => {
    const touch = (t: number): TouchState => (t >= 0.1 && t < 0.2 ? { pressing: true, x: 120, y: 200 } : { pressing: false, x: 0, y: 0 });
    const { field, bridge, run, texts } = await setup({ touch, stopAt_s: 0.5 });
    const result = await run(`
from vex import *
brain = Brain()
def touched():
    brain.screen.print("touch", brain.screen.x_position(), brain.screen.y_position(), brain.screen.pressing())
brain.screen.pressed(touched)
`);
    // The last line registered a callback, so the program idles until Stop instead of ending.
    expect(result).toEqual({ status: "stopped" });
    expect(texts()).toEqual(["touch 120 200 True"]);
    expect(bridge.timeMs()).toBeGreaterThanOrEqual(500);
    field.dispose();
  }, 60_000);

  it("Event runs registered functions; Thread explains why it is unavailable", async () => {
    const { field, run, texts } = await setup();
    const result = await run(`
from vex import *
brain = Brain()
log = []
def a(n):
    log.append("a%d" % n)
def b():
    log.append("b")
ev = Event()
ev(a, (1,))
ev(b)
ev.broadcast_and_wait()
ev.broadcast()
log.append("after broadcast")
wait(20, MSEC)
brain.screen.print(",".join(log))
`);
    expect(result).toEqual({ status: "finished" });
    expect(texts()).toEqual(["a1,b,after broadcast,a1,b"]);
    const thread = await run("from vex import *\ndef f():\n    pass\nt = Thread(f)\n");
    expect(thread).toMatchObject({ status: "error", error: { line: 4 } });
    expect(thread.status === "error" && thread.error.message).toMatch(/Thread is not available in EVO: the simulator runs Python \(Pyodide\) on one thread/);
    field.dispose();
  }, 60_000);
});

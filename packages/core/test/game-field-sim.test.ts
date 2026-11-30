import { describe, expect, it } from "vitest";
import sim from "../data/games/override-sim.json";
import { driveSpecFromAssembly, evaluateField, OverrideFieldSim, overrideGame, sampleRobot, type RobotInput } from "../src/index.js";

const spec = driveSpecFromAssembly(sampleRobot());
const idle: RobotInput = { left: 0, right: 0, grab: false, release: false };
const goal = (id: string) => overrideGame.field.goals.find((g) => g.id === id)!;

describe("playable field (Step 4b)", () => {
  it("reads the sample robot's drive: four powered 4 in wheels, two per side", () => {
    expect(spec.wheels).toHaveLength(4);
    expect(spec.wheels.every((w) => w.powered && w.omni)).toBe(true);
    expect(spec.wheels.filter((w) => w.side === "left")).toHaveLength(2);
    // 4 in wheel: radius 2 in = 0.0508 m.
    expect(spec.wheels[0]!.radius_m).toBeCloseTo(0.0508, 6);
  });

  it("drives straight at the motor's free speed (hand calculation)", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
    for (let i = 0; i < 240 * 1.5; i += 1) field.step({ r: { ...idle, left: 1, right: 1 } });
    const robot = field.snapshot().robots[0]!;
    // Free speed v = ω_free × r = (200 rpm × 2π / 60) × 0.0508 m = 20.944 rad/s × 0.0508 m = 1.064 m/s.
    // With a straight-line torque curve and no resistance the robot approaches it from below.
    const free = sim.motor.freeSpeed_rad_s * 0.0508;
    expect(free).toBeCloseTo(1.064, 3);
    expect(robot.speed_m_s).toBeGreaterThan(0.95 * free);
    expect(robot.speed_m_s).toBeLessThanOrEqual(free * 1.001);
    expect(Math.abs(robot.heading_rad)).toBeLessThan(0.01);
    field.dispose();
  });

  it("turns left (heading increases) when the right side drives forward and the left backward", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
    for (let i = 0; i < 120; i += 1) field.step({ r: { ...idle, left: -0.5, right: 0.5 } });
    expect(field.snapshot().robots[0]!.heading_rad).toBeGreaterThan(0.1);
    field.dispose();
  });

  it("grabs a Pin, carries it over a Goal and scores it (SC2/SC3)", async () => {
    const g = goal("goal.red2.alliance");
    // Start on the Goal's row, far enough back that the hold point is short of the Goal.
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: { x_m: g.x_m - 0.6, y_m: g.y_m, heading_rad: 0 } }], { layout: "empty" });
    const hold = field.holdPointOf("r");
    field.addObject("loadPin", "pin", hold.x, hold.y, { halves: ["yellow", "red"] });
    for (let i = 0; i < 24; i += 1) field.step({ r: idle });
    field.step({ r: { ...idle, grab: true } });
    expect(field.snapshot().robots[0]!.holding).toBe("unit.loadPin");
    let i = 0;
    while (field.holdPointOf("r").x < g.x_m && i < 240 * 3) {
      field.step({ r: { ...idle, left: 0.3, right: 0.3 } });
      i += 1;
    }
    field.step({ r: { ...idle, release: true } });
    const state = field.fieldState();
    expect(state.nestings).toContainEqual({ pin: "loadPin", half: 0, container: { goal: "goal.red2.alliance" } });
    // Lower (yellow) half hidden in the Goal; upper red half visible: 5 points to red.
    expect(evaluateField(state, "final")).toMatchObject({ red: 5, blue: 0 });
    expect(field.snapshot().objects.find((o) => o.id === "loadPin")!.goal).toBe("goal.red2.alliance");
    field.dispose();
  });

  it("starts with all 73 Pins and Cups and scores 0–0", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }]);
    for (let i = 0; i < 24; i += 1) field.step({ r: idle });
    expect(field.snapshot().objects).toHaveLength(73);
    expect(evaluateField(field.fieldState(), "final")).toMatchObject({ red: 0, blue: 0 });
    field.dispose();
  });

  it("detects a robot in the Midfield (SC6)", async () => {
    const c = overrideGame.field.midfield.vertices[0]!.y_m;
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: { x_m: c - 0.5, y_m: c - 0.5, heading_rad: 0 } }], { layout: "empty" });
    expect(field.fieldState().robots[0]!.inMidfield).toBe(false);
    field.dispose();
    const inside = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: { x_m: c - 0.3, y_m: c, heading_rad: 0 } }], { layout: "empty" });
    expect(inside.fieldState().robots[0]!.inMidfield).toBe(true);
    inside.dispose();
  });
});

import { describe, expect, it } from "vitest";
import sim from "../data/games/override-sim.json";
import { addArmPreset, driveSpecFromAssembly, evaluateField, OverrideFieldSim, overrideGame, quickBuild, sampleRobot, type RobotInput } from "../src/index.js";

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

describe("field physics realism", () => {
  const turn = (field: OverrideFieldSim, id: string, steps: number, input: RobotInput) => {
    let prev = field.snapshot().robots[0]!.heading_rad;
    let total = 0;
    const start = field.snapshot().robots[0]!.position_m;
    for (let i = 0; i < steps; i += 1) {
      field.step({ [id]: input });
      const h = field.snapshot().robots[0]!.heading_rad;
      let d = h - prev;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      total += d;
      prev = h;
    }
    const end = field.snapshot().robots[0]!.position_m;
    return { turned: total, moved: Math.hypot(end.x - start.x, end.y - start.y) };
  };
  const clear = { x_m: 1.5, y_m: 1.1, heading_rad: 0 };

  it("the starting layout is at rest: no Pin or Cup is launched by the solver (thin-floor contact bug)", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }]);
    const start = new Map(field.snapshot().objects.map((o) => [o.id, o.position_m]));
    for (let i = 0; i < 480; i += 1) field.step({});
    for (const o of field.snapshot().objects) {
      const p = start.get(o.id)!;
      // Lying cross Pins settle by at most a few millimetres onto their flange polygon; before the fix one flew 0.39 m.
      expect(Math.hypot(o.position_m.x - p.x, o.position_m.y - p.y, o.position_m.z - p.z), o.id).toBeLessThan(0.02);
    }
    expect(field.atRest()).toBe(true);
    field.dispose();
  });

  it("a lying Pin rests tilted on its flange and one end, and rolls in a circle round that end", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }]);
    const id = "pin.cross.46.66.93.75.east";
    const pose = () => field.snapshot().objects.find((o) => o.id === id)!;
    const q = pose().rotation;
    // Pin axis (+Z) in world: its downward slope is atan((flange r − end r) / half length).
    const axisZ = 1 - 2 * (q.x * q.x + q.y * q.y);
    const tilt = Math.asin(-axisZ);
    const expected = Math.atan((overrideGame.elements.pin.flangeDiameter_m - overrideGame.elements.pin.endDiameter_m) / overrideGame.elements.pin.length_m);
    expect(tilt).toBeCloseTo(expected, 2);
    expect(expected * (180 / Math.PI)).toBeCloseTo(15.1, 0);
    // Spin it about its own axis: a cylinder would roll straight; the double cone turns.
    const world = (field as unknown as { world: { bodies: Map<string, { setAngvel(v: object, wake: boolean): void }> } }).world;
    const ax = { x: 2 * (q.x * q.z + q.w * q.y), y: 2 * (q.y * q.z - q.w * q.x), z: axisZ };
    world.bodies.get(`unit.${id}`)!.setAngvel({ x: ax.x * 25, y: ax.y * 25, z: ax.z * 25 }, true);
    const path: { x: number; y: number }[] = [];
    for (let i = 0; i < 720; i += 1) {
      field.step({});
      if (i % 30 === 0) path.push(pose().position_m);
    }
    const heading = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.atan2(b.y - a.y, b.x - a.x);
    const first = heading(path[0]!, path[2]!);
    const later = heading(path[3]!, path[6]!);
    let change = Math.abs(later - first);
    if (change > Math.PI) change = 2 * Math.PI - change;
    // A cylinder keeps its direction (change ≈ 0); the double cone curves by tens of degrees.
    expect(change).toBeGreaterThan(0.5);
    // Rolling resistance stops it: it is at rest well within 3 s.
    expect(field.atRest()).toBe(true);
    field.dispose();
  });

  it("a skid-steer robot on traction wheels turns in place (shared tyre friction), and stops when released", async () => {
    const traction = { ...spec, wheels: spec.wheels.map((w) => ({ ...w, omni: false })) };
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec: traction, start: clear }], { layout: "empty" });
    const spin = turn(field, "r", 480, { ...idle, left: -1, right: 1 });
    // Before: lateral grip on top of full drive grip locked the chassis (0.37 rad in 2 s).
    expect(spin.turned).toBeGreaterThan(5);
    expect(spin.moved).toBeLessThan(0.03);
    const coast = turn(field, "r", 240, idle);
    expect(Math.abs(coast.turned)).toBeLessThan(0.5);
    field.dispose();
  });

  it("omni wheels still turn in place near their free speed without sliding", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: clear }], { layout: "empty" });
    const spin = turn(field, "r", 480, { ...idle, left: -1, right: 1 });
    // Free spin: ω = v_free / (track / 2) = 1.064 m/s / 0.111 m ≈ 9.6 rad/s; 2 s gives up to ~19 rad.
    expect(spin.turned).toBeGreaterThan(12);
    // The centre of mass is not over the wheel centre, so it wobbles a few centimetres.
    expect(spin.moved).toBeLessThan(0.05);
    field.dispose();
  });
});

describe("mechanisms move on the field", () => {
  const robotWith = (presetId: string) => {
    const built = quickBuild({ schemaVersion: 1, kit: "276-7120", base: "rectangular", arm: "none", flipper: "none", drive: { wheels: 4, wheel: "4in-omni", cartridge_rpm: 200 } });
    if (built.status !== "built") throw new Error("chassis");
    return addArmPreset(built.assembly, presetId).assembly;
  };
  const clear = { x_m: 1.5, y_m: 1.1, heading_rad: 0 };

  it("a lift turns at the motor's speed while its motor runs, and stops hard at its limit", async () => {
    const robot = robotWith("height-arm");
    const armSpec = driveSpecFromAssembly(robot);
    const joint = armSpec.joints!.find((entry) => entry.id === "lift.pivot")!;
    expect(joint).toMatchObject({ kind: "revolute", motor: "lift.motor", ratio: 1 });
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec: armSpec, start: clear }], { layout: "empty" });
    // Lift starts standing up (q = 0); lower it for 0.1 s: about free speed × 0.1 s minus the spin-up lag.
    for (let i = 0; i < 24; i += 1) field.step({ r: { ...idle, motors: { "lift.motor": -1 } } });
    const q = field.snapshot().robots[0]!.joints["lift.pivot"]!;
    expect(q).toBeLessThan(-0.5 * sim.motor.freeSpeed_rad_s * 0.1);
    expect(q).toBeGreaterThan(-sim.motor.freeSpeed_rad_s * 0.1);
    // Hold the button: it stops at the lower limit, not past it.
    for (let i = 0; i < 480; i += 1) field.step({ r: { ...idle, motors: { "lift.motor": -1 } } });
    expect(field.jointState("r")["lift.pivot"]).toBeCloseTo(joint.limits[0], 9);
    expect(field.motorReading("r", "lift.motor").speed_rad_s).toBe(0);
    // Let go: it stays where it is (no load is simulated).
    for (let i = 0; i < 120; i += 1) field.step({ r: idle });
    expect(field.jointState("r")["lift.pivot"]).toBeCloseTo(joint.limits[0], 9);
    field.dispose();
  }, 120_000);

  it("a pneumatic arm extends its full stroke in the stroke time and retracts again", async () => {
    const armSpec = driveSpecFromAssembly(robotWith("pneumatic-arm"));
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec: armSpec, start: clear }], { layout: "empty" });
    field.step({ r: { ...idle, pneumatics: { "pneumatic-arm.cylinder": true } } });
    const steps = Math.ceil(sim.pneumatics.extendTime_s / sim.simulation.fixedTimestep_s);
    for (let i = 0; i < steps / 2; i += 1) field.step({ r: idle });
    expect(field.jointState("r")["pneumatic-arm.rod"]).toBeGreaterThan(0.02);
    expect(field.jointState("r")["pneumatic-arm.rod"]).toBeLessThan(0.05);
    for (let i = 0; i < steps; i += 1) field.step({ r: idle });
    expect(field.jointState("r")["pneumatic-arm.rod"]).toBeCloseTo(0.05, 9);
    field.step({ r: { ...idle, pneumatics: { "pneumatic-arm.cylinder": false } } });
    for (let i = 0; i < steps + 1; i += 1) field.step({ r: idle });
    expect(field.jointState("r")["pneumatic-arm.rod"]).toBeCloseTo(0, 9);
    field.dispose();
  }, 120_000);
});

describe("Robot Skills field (RSC4)", () => {
  it("starts with every Goal empty: the Head-to-Head layout without its Goal Pins", async () => {
    const skills = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "skills" });
    const h2h = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }]);
    const goalPins = overrideGame.startingLayout.objects.filter((o) => (o as { in?: string }).in?.startsWith("goal.")).length;
    expect(goalPins).toBeGreaterThan(0);
    expect(skills.snapshot().objects.length).toBe(h2h.snapshot().objects.length - goalPins);
    expect(skills.snapshot().objects.some((o) => o.goal !== null)).toBe(false);
    skills.dispose();
    h2h.dispose();
  });
});

describe("debug overlay data (Step 1)", () => {
  it("reports wheel forces, speed and wheel-mount loads from assessConnectionDamage (hand calculation)", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
    for (let i = 0; i < 24; i += 1) field.step({ r: idle });
    const rest = field.debugInfo("r");
    expect(rest.speed_m_s).toBeLessThan(0.01);
    expect(rest.mounts.every((m) => m.damage.state === "intact")).toBe(true);
    field.step({ r: { ...idle, left: 1, right: 1 } });
    const start = field.debugInfo("r");
    expect(start.wheels).toHaveLength(spec.wheels.length);
    // From rest at full command the motor gives stall torque: τ = τ_stall × (1 − 0/ω_free) = 1.05 N m per wheel.
    // Against the placeholder mount strength (3 N m, realistic preset × 1) that is 1.05 / 3 = 35 % of the limit.
    for (const wheel of start.wheels) expect(wheel.torque_Nm).toBeCloseTo(sim.motor.stallTorque_Nm, 9);
    expect(sim.motor.stallTorque_Nm / sim.wheelMount.strength.torque_Nm).toBeCloseTo(0.35, 9);
    for (const mount of start.mounts) {
      expect(mount.damage.torqueRatio).toBeCloseTo(0.35, 9);
      expect(mount.damage.state).toBe("intact");
      expect(mount.worstRatio).toBeGreaterThanOrEqual(mount.damage.torqueRatio);
    }
    // Mounts are listed most loaded first.
    expect(start.mounts.map((m) => m.worstRatio)).toEqual([...start.mounts.map((m) => m.worstRatio)].sort((a, b) => b - a));
    expect(() => field.debugInfo("nobody")).toThrow(/unknown robot/);
    field.dispose();
  });
});

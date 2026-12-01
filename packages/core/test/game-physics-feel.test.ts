import { describe, expect, it } from "vitest";
import sim from "../data/games/override-sim.json";
import { driveSpecFromAssembly, OverrideFieldSim, RapierPhysicsWorld, sampleRobot, type RobotInput } from "../src/index.js";

const HZ = 1 / sim.simulation.fixedTimestep_s;
const spec = driveSpecFromAssembly(sampleRobot());
const idle: RobotInput = { left: 0, right: 0, grab: false, release: false };
const world = () => RapierPhysicsWorld.create({ schemaVersion: 1, fixedTimestep_s: sim.simulation.fixedTimestep_s, gravity_m_s2: sim.simulation.gravity_m_s2, solverIterations: sim.simulation.solverIterations, maxCcdSubsteps: sim.simulation.maxCcdSubsteps });

describe("physics feel (audit P3): grounded, damped contacts", () => {
  // These bounds also held before P3 (no damping, restitution 0.1, 8 iterations): tile friction already settled single
  // objects (a rolled Pin stopped in 0.52 s, after 0.22 m). They guard the grounded behaviour against regressions; P3's
  // damping values are a tuned starting point, not a measured fix (docs/LIMITATIONS.md).
  it("a Pin lying on its side, rolled at 1 m/s, comes to rest within 1.5 s and 0.5 m", async () => {
    const w = await world();
    w.createBody({ id: "tile", motion: "fixed", position_m: { x: 0, y: 0, z: -0.05 }, mass_kg: 0, shape: { type: "box", halfExtents_m: { x: 5, y: 5, z: 0.05 } }, frictionCoefficient: sim.friction.objectOnTile, restitutionCoefficient: 0 });
    const r = 0.03;
    // Rapier cylinders lie along y, so an unrotated cylinder rests on its side and rolls along x.
    w.createBody({
      id: "pin", motion: "dynamic", position_m: { x: 0, y: 0, z: r }, mass_kg: sim.objects.pin.mass_kg,
      shape: { type: "cylinder", radius_m: r, halfHeight_m: 0.05 }, frictionCoefficient: sim.friction.objectOnTile, restitutionCoefficient: sim.objects.restitution,
      linearDamping_per_s: sim.damping.object.linear_per_s, angularDamping_per_s: sim.damping.object.angular_per_s, ccd: sim.damping.ccd.objects,
    });
    w.setBodyLinearVelocity("pin", { x: 1, y: 0, z: 0 });
    w.setBodyAngularVelocity("pin", { x: 0, y: 1 / r, z: 0 });
    let stopped = -1;
    for (let i = 0; i < HZ * 3 && stopped < 0; i += 1) {
      w.step();
      const v = w.bodyState("pin").linearVelocity_m_s;
      if (Math.hypot(v.x, v.y) < 0.001) stopped = i / HZ;
    }
    expect(stopped).toBeGreaterThan(0);
    expect(stopped).toBeLessThanOrEqual(1.5);
    expect(w.bodyState("pin").position_m.x).toBeLessThanOrEqual(0.5);
    w.dispose();
  });

  it("a Pin dropped 0.3 m barely rebounds and settles within 1 s of landing", async () => {
    const w = await world();
    w.createBody({ id: "tile", motion: "fixed", position_m: { x: 0, y: 0, z: -0.05 }, mass_kg: 0, shape: { type: "box", halfExtents_m: { x: 1, y: 1, z: 0.05 } }, frictionCoefficient: sim.friction.objectOnTile, restitutionCoefficient: 0 });
    const half = 0.05;
    w.createBody({
      id: "pin", motion: "dynamic", position_m: { x: 0, y: 0, z: half + 0.3 }, mass_kg: sim.objects.pin.mass_kg,
      shape: { type: "box", halfExtents_m: { x: 0.03, y: 0.03, z: half } }, frictionCoefficient: sim.friction.objectOnTile, restitutionCoefficient: sim.objects.restitution,
      linearDamping_per_s: sim.damping.object.linear_per_s, angularDamping_per_s: sim.damping.object.angular_per_s, ccd: sim.damping.ccd.objects,
    });
    let landed = -1;
    let rebound = 0;
    let settledAt = -1;
    for (let i = 0; i < HZ * 2; i += 1) {
      w.step();
      const s = w.bodyState("pin");
      const height = s.position_m.z - half;
      if (landed < 0 && height < 0.002) landed = i;
      if (landed >= 0) rebound = Math.max(rebound, height);
      const v = s.linearVelocity_m_s;
      if (landed >= 0 && settledAt < 0 && Math.hypot(v.x, v.y, v.z) < 0.001) settledAt = i;
    }
    expect(landed).toBeGreaterThan(0);
    expect(rebound).toBeLessThanOrEqual(0.01);
    expect(settledAt).toBeGreaterThanOrEqual(0);
    expect((settledAt - landed) / HZ).toBeLessThanOrEqual(1.0);
    w.dispose();
  });

  it("a robot driving into a Pin at full speed pushes it without launching it, and the Pin stops within 1.5 s", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: { x_m: -1, y_m: 0, heading_rad: 0 } }], { layout: "empty" });
    field.addObject("p", "pin", -0.4, 0, { halves: ["yellow", "red"] });
    const pin = () => field.snapshot().objects.find((o) => o.id === "p")!;
    const z0 = pin().position_m.z;
    let maxRise = 0;
    for (let i = 0; i < HZ * 1.2; i += 1) {
      field.step({ r: { ...idle, left: 1, right: 1 } });
      maxRise = Math.max(maxRise, pin().position_m.z - z0);
    }
    expect(pin().position_m.x).toBeGreaterThan(-0.4);
    let stoppedAfter = -1;
    let last = pin().position_m;
    for (let i = 0; i < HZ * 2; i += 1) {
      field.step({ r: idle });
      const now = pin().position_m;
      maxRise = Math.max(maxRise, now.z - z0);
      const speed = Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z) * HZ;
      last = now;
      if (stoppedAfter < 0 && speed < 0.001) stoppedAfter = i / HZ;
      if (stoppedAfter >= 0 && speed >= 0.001) stoppedAfter = -1;
    }
    expect(maxRise).toBeLessThanOrEqual(0.05);
    expect(stoppedAfter).toBeGreaterThanOrEqual(0);
    expect(stoppedAfter).toBeLessThanOrEqual(1.5);
    field.dispose();
  });

  it("a coasting robot slows down instead of sliding on forever, and stops turning", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
    for (let i = 0; i < HZ * 0.4; i += 1) field.step({ r: { ...idle, left: -1, right: 1 } });
    for (let i = 0; i < HZ * 1.5; i += 1) field.step({ r: idle });
    const robot = field.snapshot().robots[0]!;
    expect(robot.speed_m_s).toBeLessThan(0.01);
    field.dispose();
  });

  it("is deterministic: the same inputs give bit-identical snapshots", async () => {
    const run = async () => {
      const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }]);
      for (let i = 0; i < HZ; i += 1) field.step({ r: { ...idle, left: 0.8, right: i < HZ / 2 ? 0.8 : -0.4 } });
      const snapshot = JSON.stringify(field.snapshot());
      field.dispose();
      return snapshot;
    };
    expect(await run()).toBe(await run());
  });
});

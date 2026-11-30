import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import robotSchema from "../../../docs/schemas/robot-assembly.schema.json";
import robotSchemaV2 from "../../../docs/schemas/robot-assembly.v2.schema.json";
import { loadRobotAssembly, migrateRobotV2ToV3, sampleRobot, type Joint, type MechanismInstance, type RobotAssembly } from "../src/index.js";

const sample = sampleRobot();
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The sample robot as a v2 file: what Step 4 builders saved. */
function asV2(robot: RobotAssembly): Record<string, unknown> {
  const copy = clone(robot) as unknown as Record<string, unknown>;
  for (const key of ["kit", "joints", "mechanisms", "team"]) delete copy[key];
  return { ...copy, schemaVersion: 2 };
}

const liftJoint: Joint = {
  id: "joint-lift",
  kind: "revolute",
  moving: ["gear-lift"],
  on: { shaft: "axle-gear-lift" },
  axis: { x: 0, y: 1, z: 0 },
  origin_m: { x: 0, y: 0, z: 0.1 },
  limits: [0, Math.PI / 2],
  drive: { motor: "motor-lift", ratio: 1 },
};

const arm: MechanismInstance = { id: "arm-1", kind: "basic-arm", definition: "evo.mech.basic-arm@1", params: { lengthHoles: 15 }, mount: { shaft: "axle-gear-lift" } };

const withJoints = (joints: readonly Joint[], extra: Partial<RobotAssembly> = {}): RobotAssembly => ({ ...sample, joints, ...extra });

describe("robot assembly v3", () => {
  it("migrates a v2 file to v3: Classroom Super Kit, no joints or mechanisms, everything else unchanged", () => {
    const v2 = asV2(sample);
    const validateV2 = new Ajv2020({ strict: true }).compile(robotSchemaV2);
    expect(validateV2(v2), JSON.stringify(validateV2.errors)).toBe(true);
    const migrated = loadRobotAssembly(v2);
    expect(migrated).toEqual(sample);
    expect(migrated.kit).toBe("276-7120");
    expect(migrateRobotV2ToV3(v2 as never).joints).toEqual([]);
  });

  it("validates joints, mechanisms and team details against the v3 schema and round-trips", () => {
    const robot: RobotAssembly = {
      ...withJoints([liftJoint]),
      kit: "276-7130",
      team: { number: "1234A", name: "Example Team", plateText: "1234A" },
      mechanisms: [arm],
      instances: sample.instances.map((instance) => (instance.id === "gear-lift" ? { ...instance, mechanism: "arm-1" } : instance)),
    };
    const validate = new Ajv2020({ strict: true }).compile(robotSchema);
    expect(validate(robot), JSON.stringify(validate.errors)).toBe(true);
    expect(loadRobotAssembly(clone(robot))).toEqual(robot);
  });

  it("keeps the immutable id when the robot or team is renamed", () => {
    const renamed = loadRobotAssembly(clone({ ...sample, name: "Renamed", team: { name: "New team" } }));
    expect(renamed.id).toBe(sample.id);
    expect(renamed.name).toBe("Renamed");
  });

  it("rejects a joint that moves a missing part, with a message that names it", () => {
    expect(() => loadRobotAssembly(clone(withJoints([{ ...liftJoint, moving: ["ghost"] }])))).toThrow(/joint joint-lift moves missing part ghost/);
  });

  it("rejects reversed limits and limits that exclude the stored position", () => {
    expect(() => loadRobotAssembly(clone(withJoints([{ ...liftJoint, limits: [1, 0] }])))).toThrow(/lower ≤ upper/);
    expect(() => loadRobotAssembly(clone(withJoints([{ ...liftJoint, limits: [0.2, 1] }])))).toThrow(/include 0/);
  });

  it("rejects a non-unit axis, a missing shaft, a missing driver and a zero ratio", () => {
    expect(() => loadRobotAssembly(clone(withJoints([{ ...liftJoint, axis: { x: 0, y: 2, z: 0 } }])))).toThrow(/unit vector/);
    expect(() => loadRobotAssembly(clone(withJoints([{ ...liftJoint, on: { shaft: "nope" } }])))).toThrow(/missing shaft link nope/);
    expect(() => loadRobotAssembly(clone(withJoints([{ ...liftJoint, drive: { motor: "nope", ratio: 1 } }])))).toThrow(/driven by missing part nope/);
    expect(() => loadRobotAssembly(clone(withJoints([{ ...liftJoint, drive: { motor: "motor-lift", ratio: 0 } }])))).toThrow(/non-zero/);
  });

  it("rejects a part moved directly by two joints", () => {
    const second: Joint = { ...liftJoint, id: "joint-two" };
    expect(() => loadRobotAssembly(clone(withJoints([liftJoint, second])))).toThrow(/moved directly by joints joint-lift and joint-two/);
  });

  it("rejects joints that form a loop", () => {
    // a slides on b's part, b slides on a's part.
    const a: Joint = { id: "a", kind: "linear", moving: ["deck"], on: { track: "brain" }, axis: { x: 0, y: 0, z: 1 }, origin_m: { x: 0, y: 0, z: 0 }, limits: [0, 0.1] };
    const b: Joint = { ...a, id: "b", moving: ["brain"], on: { track: "deck" } };
    expect(() => loadRobotAssembly(clone(withJoints([a, b])))).toThrow(/form a loop/);
  });

  it("allows nested joints (an arm on a lift)", () => {
    const lift: Joint = { id: "lift", kind: "linear", moving: ["shaft-gear-lift", "deck"], on: { track: "base" }, axis: { x: 0, y: 0, z: 1 }, origin_m: { x: 0, y: 0, z: 0 }, limits: [0, 0.3] };
    expect(() => loadRobotAssembly(clone(withJoints([lift, liftJoint])))).not.toThrow();
  });

  it("rejects a part that names a missing mechanism, an unknown kind, an unknown kit and a bad mount", () => {
    const orphan = { ...sample, instances: sample.instances.map((instance) => (instance.id === "deck" ? { ...instance, mechanism: "ghost" } : instance)) };
    expect(() => loadRobotAssembly(clone(orphan))).toThrow(/deck belongs to missing mechanism ghost/);
    expect(() => loadRobotAssembly(clone({ ...sample, mechanisms: [{ ...arm, kind: "catapult" }] }))).toThrow(/unknown kind catapult/);
    expect(() => loadRobotAssembly(clone({ ...sample, kit: "999" }))).toThrow(/unknown kit 999/);
    expect(() => loadRobotAssembly(clone({ ...sample, mechanisms: [{ ...arm, mount: { holes: [{ instance: "nope", hole: "h0" }] } }] }))).toThrow(/mounts on missing part nope/);
  });

  it("rejects an id shared between a joint and a part", () => {
    expect(() => loadRobotAssembly(clone(withJoints([{ ...liftJoint, id: "deck" }])))).toThrow(/the id deck is used twice/);
  });
});

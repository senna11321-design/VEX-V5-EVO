import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import robotSchema from "../../../docs/schemas/robot-assembly.schema.json";
import mechanismSchema from "../../../docs/schemas/mechanism.schema.json";
import mechanismData from "../data/mechanisms/mechanisms.json";
import {
  assemblyMass,
  checkAssembly,
  emptyAssembly,
  findPart,
  holePitch_m,
  instantiateMechanism,
  loadRobotAssembly,
  mechanismDefinitions,
  placeAssembly,
  removeMechanism,
  type MechanismKind,
  type RobotAssembly,
} from "../src/index.js";

const p = holePitch_m;

/** A bare 15×30 base plate: the simplest chassis to mount on. */
const chassis: RobotAssembly = { ...emptyAssembly("test.chassis", "Chassis"), instances: [{ id: "base", partId: "kit.15x30-base-plates", position_m: { x: 0, y: 0, z: 0.05 }, rotation: [0, 0, 0] }] };
/** Tower mechanisms need 5 holes along x; the bumper/brace starts on row 1, clear of the base plate lip. */
const mountFor = (direction: string, kind?: MechanismKind) => ({ instance: "base", hole: kind === "bumper-brace" ? "p5-1" : direction === "-x" ? "p24-3" : "p5-3" });
const physical = (robot: RobotAssembly) => checkAssembly(robot).issues.filter((issue) => issue.source === "physical").map((issue) => issue.message);
const available = mechanismDefinitions.filter((definition) => definition.available);

describe("mechanism library data", () => {
  it("validates against mechanism.schema.json, and every parameter default sits inside its range", () => {
    const validate = new Ajv2020({ strict: true }).compile(mechanismSchema);
    expect(validate(mechanismData), JSON.stringify(validate.errors)).toBe(true);
    for (const definition of mechanismDefinitions) {
      for (const param of definition.params) {
        if (param.type === "enum") expect(param.options, `${definition.kind}.${param.name}`).toContain(param.default);
        else {
          expect(param.default as number, `${definition.kind}.${param.name}`).toBeGreaterThanOrEqual(param.min!);
          expect(param.default as number, `${definition.kind}.${param.name}`).toBeLessThanOrEqual(param.max!);
        }
      }
    }
  });

  it("offers six kit-legal mechanisms and marks pneumatics as an unavailable add-on", () => {
    expect(available.map((definition) => definition.kind).sort()).toEqual(["basic-arm", "bumper-brace", "elastic-actuator", "flipper", "intake", "lift"]);
    const pneumatic = mechanismDefinitions.find((definition) => definition.kind === "pneumatic-actuator")!;
    expect(pneumatic.kitLegality).toBe("pneumatics-addon");
    expect(() => instantiateMechanism(chassis, { id: "air", kind: "pneumatic-actuator", mount: mountFor("+x") })).toThrow(/not available.*elastic actuator/);
  });
});

describe("instantiateMechanism", () => {
  for (const definition of available) {
    for (const direction of ["+x", "-x"]) {
      if (direction === "-x" && !definition.params.some((param) => param.name === "direction")) continue;
      it(`${definition.kind} (${direction}) builds with no physical problems, tags its parts, and is deterministic`, () => {
        const params: Record<string, string> = definition.params.some((param) => param.name === "direction") ? { direction } : {};
        const robot = instantiateMechanism(chassis, { id: "m", kind: definition.kind, params, mount: mountFor(direction, definition.kind) });
        expect(physical(robot)).toEqual([]);
        const added = robot.instances.filter((instance) => instance.id !== "base");
        expect(added.length).toBeGreaterThan(0);
        expect(added.every((instance) => instance.mechanism === "m" && instance.id.startsWith("m."))).toBe(true);
        expect(robot.mechanisms).toEqual([expect.objectContaining({ id: "m", kind: definition.kind, definition: `${definition.id}@${definition.version}` })]);
        expect(instantiateMechanism(chassis, { id: "m", kind: definition.kind, params, mount: mountFor(direction, definition.kind) })).toEqual(robot);
        // The file is valid v3 and survives a save/load round trip.
        const validate = new Ajv2020({ strict: true }).compile(robotSchema);
        expect(validate(robot), JSON.stringify(validate.errors)).toBe(true);
        expect(loadRobotAssembly(JSON.parse(JSON.stringify(robot)))).toEqual(robot);
      });
    }

    it(`${definition.kind}: every numeric parameter at its minimum and maximum still builds`, () => {
      for (const param of definition.params.filter((entry) => entry.type !== "enum")) {
        for (const value of [param.min!, param.max!]) {
          const robot = instantiateMechanism(chassis, { id: "m", kind: definition.kind, params: { [param.name]: value, ...(definition.kind === "bumper-brace" ? { along: "+x" } : {}) }, mount: mountFor("+x", definition.kind) });
          expect(physical(robot), `${param.name}=${value}`).toEqual([]);
        }
      }
    });
  }

  it("rejects out-of-range, unknown and fractional parameters with the allowed range", () => {
    expect(() => instantiateMechanism(chassis, { id: "m", kind: "basic-arm", params: { lengthHoles: 40 }, mount: mountFor("+x") })).toThrow("Basic arm: Arm length must be between 5 and 25 holes");
    expect(() => instantiateMechanism(chassis, { id: "m", kind: "basic-arm", params: { lengthHoles: 7.5 }, mount: mountFor("+x") })).toThrow(/whole number/);
    expect(() => instantiateMechanism(chassis, { id: "m", kind: "basic-arm", params: { wings: 2 }, mount: mountFor("+x") })).toThrow('Basic arm has no parameter "wings"');
    expect(() => instantiateMechanism(chassis, { id: "m", kind: "basic-arm", params: { endEffector: "hook" }, mount: mountFor("+x") })).toThrow(/must be one of none, claw/);
    expect(() => instantiateMechanism(chassis, { id: "m", kind: "basic-arm", params: { lower_rad: -0.1, upper_rad: 0.2 }, mount: mountFor("+x") })).not.toThrow();
  });

  it("explains a mount that is missing, too close to the edge, or not facing up", () => {
    expect(() => instantiateMechanism(chassis, { id: "m", kind: "basic-arm", mount: { instance: "nope", hole: "p0-0" } })).toThrow("mount part nope does not exist");
    expect(() => instantiateMechanism(chassis, { id: "m", kind: "basic-arm", mount: { instance: "base", hole: "zz" } })).toThrow("hole zz does not exist on base");
    // p27 + 4 pitches runs off the 30-hole plate.
    expect(() => instantiateMechanism(chassis, { id: "m", kind: "basic-arm", mount: { instance: "base", hole: "p27-3" } })).toThrow(/needs a row of holes.*4 pitches away is missing/);
    const withChannel: RobotAssembly = { ...chassis, instances: [...chassis.instances, { id: "rail", partId: "kit.1x2x1x15-steel-c-channels", position_m: { x: 0, y: 0, z: 0.2 }, rotation: [0, 0, 0] }] };
    expect(() => instantiateMechanism(withChannel, { id: "m", kind: "basic-arm", mount: { instance: "rail", hole: "a3-0" } })).toThrow(/must point up/);
  });

  it("a brace across the base plate stops short of the far lip: 13 holes fit from row 1, 14 do not", () => {
    // Rows 1…13 span y = p … 14·p, inside the lips at y < t and y > 15·p − t; 14 holes reach row 14, under the lip.
    expect(physical(instantiateMechanism(chassis, { id: "b", kind: "bumper-brace", params: { lengthHoles: 13 }, mount: mountFor("+x", "bumper-brace") }))).toEqual([]);
    expect(physical(instantiateMechanism(chassis, { id: "b", kind: "bumper-brace", params: { lengthHoles: 14 }, mount: mountFor("+x", "bumper-brace") }))).toEqual([
      expect.stringMatching(/15x30 Base Plate \(base\) and .*\(b\.channel\) occupy the same space/),
    ]);
  });

  it("refuses an id that is already used", () => {
    const once = instantiateMechanism(chassis, { id: "arm", kind: "basic-arm", mount: mountFor("+x") });
    expect(() => instantiateMechanism(once, { id: "arm", kind: "flipper", mount: { instance: "base", hole: "p5-9" } })).toThrow("the id arm is already used; pick another");
    expect(() => instantiateMechanism(chassis, { id: "base", kind: "flipper", mount: mountFor("+x") })).toThrow(/already used/);
  });

  it("removeMechanism gives back the original robot exactly", () => {
    const robot = instantiateMechanism(chassis, { id: "arm", kind: "basic-arm", mount: mountFor("+x") });
    expect(removeMechanism(robot, "arm")).toEqual(chassis);
    expect(() => removeMechanism(robot, "ghost")).toThrow("mechanism ghost does not exist");
  });

  it("raises the arm tip by (n − 1)·p at +90° (hand calculation)", () => {
    // The arm turns about the motor output O. Its tip web hole w(n−1)-0 is (n−1)·p from the pivot hole a0-0
    // along the arm and (t − p)/2 below it, so at q = 90°: z_tip = O.z + (n − 1)·p.
    const n = 15;
    const robot = instantiateMechanism(chassis, { id: "arm", kind: "basic-arm", params: { lengthHoles: n, endEffector: "none" }, mount: mountFor("+x") });
    const joint = robot.joints[0]!;
    const tip = (q: number) => placeAssembly(robot, undefined, undefined, { [joint.id]: q }).find((item) => item.instance.id === "arm.arm")!.worldHoles.get(`w${n - 1}-0`)!.center;
    const t = findPart("kit.1x2x1x25-steel-c-channels")!.thickness_m!.value;
    expect(tip(0).z).toBeCloseTo(joint.origin_m.z + (t - p) / 2, 9);
    expect(tip(Math.PI / 2).z).toBeCloseTo(joint.origin_m.z + (n - 1) * p, 9);
    expect(tip(Math.PI / 2).x).toBeCloseTo(joint.origin_m.x - (t - p) / 2, 9);
  });

  it("a vertical start stores the arm upright and measures limits from horizontal", () => {
    // Upright arm: height (n·p) along z. Limits [0, π/2] from horizontal become [−π/2, 0] from the stored position.
    const n = 15;
    for (const direction of ["+x", "-x"]) {
      const robot = instantiateMechanism(chassis, { id: "arm", kind: "basic-arm", params: { lengthHoles: n, start: "vertical", direction }, mount: mountFor(direction) });
      expect(physical(robot)).toEqual([]);
      expect(robot.joints[0]!.limits[0]).toBeCloseTo(-Math.PI / 2, 12);
      expect(robot.joints[0]!.limits[1]).toBeCloseTo(0, 12);
      const box = placeAssembly(robot).find((item) => item.instance.id === "arm.arm")!.worldBoxes[0]!;
      expect(box.max.z - box.min.z).toBeCloseTo(n * p, 9);
    }
    expect(() => instantiateMechanism(chassis, { id: "arm", kind: "lift", params: { start: "vertical", upper_rad: 1.2 }, mount: mountFor("+x") })).toThrow(/vertical start needs a highest angle of at least 90°/);
  });

  it("adds the sum of its parts and screws to the robot mass (hand calculation)", () => {
    // Basic arm, defaults (15 holes, claw, 2 in tower): 2 standoffs + bar cut 5/25 + motor + arm cut 15/25 + 2 in shaft + claw,
    // plus 6 short screws (2 standoff, 2 bar, motor, claw).
    const mass = (id: string) => findPart(id)!.mass_kg.value;
    const expected = 2 * mass("kit.2in-standoffs") + (mass("kit.1x25-bars") * 5) / 25 + mass("kit.v5-smart-motors") + (mass("kit.1x2x1x25-steel-c-channels") * 15) / 25 + mass("kit.2in-shafts") + mass("kit.v5-claw-assembly") + 6 * mass("kit.no8-32-x-1-4in-star-drive-screws");
    const robot = instantiateMechanism(chassis, { id: "arm", kind: "basic-arm", mount: mountFor("+x") });
    expect(robot.instances.find((instance) => instance.id === "arm.shaft")!.partId).toBe("kit.2in-shafts");
    expect(assemblyMass(robot).mass_kg - assemblyMass(chassis).mass_kg).toBeCloseTo(expected, 12);
  });

  it("uses mechanism motors as Subsystem 3, so they never count toward the R11 drive limit", () => {
    const robot = instantiateMechanism(chassis, { id: "arm", kind: "basic-arm", mount: mountFor("+x") });
    expect(robot.instances.find((instance) => instance.id === "arm.motor")!.subsystem).toBe(3);
  });

  it("flags rubber bands beyond the kit's 10 and pneumatic add-on parts", () => {
    const one = instantiateMechanism(chassis, { id: "s1", kind: "elastic-actuator", params: { rubberBands: 6 }, mount: { instance: "base", hole: "p5-3" } });
    // The second striker faces −x from the far end, clear of the first.
    const two = instantiateMechanism(one, { id: "s2", kind: "elastic-actuator", params: { rubberBands: 6, direction: "-x" }, mount: { instance: "base", hole: "p24-10" } });
    expect(physical(two)).toEqual([]);
    expect(checkAssembly(two).issues.filter((issue) => issue.source === "kit" && issue.severity === "error").map((issue) => issue.message)).toContain("Mechanisms use 12 #32 rubber bands, but the VEX V5 Classroom Super Kit has 10.");
    const pneumatic: RobotAssembly = { ...chassis, mechanisms: [{ id: "air", kind: "pneumatic-actuator", definition: "evo.mech.pneumatic-actuator@1", params: {}, mount: { holes: [{ instance: "base", hole: "p5-3" }] } }] };
    expect(checkAssembly(pneumatic).issues.some((issue) => issue.source === "kit" && /Pneumatics add-on kit/.test(issue.message))).toBe(true);
  });

  it("checks every mechanism kind listed in the robot schema", () => {
    const kinds = (robotSchema.properties.mechanisms.items.properties.kind.enum as MechanismKind[]).slice().sort();
    expect(mechanismDefinitions.map((definition) => definition.kind).sort()).toEqual(kinds);
  });
});

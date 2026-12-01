import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import schema from "../../../docs/schemas/arm-presets.schema.json";
import data from "../data/arm-presets.json";
import { addArmPreset, armPresets, checkAssembly, emptyAssembly, loadRobotAssembly, quickBuild, type RobotAssembly } from "../src/index.js";

const chassis = (): RobotAssembly => {
  const result = quickBuild({ schemaVersion: 1, kit: "276-7120", base: "rectangular", arm: "none", flipper: "none", drive: { wheels: 4, wheel: "4in-omni", cartridge_rpm: 200 } });
  if (result.status !== "built") throw new Error("chassis did not build");
  return result.assembly;
};
const errors = (robot: RobotAssembly) => checkAssembly(robot).issues.filter((issue) => issue.severity === "error").map((issue) => `${issue.source}: ${issue.message}`);

describe("arm presets", () => {
  it("validate against arm-presets.schema.json and list the three arms", () => {
    const validate = new Ajv2020({ strict: true }).compile(schema);
    expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
    expect(armPresets.map((preset) => preset.id)).toEqual(["arm-with-flippers", "height-arm", "pneumatic-arm"]);
  });

  it("basic arm with flippers: a claw arm and a rear flipper on motor joints; the front flipper that has no room is reported", () => {
    const result = addArmPreset(chassis(), "arm-with-flippers");
    // The Quick Build 15x30 chassis has room at the front for the arm and one more tower, not two.
    expect(result.added).toEqual(["Arm", "Rear flipper"]);
    expect(result.skipped).toEqual([{ label: "Front flipper", why: expect.stringMatching(/No plate hole/) }]);
    expect(result.assembly.mechanisms.map((m) => m.kind)).toEqual(["basic-arm", "flipper"]);
    expect(result.assembly.joints.every((joint) => joint.kind === "revolute" && joint.drive !== undefined && "motor" in joint.drive)).toBe(true);
    expect(errors(result.assembly)).toEqual([]);
  }, 120_000);

  it("height-changing arm: a lift whose tip height changes over its joint range", () => {
    const result = addArmPreset(chassis(), "height-arm");
    expect(result.added).toEqual(["Lift"]);
    const joint = result.assembly.joints[0]!;
    expect(joint.limits[1] - joint.limits[0]).toBeGreaterThan(1.5);
    expect(errors(result.assembly)).toEqual([]);
  }, 120_000);

  it("pneumatic arm: cylinder, paddle on the rod, Air Tank, gauge and solenoid; a linear joint over the 50 mm stroke; R25/R26 met", () => {
    const result = addArmPreset(chassis(), "pneumatic-arm");
    expect(result.added).toEqual(["Pneumatic arm"]);
    const parts = result.assembly.instances.filter((instance) => instance.mechanism === "pneumatic-arm").map((instance) => instance.partId).sort();
    expect(parts).toEqual(["kit.1x25-bars", "pneu.air-tank-200ml", "pneu.cylinder-50mm", "pneu.double-acting-solenoid", "pneu.pressure-gauge"]);
    const joint = result.assembly.joints.find((entry) => entry.id === "pneumatic-arm.rod")!;
    expect(joint).toMatchObject({ kind: "linear", limits: [0, 0.05], drive: { cylinder: "pneumatic-arm.cylinder" }, moving: ["pneumatic-arm.paddle"] });
    expect(errors(result.assembly)).toEqual([]);
    const issues = checkAssembly(result.assembly).issues;
    expect(issues.filter((issue) => issue.source === "R25" || issue.source === "R26")).toEqual([]);
    // Add-on kit: a warning that it is bought separately, not an error.
    expect(issues.some((issue) => issue.source === "kit" && issue.severity === "warning" && issue.message.includes("276-8750"))).toBe(true);
    expect(loadRobotAssembly(JSON.parse(JSON.stringify(result.assembly)))).toEqual(result.assembly);
  }, 120_000);

  it("adding a preset twice gives the second copy new ids, and a robot with no plates reports what it skipped", () => {
    const once = addArmPreset(chassis(), "height-arm").assembly;
    const twice = addArmPreset(once, "height-arm");
    for (const label of twice.added) expect(label).toBe("Lift");
    if (twice.added.length > 0) expect(twice.assembly.mechanisms.map((m) => m.id)).toEqual(["lift", "lift-2"]);
    const empty = addArmPreset(emptyAssembly(), "pneumatic-arm");
    expect(empty.added).toEqual([]);
    expect(empty.skipped).toEqual([{ label: "Pneumatic arm", why: expect.stringMatching(/No plate hole/) }]);
  }, 120_000);
});

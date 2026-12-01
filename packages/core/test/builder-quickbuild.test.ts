import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import quickBuildSchema from "../../../docs/schemas/quick-build.schema.json";
import presetData from "../data/quickbuild-presets.json";
import { checkAssembly, findPart, loadRobotAssembly, quickBuild, quickBuildPresets, quickBuildWheels, rules, type QuickBuildConfig, type RobotAssembly } from "../src/index.js";

const config = (overrides: Partial<QuickBuildConfig> = {}, drive: Partial<QuickBuildConfig["drive"]> = {}): QuickBuildConfig => ({
  schemaVersion: 1,
  kit: "276-7120",
  base: "rectangular",
  arm: "none",
  flipper: "none",
  ...overrides,
  drive: { wheels: 4, wheel: "4in-omni", cartridge_rpm: 200, ...drive },
});

function built(result: ReturnType<typeof quickBuild>): Extract<ReturnType<typeof quickBuild>, { status: "built" }> {
  if (result.status !== "built") throw new Error(`expected a robot, got: ${result.reasons.join(" ")}`);
  return result;
}

const physical = (robot: RobotAssembly) => checkAssembly(robot).issues.filter((issue) => issue.source === "physical");
const errors = (robot: RobotAssembly) => checkAssembly(robot).issues.filter((issue) => issue.severity === "error").map((issue) => `${issue.source}: ${issue.message}`);

describe("Quick Build presets", () => {
  it("validate against quick-build.schema.json", () => {
    const validate = new Ajv2020({ strict: true }).compile(quickBuildSchema);
    expect(validate(presetData), JSON.stringify(validate.errors)).toBe(true);
    expect(quickBuildPresets.map((preset) => preset.id)).toEqual(["starter-claw-flipper", "tall-lift-scorer", "fast-toggle-flipper", "tank-pusher-defender", "pneumatic-striker", "elastic-striker"]);
  });

  for (const preset of quickBuildPresets.filter((entry) => entry.config.arm !== "pneumatic-arm")) {
    it(`${preset.name} builds a buildable, rule-legal robot with no adjustments, deterministically`, () => {
      const result = built(quickBuild(preset.config));
      expect(result.adjustments).toEqual([]);
      expect(errors(result.assembly)).toEqual([]);
      expect(result.report.buildable && result.report.legal).toBe(true);
      // R11: four 11 W drive motors are 44 W, within the 55 W Subsystem 2 limit.
      const drive = result.assembly.instances.filter((instance) => instance.subsystem === 2);
      expect(drive).toHaveLength(4);
      expect(drive.length * findPart("kit.v5-smart-motors")!.motorPower_W!.value).toBeLessThanOrEqual(rules.rules.R11.maxSubsystem2Power_W);
      expect(result.assembly.extensions?.["evo.quickbuild"]).toEqual(preset.config);
      expect(loadRobotAssembly(JSON.parse(JSON.stringify(result.assembly)))).toEqual(result.assembly);
      expect(quickBuild(preset.config)).toEqual(result);
    }, 60_000);
  }

  it("Pneumatic Striker builds with the add-on kit: R25/R26 met, and the add-on is a kit warning, not an error", () => {
    const pneumatic = quickBuildPresets.find((preset) => preset.id === "pneumatic-striker")!;
    const result = built(quickBuild(pneumatic.config));
    expect(result.assembly.mechanisms.map((mechanism) => mechanism.kind)).toContain("pneumatic-actuator");
    expect(errors(result.assembly)).toEqual([]);
    const issues = checkAssembly(result.assembly).issues;
    expect(issues.some((issue) => issue.source === "kit" && issue.severity === "warning" && issue.message.includes("276-8750"))).toBe(true);
    expect(quickBuildPresets.some((preset) => preset.id === pneumatic.alternative)).toBe(true);
  }, 120_000);
});

describe("Quick Build configurations", () => {
  it("refuses 6- and 8-wheel drives with the reason (R11 and missing chain parts)", () => {
    for (const wheels of [6, 8] as const) {
      const result = quickBuild(config({}, { wheels }));
      expect(result.status).toBe("unsupported");
      if (result.status === "unsupported") expect(result.reasons[0]).toMatch(/sprockets and chain.*55 W/);
    }
  });

  it("every wheel and base builds a legal drive base", () => {
    for (const wheel of Object.keys(quickBuildWheels) as (keyof typeof quickBuildWheels)[]) {
      for (const base of ["rectangular", "compact", "braced"] as const) {
        const result = built(quickBuild(config({ base }, { wheel })));
        expect(errors(result.assembly), `${wheel} ${base}`).toEqual([]);
        expect(result.adjustments, `${wheel} ${base}`).toEqual([]);
      }
    }
  }, 120_000);

  it("every arm and flipper choice either builds legally or says exactly what it left out, and never overlaps parts", () => {
    for (const arm of ["none", "basic-arm-claw", "intake", "lift", "elastic-arm"] as const) {
      for (const flipper of ["none", "front", "rear", "dual"] as const) {
        const result = built(quickBuild(config({ arm, flipper })));
        expect(physical(result.assembly), `${arm} ${flipper}`).toEqual([]);
        const remaining = errors(result.assembly);
        if (remaining.length > 0) expect(result.adjustments.length, `${arm} ${flipper}: ${remaining.join("; ")}`).toBeGreaterThan(0);
        for (const adjustment of result.adjustments) expect(adjustment.why.length).toBeGreaterThan(0);
      }
    }
  }, 300_000);

  it("a compact base fits a front flipper beside the deck by moving to the taller 3 in tower", () => {
    // In front of the deck only 4 holes are free (a tower needs 5), so the flipper goes beside it; 2 in towers there
    // hit the deck, and the next kit length is tried.
    const result = built(quickBuild(config({ base: "compact", flipper: "front" })));
    expect(result.assembly.mechanisms.map((mechanism) => [mechanism.id, mechanism.params.tower])).toEqual([["front-flipper", "kit.3in-standoffs"]]);
    expect(result.adjustments).toEqual([]);
    expect(errors(result.assembly)).toEqual([]);
  }, 60_000);

  it("starts inside the 18 in cube with arms folded up, and reaches over it at full travel only within SG2/SG3", () => {
    const result = built(quickBuild(config({ arm: "lift" })));
    const issues = checkAssembly(result.assembly).issues;
    expect(issues.filter((issue) => ["R3", "SG2", "SG3"].includes(issue.source) && issue.severity === "error")).toEqual([]);
    expect(result.assembly.joints).toHaveLength(1);
  }, 60_000);
});

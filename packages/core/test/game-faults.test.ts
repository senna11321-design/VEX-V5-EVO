import { describe, expect, it } from "vitest";
import {
  autoPlaceMechanism,
  autonomousBonus,
  driveSpecFromAssembly,
  evaluateField,
  FaultDetector,
  OverrideFieldSim,
  quickBuild,
  sampleRobot,
  ScriptedOpponent,
  type MatchPhase,
  type RobotInput,
} from "../src/index.js";

const spec = driveSpecFromAssembly(sampleRobot());
const idle: RobotInput = { left: 0, right: 0, grab: false, release: false };
const CROSS = { x_m: 2.05, y_m: 0.9, heading_rad: Math.PI / 2 };
const run = (field: OverrideFieldSim, referee: FaultDetector, seconds: number, phase: MatchPhase, inputs: () => Record<string, RobotInput>) => {
  for (let i = 0; i < Math.round(seconds / field.step_s); i += 1) {
    field.step(inputs());
    referee.step(field, phase);
  }
};

describe("automatic referee (fault system)", () => {
  it("SG7: crossing the Autonomous Line in Autonomous is applied as a Major Violation once, and SC7 gives the bonus to the other Alliance", async () => {
    // Facing +y from (2.05, 0.9) the robot crosses the line (x + y = field size) beside the Midfield Goal, which sits on it.
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: CROSS }], { layout: "empty" });
    const referee = new FaultDetector([{ id: "r", alliance: "red", spec }], field);
    run(field, referee, 2, "autonomous", () => ({ r: { ...idle, left: 1, right: 1 } }));
    const sg7 = referee.faults.filter((f) => f.ruleId === "SG7");
    expect(sg7).toHaveLength(1);
    expect(sg7[0]).toMatchObject({ alliance: "red", severity: "major", status: "applied", period: "autonomous" });
    expect(sg7[0]!.url).toMatch(/manuals\.vex\.com/);
    const auto = evaluateField(field.fieldState(), "autonomous");
    expect(autonomousBonus(auto, referee.violations()).reason).toMatch(/Red committed an Autonomous Violation/);
    // The same move in Driver Control is legal.
    const driver = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: CROSS }], { layout: "empty" });
    const ref2 = new FaultDetector([{ id: "r", alliance: "red", spec }], driver);
    run(driver, ref2, 2, "driver", () => ({ r: { ...idle, left: 1, right: 1 } }));
    expect(ref2.faults.filter((f) => f.ruleId === "SG7")).toEqual([]);
    field.dispose();
    driver.dispose();
  });

  it("SG9: a red robot stacking in a blue Alliance Goal is applied as Major for each stack", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: { x_m: 3.216, y_m: 2.666, heading_rad: Math.PI } }]);
    // A red robot driven as if it were blue: it heads for blue Goals.
    const driver = new ScriptedOpponent("r", "blue");
    const referee = new FaultDetector([{ id: "r", alliance: "red", spec }], field);
    run(field, referee, 30, "driver", () => ({ r: driver.input(field) }));
    const blueAllianceStacks = field.actions.filter((a) => a.action === "stack" && /^goal\.blue\d\.alliance$/.test(a.target)).length;
    const applied = referee.faults.filter((f) => f.ruleId === "SG9" && f.status === "applied");
    expect(applied).toHaveLength(blueAllianceStacks);
    expect(applied.every((f) => f.severity === "major")).toBe(true);
    field.dispose();
  }, 120_000);

  it("SG13: staying in an opposing Load Zone past a moment is flagged in Driver Control, not in Autonomous", async () => {
    // Blue near Load Zone: x ≥ F − 0.282, y ≤ 0.615. Park a red robot's centre inside it, clear of the Loader.
    const start = { x_m: 3.3, y_m: 0.52, heading_rad: 0 };
    for (const phase of ["driver", "autonomous"] as const) {
      const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start }], { layout: "empty" });
      const referee = new FaultDetector([{ id: "r", alliance: "red", spec }], field);
      run(field, referee, 2.5, phase, () => ({ r: idle }));
      expect(referee.faults.filter((f) => f.ruleId === "SG13")).toEqual([]);
      run(field, referee, 1, phase, () => ({ r: idle }));
      expect(referee.faults.filter((f) => f.ruleId === "SG13").map((f) => f.status)).toEqual(phase === "driver" ? ["flagged"] : []);
      field.dispose();
    }
  });

  it("GG17: pinning an opponent against the wall past a 3-count is flagged for the robot doing the Holding", async () => {
    // Blue sits against the right wall; red drives into it and keeps pushing.
    const robots = [
      { id: "r", alliance: "red" as const, spec, start: { x_m: 2.4, y_m: 0.9, heading_rad: 0 } },
      { id: "b", alliance: "blue" as const, spec, start: { x_m: 3.566 - 0.2, y_m: 0.9, heading_rad: 0 } },
    ];
    const field = await OverrideFieldSim.create(robots, { layout: "empty" });
    const referee = new FaultDetector(robots, field);
    run(field, referee, 2, "driver", () => ({ r: { ...idle, left: 0.6, right: 0.6 } }));
    expect(referee.faults.filter((f) => f.ruleId === "GG17")).toEqual([]);
    run(field, referee, 3, "driver", () => ({ r: { ...idle, left: 0.6, right: 0.6 } }));
    const gg17 = referee.faults.filter((f) => f.ruleId === "GG17");
    expect(gg17).toHaveLength(1);
    expect(gg17[0]).toMatchObject({ robotId: "r", alliance: "red", status: "flagged" });
    field.dispose();
  });

  it("SG2: a long lift lowered forward makes the robot longer than 24 in; the referee confirms or dismisses, and only confirmed faults count", async () => {
    const built = quickBuild({ schemaVersion: 1, kit: "276-7120", base: "rectangular", arm: "none", flipper: "none", drive: { wheels: 4, wheel: "4in-omni", cartridge_rpm: 200 } });
    if (built.status !== "built") throw new Error("chassis");
    // A lift with a 25-hole (12.5 in) arm: legal standing up, 26 in long when lowered forward. (The preset's
    // 18-hole lift stays at 22.3 in and is legal.)
    const robot = autoPlaceMechanism(built.assembly, { kind: "lift", label: "Lift", params: { start: "vertical", upper_rad: 1.9, lengthHoles: 25, tower: "kit.2in-standoffs" } }, "+x")!;
    expect(robot).not.toBeNull();
    const armSpec = driveSpecFromAssembly(robot);
    const robots = [{ id: "r", alliance: "red" as const, spec: armSpec, assembly: robot }];
    const field = await OverrideFieldSim.create(robots.map((r) => ({ id: r.id, alliance: r.alliance, spec: r.spec, start: { x_m: 1.5, y_m: 1.1, heading_rad: 0 } })), { layout: "empty" });
    const referee = new FaultDetector(robots, field);
    run(field, referee, 0.5, "driver", () => ({ r: idle }));
    expect(referee.faults.filter((f) => f.ruleId === "SG2")).toEqual([]);
    run(field, referee, 1, "driver", () => ({ r: { ...idle, motors: { "lift.motor": -1 } } }));
    const sg2 = referee.faults.filter((f) => f.ruleId === "SG2");
    expect(sg2).toHaveLength(1);
    expect(sg2[0]!.note).toMatch(/the limit is 24 × 24 in/);
    expect(referee.violations()).toEqual([]);
    referee.confirm(sg2[0]!.id);
    expect(referee.violations()).toEqual([expect.objectContaining({ ruleId: "SG2", alliance: "red", period: "driver" })]);
    referee.dismiss(sg2[0]!.id);
    expect(referee.violations()).toEqual([]);
    field.dispose();
  }, 120_000);

  it("applied faults cannot be dismissed; nothing is raised outside Autonomous and Driver Control", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: CROSS }], { layout: "empty" });
    const referee = new FaultDetector([{ id: "r", alliance: "red", spec }], field);
    run(field, referee, 2, "pre-match", () => ({ r: { ...idle, left: 1, right: 1 } }));
    expect(referee.faults).toEqual([]);
    // The pre-match drive left it across the line already; Autonomous starts with it there.
    run(field, referee, 0.5, "autonomous", () => ({ r: idle }));
    const applied = referee.faults.find((f) => f.status === "applied")!;
    expect(() => referee.dismiss(applied.id)).toThrow(/applied automatically/);
    field.dispose();
  });
});

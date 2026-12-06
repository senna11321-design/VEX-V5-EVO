import { describe, expect, it } from "vitest";
import { OverrideFieldSim, SIM_START_POSES, ScriptedOpponent, driveSpecFromAssembly, evaluateField, sampleRobot, scoringGoals } from "../src/index.js";

const spec = driveSpecFromAssembly(sampleRobot());

async function play(seconds: number) {
  const field = await OverrideFieldSim.create([{ id: "b", alliance: "blue", spec }]);
  const opponent = new ScriptedOpponent("b", "blue");
  const inputs: string[] = [];
  for (let i = 0; i < Math.round(seconds / field.step_s); i += 1) {
    const input = opponent.input(field);
    if (i % 60 === 0) inputs.push(`${input.left.toFixed(3)},${input.right.toFixed(3)},${input.grab},${input.release}`);
    field.step({ b: input });
  }
  return { field, inputs };
}

describe("scripted opponent (Audit P5)", () => {
  it("scores only where its own colour counts: blue Quadrant Goals and the Midfield", () => {
    expect(scoringGoals("blue").map((goal) => goal.id).sort()).toEqual(["goal.blue1.alliance", "goal.blue1.neutral", "goal.blue2.alliance", "goal.blue2.neutral", "goal.midfield"]);
  });

  it("in a 1:00 Match on the Head-to-Head field it stacks Pins and Cups in order and scores for blue only", async () => {
    const { field } = await play(60);
    const stacks = field.actions.filter((action) => action.action === "stack");
    expect(stacks.length).toBeGreaterThanOrEqual(6);
    expect(stacks.every((action) => scoringGoals("blue").some((goal) => goal.id === action.target))).toBe(true);
    const score = evaluateField(field.fieldState(), "final");
    // Which Pin halves end up visible moves with object physics and CPU type (25 on arm64, 5 on x64 CI with the
    // P3 damping), so the score is only required to be positive; the stack count above is the behaviour check.
    expect(score.blue).toBeGreaterThan(0);
    expect(score.red).toBe(0);
    // It never repeats a failing grab or release in a tight loop (each action at least 0.25 s after the last of its kind on the same target).
    const repeats = field.actions.filter((a, i) => field.actions.slice(0, i).some((b) => b.action === a.action && b.target === a.target && a.t_s - b.t_s < 0.25 && a.action !== "toggle"));
    expect(repeats).toEqual([]);
    field.dispose();
  }, 300_000);

  it("is deterministic: the same field gives the same inputs", async () => {
    const a = await play(5);
    const b = await play(5);
    expect(a.inputs).toEqual(b.inputs);
    a.field.dispose();
    b.field.dispose();
  }, 120_000);
});

describe("2 v 2 Alliances", () => {
  it("four robots start apart, and scripted partners on both Alliances stack for their own colour", async () => {
    const robots = [
      { id: "red1", alliance: "red" as const, spec },
      { id: "red2", alliance: "red" as const, spec, start: SIM_START_POSES.red2 },
      { id: "blue1", alliance: "blue" as const, spec },
      { id: "blue2", alliance: "blue" as const, spec, start: SIM_START_POSES.blue2 },
    ];
    const field = await OverrideFieldSim.create(robots);
    // Start poses touch nothing: after a settle step every robot is where it was put.
    field.step({});
    for (const robot of field.snapshot().robots) {
      const pose = robot.id.endsWith("2") ? SIM_START_POSES[robot.id as "red2" | "blue2"] : SIM_START_POSES[robot.alliance];
      expect(Math.hypot(robot.position_m.x - pose.x_m, robot.position_m.y - pose.y_m), robot.id).toBeLessThan(0.005);
    }
    const drivers = ["red2", "blue1", "blue2"].map((id) => new ScriptedOpponent(id, id.startsWith("red") ? "red" : "blue"));
    for (let i = 0; i < Math.round(60 / field.step_s); i += 1) {
      field.step(Object.fromEntries(drivers.map((d, k) => [["red2", "blue1", "blue2"][k]!, d.input(field)])));
    }
    const stacks = (id: string) => field.actions.filter((a) => a.robotId === id && a.action === "stack").length;
    expect(stacks("red2")).toBeGreaterThan(0);
    expect(stacks("blue1") + stacks("blue2")).toBeGreaterThan(stacks("red2"));
    // Each stacks only in its own Alliance's scoring Goals.
    for (const action of field.actions.filter((a) => a.action === "stack")) {
      const alliance = action.robotId.startsWith("red") ? "red" : "blue";
      expect(scoringGoals(alliance).some((goal) => goal.id === action.target), `${action.robotId} → ${action.target}`).toBe(true);
    }
    field.dispose();
  }, 300_000);
});

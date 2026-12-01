import { describe, expect, it } from "vitest";
import { OverrideFieldSim, ScriptedOpponent, driveSpecFromAssembly, evaluateField, sampleRobot, scoringGoals } from "../src/index.js";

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

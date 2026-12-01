import { describe, expect, it } from "vitest";
import { MatchStatsRecorder, OverrideFieldSim, ScriptedOpponent, driveSpecFromAssembly, evaluateField, sampleRobot } from "../src/index.js";

const spec = driveSpecFromAssembly(sampleRobot());

describe("match statistics (Step 4)", () => {
  it("samples the score every 0.5 s from the Match start and counts each robot's actions", async () => {
    const field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec }, { id: "blue1", alliance: "blue", spec }]);
    for (let i = 0; i < 100; i += 1) field.step({}); // before the Match: not counted
    const stats = new MatchStatsRecorder(field);
    const blue = new ScriptedOpponent("blue1", "blue");
    const steps = Math.round(20 / field.step_s);
    for (let i = 0; i < steps; i += 1) {
      field.step({ blue1: blue.input(field) });
      stats.step(field);
    }
    const result = stats.statistics(field);
    // 20 s at one sample per 0.5 s: samples at 0.0042 s (first step), 0.5, 1.0 … 20.0 → 41.
    expect(result.timeline).toHaveLength(41);
    expect(result.timeline[1]!.t_s).toBeCloseTo(0.5, 2);
    const final = evaluateField(field.fieldState(), "final");
    expect(result.timeline.at(-1)).toMatchObject({ red: final.red, blue: final.blue });
    // The score can fall as well as rise: a Cup stacked on a Pin hides that Pin's top half until the next Pin (SC3).
    expect(result.timeline.every((s) => s.red >= 0 && s.blue >= 0)).toBe(true);
    const stacked = field.actions.filter((a) => a.robotId === "blue1" && a.action === "stack").length;
    expect(result.perRobot.blue1!.stack).toBe(stacked);
    expect(result.perRobot.red1).toEqual({ grab: 0, release: 0, stack: 0, toggle: 0 });
    expect(result.largestLead.blue).toBe(Math.max(0, ...result.timeline.map((s) => s.blue - s.red)));
    field.dispose();
  }, 120_000);

  it("rejects a non-positive sample period", async () => {
    const field = await OverrideFieldSim.create([], { layout: "empty" });
    expect(() => new MatchStatsRecorder(field, 0)).toThrow(/positive/);
    field.dispose();
  });
});

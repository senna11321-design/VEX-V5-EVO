import { describe, expect, it } from "vitest";
import { MatchReplay, OverrideFieldSim, ScriptedOpponent, driveSpecFromAssembly, sampleRobot, type FieldSnapshot } from "../src/index.js";

const spec = driveSpecFromAssembly(sampleRobot());
const byId = (s: FieldSnapshot): FieldSnapshot => ({ ...s, objects: [...s.objects].sort((x, y) => x.id.localeCompare(y.id)) });
const close = (a0: FieldSnapshot, b0: FieldSnapshot) => {
  const [a, b] = [byId(a0), byId(b0)];
  expect(a.toggles).toEqual(b.toggles);
  expect(a.objects.map((o) => [o.id, o.held, o.goal])).toEqual(b.objects.map((o) => [o.id, o.held, o.goal]));
  expect(a.robots.map((r) => [r.id, r.holding])).toEqual(b.robots.map((r) => [r.id, r.holding]));
  for (let i = 0; i < a.objects.length; i += 1) expect(Math.abs(a.objects[i]!.position_m.x - b.objects[i]!.position_m.x)).toBeLessThan(1e-5);
  for (let i = 0; i < a.robots.length; i += 1) expect(Math.abs(a.robots[i]!.heading_rad - b.robots[i]!.heading_rad)).toBeLessThan(1e-5);
};

describe("match replay (Step 4)", () => {
  it("records 30 frames per second of Match time and gives back each recorded moment", async () => {
    const field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec }, { id: "blue1", alliance: "blue", spec }]);
    const blue = new ScriptedOpponent("blue1", "blue");
    const replay = new MatchReplay();
    const kept: { t: number; s: FieldSnapshot }[] = [];
    for (let i = 0; i < Math.round(10 / field.step_s); i += 1) {
      field.step({ blue1: blue.input(field) });
      const t = (i + 1) * field.step_s;
      const before = replay.frameCount;
      const snapshot = field.snapshot();
      replay.record(t, snapshot);
      if (replay.frameCount > before) kept.push({ t, s: snapshot });
    }
    // 10 s at 30 Hz: 300 frames (one per 8 steps at 240 Hz).
    expect(replay.frameCount).toBe(300);
    expect(replay.duration_s).toBeCloseTo(kept.at(-1)!.t, 9);
    for (const k of [0, 37, 150, 299]) close(replay.at(kept[k]!.t), kept[k]!.s);
    // Between frames: the latest frame at or before the time.
    close(replay.at(kept[10]!.t + 0.01), kept[10]!.s);
    // Something actually happened: the opponent stacked, and the replay shows it.
    expect(field.actions.some((a) => a.action === "stack")).toBe(true);
    expect(replay.at(replay.duration_s).objects.some((o) => o.goal !== null)).toBe(true);
    field.dispose();
  }, 120_000);

  it("refuses an empty replay and a changed field", async () => {
    const replay = new MatchReplay();
    expect(() => replay.at(0)).toThrow(/nothing has been recorded/);
    const a = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
    const b = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }, { id: "b", alliance: "blue", spec }], { layout: "empty" });
    replay.record(0, a.snapshot());
    expect(() => replay.record(1, b.snapshot())).toThrow(/changed during the recording/);
    a.dispose();
    b.dispose();
  });
});

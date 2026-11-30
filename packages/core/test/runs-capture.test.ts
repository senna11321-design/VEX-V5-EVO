import { describe, expect, it } from "vitest";
import {
  driveSpecFromAssembly,
  evaluateField,
  loadRunRecord,
  OverrideFieldSim,
  overrideGame,
  RunRecorder,
  runTime_ms,
  sampleRobot,
  hashText,
  type RobotInput,
  type RunRecord,
} from "../src/index.js";

const spec = driveSpecFromAssembly(sampleRobot());
const idle: RobotInput = { left: 0, right: 0, grab: false, release: false };
const goal = overrideGame.field.goals.find((g) => g.id === "goal.red2.alliance")!;
const robot = { assemblyId: "sample", assemblyName: "Sample", hash: hashText(JSON.stringify(sampleRobot())) };

/** A scripted run: wait, grab a Pin, drive to a Goal, stack it, press T once on the way. */
async function scriptedRun(id: string): Promise<RunRecord> {
  const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec, start: { x_m: goal.x_m - 0.6, y_m: goal.y_m, heading_rad: 0 } }], { layout: "empty" });
  const hold = field.holdPointOf("r");
  field.addObject("loadPin", "pin", hold.x, hold.y, { halves: ["yellow", "red"] });
  const recorder = new RunRecorder({ id, label: "Scripted", kind: "free", robot, seed: 0, robotId: "r", alliance: "red" });
  const startTick = field.ticks;
  const now = () => runTime_ms(field.ticks - startTick, field.step_s);
  recorder.phase(0, "pre-match");
  const step = (input: RobotInput) => {
    recorder.input(now(), { left: input.left, right: input.right, grab: input.grab ? 1 : 0, release: input.release ? 1 : 0 });
    recorder.drive(now(), input.left, input.right);
    field.step({ r: input });
    recorder.fieldActions(field.actions, startTick, field.step_s);
    const score = evaluateField(field.fieldState(), "final");
    recorder.score(now(), score.red, score.blue);
  };
  for (let i = 0; i < 24; i += 1) step(idle);
  step({ ...idle, grab: true });
  let i = 0;
  while (field.holdPointOf("r").x < goal.x_m && i < 240 * 3) {
    if (i === 60) recorder.split(now(), "Halfway");
    step({ ...idle, left: 0.3, right: 0.3 });
    i += 1;
  }
  step({ ...idle, release: true });
  const record = recorder.finish({ duration_ms: now(), completed: true, createdAt: "2026-11-30T12:00:00.000Z" });
  field.dispose();
  return record;
}

describe("field action log", () => {
  it("logs grab and stack with the field tick and sim time, plus drive start/stop from the commands", async () => {
    const record = await scriptedRun("cap-1");
    const actions = record.events.filter((e) => e.kind === "action");
    // Straight drive (0.3, 0.3): drive-start, no turn; the release step sends (0, 0): drive-stop, then the stack.
    expect(actions.map((a) => [a.action, a.target])).toEqual([["grab", "loadPin"], ["drive-start", undefined], ["drive-stop", undefined], ["stack", "goal.red2.alliance"]]);
    // The grab happened in the 25th step (index 24): end of step = 25 × (1/240 s) = 104.17 ms.
    expect(actions[0]!.t_ms).toBeCloseTo((25 * 1000) / 240, 9);
  });
});

describe("run capture", () => {
  it("is deterministic: the same inputs give an identical record", async () => {
    const a = await scriptedRun("cap-same");
    const b = await scriptedRun("cap-same");
    expect(b).toEqual(a);
    expect(loadRunRecord(JSON.parse(JSON.stringify(a)))).toEqual(a);
    // Manual split, then the automatic "first-score" split when red first scores (at the stack).
    const stackTime = a.events.find((e) => e.kind === "action" && e.action === "stack")!.t_ms;
    expect(a.splits).toEqual([{ id: "split-1", label: "Halfway", t_ms: a.splits[0]!.t_ms }, { id: "first-score", label: "First points", t_ms: stackTime }]);
    // Score 0–0 at the start, then 5 red when the Pin is stacked (red upper half visible).
    expect(a.events.filter((e) => e.kind === "score").map((e) => e.kind === "score" && [e.red, e.blue])).toEqual([[0, 0], [5, 0]]);
    expect(a.score).toEqual({ red: 5, blue: 0 });
  });

  it("thins inputs to changes only, and keeps every change", () => {
    const recorder = new RunRecorder({ id: "thin", label: "", kind: "free", robot, seed: 0 });
    const samples = [0, 0, 1, 1, 1, 0, 1, 1, -0.5, -0.5];
    samples.forEach((left, i) => recorder.input(i * 10, { left, right: 0 }));
    const record = recorder.finish({ duration_ms: 100, completed: false, createdAt: "x" });
    const inputs = record.events.filter((e) => e.kind === "input");
    expect(inputs.map((e) => e.kind === "input" && [e.t_ms, e.control, e.value])).toEqual([
      [0, "left", 0],
      [0, "right", 0],
      [20, "left", 1],
      [50, "left", 0],
      [60, "left", 1],
      [80, "left", -0.5],
    ]);
    // Replaying the thinned events reproduces every sample.
    let value = 0;
    const replayed = samples.map((_, i) => {
      for (const e of inputs) if (e.kind === "input" && e.control === "left" && e.t_ms === i * 10) value = e.value;
      return value;
    });
    expect(replayed).toEqual(samples);
  });

  it("saves a stopped run as incomplete, numbers splits, and refuses time going backwards", () => {
    const recorder = new RunRecorder({ id: "stop", label: "Stopped", kind: "driving-skills", robot, seed: 0, team: { number: "1234A" } });
    recorder.phase(0, "driver");
    expect(recorder.split(500).id).toBe("split-1");
    expect(recorder.split(900)).toEqual({ id: "split-2", label: "Split 2", t_ms: 900 });
    expect(() => recorder.input(100, { left: 1 })).toThrow(/earlier/);
    const record = recorder.finish({ duration_ms: 1200, completed: false, createdAt: "2026-11-30T12:00:00.000Z" });
    expect(record).toMatchObject({ completed: false, duration_ms: 1200, team: { number: "1234A" }, kind: "driving-skills" });
    expect(record.score).toBeUndefined();
    expect(() => recorder.phase(1300, "x")).toThrow(/already finished/);
  });

  it("hashText is a stable 8-digit FNV-1a fingerprint", () => {
    // FNV-1a 32-bit test vectors: "" → 811c9dc5, "a" → e40c292c.
    expect(hashText("")).toBe("811c9dc5");
    expect(hashText("a")).toBe("e40c292c");
  });

  it("adds phase splits after 0 ms without changing manual split numbering", () => {
    const recorder = new RunRecorder({ id: "ph", label: "", kind: "head-to-head", robot, seed: 0 });
    recorder.phase(0, "autonomous");
    recorder.split(5000);
    recorder.phase(15000, "driver", { label: "Driver Control starts" });
    recorder.split(20000);
    recorder.phase(120000, "scoring", { split: false });
    const record = recorder.finish({ duration_ms: 120000, completed: true, createdAt: "x" });
    expect(record.splits.map((s) => [s.id, s.label, s.t_ms])).toEqual([
      ["split-1", "Split 1", 5000],
      ["phase-driver", "Driver Control starts", 15000],
      ["split-2", "Split 2", 20000],
    ]);
  });

  it("refuses a split id twice, and only the own Alliance's first increase adds first-score", () => {
    const recorder = new RunRecorder({ id: "fs", label: "", kind: "free", robot, seed: 0, alliance: "red" });
    recorder.mark(10, "x", "X");
    expect(() => recorder.mark(20, "x", "X")).toThrow(/already/);
    recorder.score(10, 6, 6); // starting score is the reference
    recorder.score(100, 6, 9); // blue scores: no split
    recorder.score(200, 8, 9); // red goes up: first-score
    recorder.score(300, 10, 9); // later increases: no second split
    expect(recorder.splits.map((s) => [s.id, s.t_ms])).toEqual([["x", 10], ["first-score", 200]]);
  });

  it("derives drive-start, turn and drive-stop with the stated thresholds", () => {
    const recorder = new RunRecorder({ id: "dr", label: "", kind: "free", robot, seed: 0 });
    // (left, right): stopped, below threshold, straight, curve (|l − r| = 0.4 > 0.2), spin, straight, stop.
    const commands: [number, number][] = [[0, 0], [0.04, 0.04], [1, 1], [1, 0.6], [1, -1], [1, 1], [0, 0]];
    commands.forEach(([l, r], i) => recorder.drive(i * 100, l, r));
    const record = recorder.finish({ duration_ms: 700, completed: false, createdAt: "x" });
    expect(record.events.map((e) => e.kind === "action" && [e.t_ms, e.action])).toEqual([
      [200, "drive-start"],
      [300, "turn"],
      [600, "drive-stop"],
    ]);
  });
});

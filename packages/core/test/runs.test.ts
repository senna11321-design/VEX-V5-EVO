import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import runSchema from "../../../docs/schemas/run-record.schema.json";
import comparisonSchema from "../../../docs/schemas/run-comparison.schema.json";
import {
  chooseBaseline,
  compareRuns,
  csvField,
  diffActions,
  fastestRun,
  finishSplitId,
  frankensplit,
  loadRunRecord,
  previousRun,
  rankRuns,
  runComparisonCsv,
  segmentOrder,
  type RunEvent,
  type RunRecord,
} from "../src/index.js";

/**
 * Hand-built fixture: three driving-skills runs of the same robot with two
 * named splits ("leave" and "stack").
 *
 *            leave    stack    finish   | segments: leave / stack / finish
 *   run-a     4000    21000    60000    |   4000 / 17000 / 39000   complete
 *   run-b     4500    19000    58500    |   4500 / 14500 / 39500   complete (fastest)
 *   run-c     3800       —       —      |   3800 /   —   /   —     incomplete, stopped at 30000
 */
function run(id: string, createdAt: string, duration_ms: number, completed: boolean, splits: [string, number][], events: RunEvent[]): RunRecord {
  return {
    schemaVersion: 1,
    documentType: "evo-run",
    id,
    label: `Run ${id}`,
    team: { number: "1234A" },
    robot: { assemblyId: "user.robot", assemblyName: "Clawbot", hash: "h1" },
    kind: "driving-skills",
    createdAt,
    seed: 7,
    duration_ms,
    completed,
    splits: splits.map(([splitId, t_ms]) => ({ id: splitId, label: splitId === "leave" ? "Leave start" : "First stack", t_ms })),
    events,
  };
}

const runA = run("run-a", "2026-11-01T10:00:00.000Z", 60000, true, [["leave", 4000], ["stack", 21000]], [
  { t_ms: 0, kind: "phase", phase: "driver" },
  { t_ms: 2000, kind: "action", action: "grab", target: "goal-1" },
  { t_ms: 20500, kind: "action", action: "stack", target: "goal-1" },
  { t_ms: 21000, kind: "score", red: 3, blue: 0 },
  { t_ms: 25000, kind: "action", action: "grab", target: "goal-2" },
  { t_ms: 40000, kind: "action", action: "toggle" },
]);
const runB = run("run-b", "2026-11-01T10:05:00.000Z", 58500, true, [["leave", 4500], ["stack", 19000]], [
  { t_ms: 0, kind: "phase", phase: "driver" },
  { t_ms: 2400, kind: "action", action: "grab", target: "goal-1" },
  { t_ms: 18800, kind: "action", action: "stack", target: "goal-1" },
  { t_ms: 19000, kind: "score", red: 3, blue: 0 },
  { t_ms: 41000, kind: "action", action: "toggle" },
  { t_ms: 50000, kind: "action", action: "toggle" },
  { t_ms: 50000, kind: "score", red: 8, blue: 0 },
]);
const runC = run("run-c", "2026-11-01T10:10:00.000Z", 30000, false, [["leave", 3800]], [
  { t_ms: 0, kind: "phase", phase: "driver" },
  { t_ms: 10000, kind: "score", red: 1, blue: 0 },
]);
const fixture = [runA, runB, runC];

describe("run records", () => {
  it("validates against the JSON schema (Ajv 2020 strict) and survives a JSON round trip", () => {
    const validate = new Ajv2020({ strict: true }).compile(runSchema);
    for (const record of fixture) {
      expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
      expect(loadRunRecord(JSON.parse(JSON.stringify(record)))).toEqual(record);
    }
    expect(validate({ ...runA, label: undefined, extra: 1 })).toBe(false);
  });

  it("rejects unsorted events, unordered or reserved splits and newer versions", () => {
    const swapped = [runA.events[2]!, runA.events[1]!];
    expect(() => loadRunRecord({ ...runA, events: swapped })).toThrow(/sorted by t_ms/);
    expect(() => loadRunRecord({ ...runA, splits: [...runA.splits].reverse() })).toThrow(/time order/);
    expect(() => loadRunRecord({ ...runA, splits: [{ id: finishSplitId, label: "x", t_ms: 1 }] })).toThrow(/reserved/);
    expect(() => loadRunRecord({ ...runA, splits: [{ id: "late", label: "x", t_ms: 70000 }] })).toThrow(/after the end/);
    expect(() => loadRunRecord({ ...runA, schemaVersion: 2 })).toThrow(/newer than supported/);
  });
});

describe("delta maths on the 3-run fixture", () => {
  const comparison = compareRuns(fixture, "run-b", "fastest");
  const row = (segmentId: string, runId: string) => comparison.segments.find((s) => s.id === segmentId)!.perRun.find((r) => r.runId === runId)!;

  it("picks run-b as fastest complete run; incomplete run-c is never ranked", () => {
    expect(fastestRun(fixture)).toEqual({ run: runB, tied: false });
    expect(rankRuns(fixture).map((r) => r.id)).toEqual(["run-b", "run-a"]);
    expect(comparison.runs.map((r) => r.rank)).toEqual([2, 1, null]);
    // Even though run-c lasted only 30000 ms, it cannot be "fastest".
    expect(fastestRun([runC])).toBeUndefined();
  });

  it("total Δ: run-a − run-b = 60000 − 58500 = +1500 ms = +1500/58500 × 100 = +2.564 %", () => {
    const a = comparison.totals.find((t) => t.runId === "run-a")!;
    expect(a.status).toBe("ok");
    expect(a.delta_ms).toBe(1500);
    expect(a.delta_pct).toBeCloseTo(2.5641, 4);
    expect(comparison.totals.find((t) => t.runId === "run-b")!.delta_ms).toBe(0);
  });

  it("incomplete run: no time Δ, score compared at the shorter run's end (30000 ms): c 1–0, b 3–0", () => {
    const c = comparison.totals.find((t) => t.runId === "run-c")!;
    expect(c).toEqual({
      runId: "run-c",
      status: "run-incomplete",
      delta_ms: null,
      delta_pct: null,
      scoreAtEqualTime: { t_ms: 30000, run: { red: 1, blue: 0 }, baseline: { red: 3, blue: 0 } },
    });
  });

  it("segments are aligned by split id; per-segment Δ against run-b", () => {
    expect(comparison.segments.map((s) => [s.id, s.fromId])).toEqual([["leave", null], ["stack", "leave"], [finishSplitId, "stack"]]);
    // leave: a 4000 − b 4500 = −500; c 3800 − 4500 = −700
    expect(row("leave", "run-a").delta_ms).toBe(-500);
    expect(row("leave", "run-c").delta_ms).toBe(-700);
    // stack: a (21000 − 4000 = 17000) − b (19000 − 4500 = 14500) = +2500; split Δ 21000 − 19000 = +2000
    expect(row("stack", "run-a")).toMatchObject({ segment_ms: 17000, delta_ms: 2500, splitDelta_ms: 2000 });
    // finish: a (60000 − 21000 = 39000) − b (58500 − 19000 = 39500) = −500
    expect(row(finishSplitId, "run-a").delta_ms).toBe(-500);
  });

  it("a missing split is 'not reached', never zero", () => {
    expect(row("stack", "run-c")).toEqual({ runId: "run-c", status: "not-reached", split_ms: null, segment_ms: null, delta_ms: null, splitDelta_ms: null });
    expect(row(finishSplitId, "run-c").status).toBe("not-reached");
  });

  it("best segments and frankensplit: 3800 (c) + 14500 (b) + 39000 (a) = 57300 ≤ 58500, saving 1200 ms", () => {
    expect(comparison.segments.map((s) => [s.best_ms, s.bestRunIds])).toEqual([[3800, ["run-c"]], [14500, ["run-b"]], [39000, ["run-a"]]]);
    expect(comparison.frankensplit).toEqual({ sumOfBest_ms: 57300, missingSegmentIds: [], bestRunId: "run-b", best_ms: 58500, possibleSaving_ms: 1200 });
    expect(comparison.frankensplit.sumOfBest_ms!).toBeLessThanOrEqual(comparison.frankensplit.best_ms!);
  });

  it("action timing: k-th (action, target) matched; unmatched listed", () => {
    const diff = comparison.actions.find((d) => d.runId === "run-a")!;
    expect(diff.matched).toEqual([
      { action: "grab", target: "goal-1", occurrence: 1, run_ms: 2000, baseline_ms: 2400, delta_ms: -400 },
      { action: "stack", target: "goal-1", occurrence: 1, run_ms: 20500, baseline_ms: 18800, delta_ms: 1700 },
      { action: "toggle", target: null, occurrence: 1, run_ms: 40000, baseline_ms: 41000, delta_ms: -1000 },
    ]);
    expect(diff.onlyInRun).toEqual([{ action: "grab", target: "goal-2", occurrence: 1, t_ms: 25000 }]);
    expect(diff.onlyInBaseline).toEqual([{ action: "toggle", target: null, occurrence: 2, t_ms: 50000 }]);
    expect(comparison.actions.map((d) => d.runId)).toEqual(["run-a", "run-c"]);
  });

  it("the exported comparison validates against run-comparison.schema.json", () => {
    const validate = new Ajv2020({ strict: true, allowUnionTypes: true }).compile(comparisonSchema);
    expect(validate(JSON.parse(JSON.stringify(comparison))), JSON.stringify(validate.errors)).toBe(true);
  });
});

describe("delta edge cases", () => {
  it("equal runs have Δ = 0 everywhere", () => {
    const twin = { ...runA, id: "run-a2", createdAt: "2026-11-01T11:00:00.000Z" };
    const c = compareRuns([runA, twin], "run-a");
    expect(c.totals.map((t) => t.delta_ms)).toEqual([0, 0]);
    expect(c.segments.flatMap((s) => s.perRun.map((r) => r.delta_ms))).toEqual([0, 0, 0, 0, 0, 0]);
    expect(c.actions[0]!.matched.every((m) => m.delta_ms === 0)).toBe(true);
    expect(c.actions[0]!.onlyInRun).toEqual([]);
  });

  it("a single run compares with itself and its frankensplit equals its time", () => {
    const c = compareRuns([runA], "run-a");
    expect(c.totals[0]!.delta_ms).toBe(0);
    expect(c.frankensplit).toMatchObject({ sumOfBest_ms: 60000, possibleSaving_ms: 0 });
    expect(c.actions).toEqual([]);
  });

  it("a tie for fastest is flagged and broken by earlier createdAt", () => {
    const tie = { ...runB, id: "run-b0", createdAt: "2026-11-01T09:00:00.000Z" };
    expect(fastestRun([runB, tie])).toEqual({ run: tie, tied: true });
    expect(chooseBaseline([runB, tie], { mode: "fastest" })).toBe(tie);
  });

  it("baselines: pinned, previous of the same kind and robot, none when there is no answer", () => {
    expect(chooseBaseline(fixture, { mode: "pinned", runId: "run-a" })).toBe(runA);
    expect(previousRun(fixture, runC)).toBe(runB);
    expect(previousRun(fixture, runA)).toBeUndefined();
    const otherRobot = { ...runB, id: "run-x", robot: { ...runB.robot, assemblyId: "other" } };
    expect(previousRun([runA, otherRobot, runC], runC)).toBe(runA);
    expect(chooseBaseline(fixture, { mode: "previous", currentId: "run-c" })).toBe(runB);
    expect(chooseBaseline([runC], { mode: "fastest" })).toBeUndefined();
    expect(() => compareRuns(fixture, "missing")).toThrow(/not among/);
  });

  it("a split reached without the one before it has a split time but no segment time", () => {
    const skipped = run("run-d", "2026-11-01T10:20:00.000Z", 59000, true, [["stack", 20000]], []);
    const c = compareRuns([runA, skipped], "run-a");
    const stack = c.segments.find((s) => s.id === "stack")!.perRun.find((r) => r.runId === "run-d")!;
    expect(stack).toEqual({ runId: "run-d", status: "not-reached", split_ms: 20000, segment_ms: null, delta_ms: null, splitDelta_ms: -1000 });
  });

  it("split order merges new ids after the run's previous split", () => {
    const extra = run("run-e", "2026-11-01T10:30:00.000Z", 1, false, [["leave", 0], ["mid", 0], ["stack", 1]], []);
    expect(segmentOrder([runA, extra]).map((s) => s.id)).toEqual(["leave", "mid", "stack", finishSplitId]);
  });

  it("frankensplit reports segments no run reached", () => {
    expect(frankensplit([runC])).toMatchObject({ sumOfBest_ms: 3800, missingSegmentIds: [], bestRunId: null, possibleSaving_ms: null });
  });

  it("repeated actions match by occurrence: 3 grabs vs 2 grabs", () => {
    const grab = (t_ms: number): RunEvent => ({ t_ms, kind: "action", action: "grab", target: "ring" });
    const a = run("ra", "2026-11-01T10:00:00.000Z", 100, true, [], [grab(10), grab(30), grab(50)]);
    const b = run("rb", "2026-11-01T10:01:00.000Z", 100, true, [], [grab(15), grab(25)]);
    const diff = diffActions(a, b);
    expect(diff.matched.map((m) => [m.occurrence, m.delta_ms])).toEqual([[1, -5], [2, 5]]);
    expect(diff.onlyInRun).toEqual([{ action: "grab", target: "ring", occurrence: 3, t_ms: 50 }]);
    expect(diff.onlyInBaseline).toEqual([]);
  });
});

describe("CSV export", () => {
  it("escapes commas, quotes and line breaks (RFC 4180)", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField("a,b")).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("two\nlines")).toBe('"two\nlines"');
    expect(csvField(null)).toBe("");
    expect(csvField(-500)).toBe("-500");
  });

  it("writes one row per run per segment and one per action, CRLF line ends", () => {
    const tricky = { ...runA, label: 'Fast, "clean" run' };
    const csv = runComparisonCsv(compareRuns([tricky, runB, runC], "run-b"));
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe("section,run_id,run_label,baseline_id,item,label,occurrence,run_ms,baseline_ms,delta_ms,status");
    // 3 segments × 3 runs + run-a actions (3 matched, 1 only-in-run, 1 only-in-baseline) + run-c actions (0 matched, 0 only-in-run, 4 only-in-baseline: grab, stack, toggle ×2)
    expect(lines).toHaveLength(1 + 9 + 5 + 4);
    expect(lines).toContain('segment,run-a,"Fast, ""clean"" run",run-b,stack,First stack,,17000,14500,2500,ok');
    expect(lines).toContain("segment,run-c,Run run-c,run-b,stack,First stack,,,14500,,not-reached");
    expect(lines).toContain('action,run-a,"Fast, ""clean"" run",run-b,grab,grab goal-1,1,2000,2400,-400,matched');
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});

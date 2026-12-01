import { describe, expect, it } from "vitest";
import {
  createMatch,
  driveSpecFromAssembly,
  FieldRunCapture,
  loadRunRecord,
  OverrideFieldSim,
  sampleRobot,
  scoreSampleSteps,
  startMatch,
  stepMatch,
  V5Bridge,
  type MatchState,
  type PortMap,
  type RunRecord,
} from "../src/index.js";

const spec = driveSpecFromAssembly(sampleRobot());
const ports: PortMap = {
  1: { kind: "motor", instance: "motor-front-left", reversed: true },
  2: { kind: "motor", instance: "motor-back-left", reversed: true },
  3: { kind: "motor", instance: "motor-front-right" },
  4: { kind: "motor", instance: "motor-back-right" },
};
const options = (id: string) => ({ id, label: "Program", kind: "program" as const, robot: { assemblyId: "sample", assemblyName: "Sample", hash: "h" }, seed: 0, robotId: "r", alliance: "red" as const });

/**
 * A "program" written against the bridge (what V5 Python calls): drive
 * forward for 1 s, then stop and wait 0.5 s. `buttonAt` presses controller
 * button A from that step on, to exercise input capture.
 */
async function programRun(id: string, buttonAt = 120): Promise<RunRecord> {
  const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
  let steps = 0;
  const capture = new FieldRunCapture(field, options(id), "free");
  const bridge = new V5Bridge(field, "r", ports, {
    controller: () => ({ axes: [0, 0, 0, 0], buttons: new Set(steps >= buttonAt ? ["A"] : []) }),
    afterStep: () => {
      steps += 1;
      capture.afterStep({ A: steps >= buttonAt ? 1 : 0 });
    },
  });
  for (const port of [1, 2, 3, 4]) bridge.spin(port, 50);
  bridge.waitMs(1000);
  for (const port of [1, 2, 3, 4]) bridge.stop(port);
  bridge.waitMs(500);
  const record = capture.finish({ completed: true, createdAt: "2026-12-01T10:00:00.000Z" });
  field.dispose();
  return record;
}

describe("capture of a program run (code page)", () => {
  it("is deterministic: the same program gives an identical record", async () => {
    const a = await programRun("same");
    const b = await programRun("same");
    expect(b).toEqual(a);
    expect(loadRunRecord(JSON.parse(JSON.stringify(a)))).toEqual(a);
    // 1 s + 0.5 s of waits = 360 steps of 1/240 s.
    expect(a.duration_ms).toBeCloseTo(1500, 9);
    expect(a.completed).toBe(true);
  });

  it("records each input change once, at the step it was seen", async () => {
    const record = await programRun("inputs", 120);
    const inputs = record.events.filter((e) => e.kind === "input");
    // Step 1 ends at 1/240 s (A = 0); step 120 ends at 120/240 s = 500 ms (A = 1).
    expect(inputs.map((e) => e.kind === "input" && [e.control, e.value, Math.round(e.t_ms * 1000) / 1000])).toEqual([["A", 0, 4.167], ["A", 1, 500]]);
  });

  it("samples the score at 0 ms and then every 24 steps, keeping only changes", async () => {
    expect(scoreSampleSteps).toBe(24);
    const record = await programRun("score");
    // Empty field, nothing scored: one 0–0 event at the start, no repeats.
    expect(record.events.filter((e) => e.kind === "score").map((e) => e.t_ms)).toEqual([0]);
  });

  it("in a match: splits at Driver Control, stops the run clock when the match clock runs out, and a stopped run is incomplete", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
    let match: MatchState = startMatch(createMatch("headToHead"));
    const capture = new FieldRunCapture(field, { ...options("m"), kind: "head-to-head" }, match.phase);
    const bridge = new V5Bridge(field, "r", ports, {
      controller: () => ({ axes: [0, 0, 0, 0], buttons: new Set() }),
      afterStep: () => {
        match = stepMatch(match, field.step_s).state;
        capture.afterStep({}, match.phase);
      },
    });
    bridge.waitMs(20000);
    expect(capture.ended).toBe(false);
    const stopped = capture.finish({ completed: capture.ended, createdAt: "x" });
    // Autonomous is 15 s = 3600 steps; the run was stopped at 20 s.
    expect(stopped.splits).toEqual([{ id: "phase-driver", label: "Driver Control starts", t_ms: expect.closeTo(15000, 6) }]);
    expect(stopped).toMatchObject({ completed: false });
    expect(stopped.duration_ms).toBeCloseTo(20000, 6);
    field.dispose();
  });

  it("ends a full match at 120 s (15 + 105), not after the settling delay", async () => {
    const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
    let match: MatchState = startMatch(createMatch("headToHead"));
    const capture = new FieldRunCapture(field, { ...options("full"), kind: "head-to-head" }, match.phase);
    const bridge = new V5Bridge(field, "r", ports, {
      controller: () => ({ axes: [0, 0, 0, 0], buttons: new Set() }),
      afterStep: () => {
        match = stepMatch(match, field.step_s).state;
        capture.afterStep({}, match.phase);
      },
    });
    bridge.waitMs(122000);
    expect(capture.ended).toBe(true);
    const record = capture.finish({ completed: capture.ended, createdAt: "x", score: { red: 6, blue: 6 } });
    expect(record.duration_ms).toBeCloseTo(120000, 6);
    expect(record.events.filter((e) => e.kind === "phase").map((e) => e.kind === "phase" && e.phase)).toEqual(["autonomous", "driver", "scoring"]);
    expect(record.score).toEqual({ red: 6, blue: 6 });
    field.dispose();
  }, 120000);
});

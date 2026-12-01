import { describe, expect, it } from "vitest";
import { judgeTrials, MONTE_CARLO, variations, wilsonInterval } from "../src/index.js";

const nominal = { x_m: 0.35, y_m: 0.9, heading_rad: 0 };

describe("Monte Carlo tester maths", () => {
  it("Wilson 95 % interval, worked: 10 of 20", () => {
    // p = 0.5, z² = 3.8416, n = 20: denom = 1 + 3.8416/20 = 1.19208.
    // centre = (0.5 + 3.8416/40) / 1.19208 = 0.59604 / 1.19208 = 0.5.
    // half = 1.96 × √(0.25/20 + 3.8416/1600) / 1.19208 = 1.96 × √0.0149010 / 1.19208 = 0.20070.
    const { low, high } = wilsonInterval(10, 20);
    expect(low).toBeCloseTo(0.2993, 4);
    expect(high).toBeCloseTo(0.7007, 4);
  });

  it("Wilson at the edges stays inside 0–1 and is not zero-width (20/20, 0/20)", () => {
    // All successes: low = n / (n + z²) = 20 / 23.8416 = 0.8389.
    expect(wilsonInterval(20, 20).low).toBeCloseTo(0.8389, 4);
    expect(wilsonInterval(20, 20).high).toBe(1);
    expect(wilsonInterval(0, 20).high).toBeCloseTo(0.1611, 4);
  });

  it("variations: trial 0 is unvaried, the rest stay within the stated limits, and a seed repeats", () => {
    const v = variations(50, 7, [1, 2, 3], nominal);
    expect(v[0]!.start).toEqual(nominal);
    expect(v[0]!.motorGain).toEqual({ 1: 1, 2: 1, 3: 1 });
    for (const t of v.slice(1)) {
      expect(Math.abs(t.start.x_m - nominal.x_m)).toBeLessThanOrEqual(MONTE_CARLO.startJitter_m);
      expect(Math.abs((t.start.heading_rad * 180) / Math.PI)).toBeLessThanOrEqual(MONTE_CARLO.headingJitter_deg);
      for (const g of Object.values(t.motorGain)) expect(Math.abs(g - 1)).toBeLessThanOrEqual(MONTE_CARLO.motorGainJitter);
    }
    expect(new Set(v.map((t) => t.sensorSeed)).size).toBe(50);
    expect(variations(50, 7, [1, 2, 3], nominal)).toEqual(v);
    expect(variations(50, 8, [1, 2, 3], nominal)[1]).not.toEqual(v[1]);
  });

  it("judges against the unvaried run's end, and an error always fails", () => {
    const end = (dx_mm: number, dh_deg = 0) => ({ x_m: 1 + dx_mm / 1000, y_m: 1, heading_rad: (dh_deg * Math.PI) / 180 });
    const report = judgeTrials([
      { index: 0, end: end(0), score: 3 },
      { index: 1, end: end(30), score: 3 },
      { index: 2, end: end(60), score: 3 },
      { index: 3, end: end(0, 7), score: 3 },
      { index: 4, end: end(0), score: 3, error: "Line 4: NameError" },
    ], { kind: "nearNominal", tolerance_mm: 50, tolerance_deg: 5 });
    expect(report.trials.map((t) => t.success)).toEqual([true, true, false, false, false]);
    expect(report.successes).toBe(2);
    expect(report.rate).toBe(0.4);
    expect(report.trials[2]!.distance_mm).toBeCloseTo(60, 6);
    expect(judgeTrials([{ index: 0, end: end(0), score: 2 }, { index: 1, end: end(0), score: 5 }], { kind: "score", atLeast: 3 }).successes).toBe(1);
  });
});

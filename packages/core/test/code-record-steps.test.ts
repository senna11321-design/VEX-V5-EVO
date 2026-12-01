import { describe, expect, it } from "vitest";
import { segmentSteps, type Recording, type RecordSample } from "../src/index.js";

/** A recording from a list of moves at the 20 ms grid: forward speed (m/s) and turn rate (rad/s, CCW) for a duration. */
function recording(moves: readonly { v: number; w: number; s: number }[]): Recording {
  const period = 20;
  const samples: RecordSample[] = [];
  let pose = { x_m: 1, y_m: 1, heading_rad: 0 };
  let t = 0;
  const push = () => samples.push({ t_ms: t, commands: {}, angles_deg: {}, pose: { ...pose }, controller: { axes: [], buttons: [] } });
  push();
  for (const move of moves) {
    for (let i = 0; i < Math.round((move.s * 1000) / period); i += 1) {
      const dt = period / 1000;
      pose = { x_m: pose.x_m + move.v * dt * Math.cos(pose.heading_rad), y_m: pose.y_m + move.v * dt * Math.sin(pose.heading_rad), heading_rad: pose.heading_rad + move.w * dt };
      t += period;
      push();
    }
  }
  return { period_ms: period, motors: [], samples };
}

const deg = Math.PI / 180;

describe("readable steps: tidying a turn_for overshoot", () => {
  it("drops the settle between an overshoot and its correction and joins the two turns", () => {
    // As recorded on x64 CI: 590 mm, right 94.7°, 8 mm settle, left 9.5° correction, 305 mm.
    const rec = recording([
      { v: 0.4, w: 0, s: 1.48 },
      { v: 0, w: -94.7 * deg / 0.4, s: 0.4 },
      { v: 0.057, w: 0, s: 0.14 },
      { v: 0, w: 9.5 * deg / 0.2, s: 0.2 },
      { v: 0.4, w: 0, s: 0.76 },
    ]);
    const steps = segmentSteps(rec, 250);
    expect(steps.map((s) => s.kind)).toEqual(["drive", "turn", "drive"]);
    const [a, b, c] = steps as unknown as [{ distance_mm: number }, { angle_deg: number }, { distance_mm: number }];
    expect(a.distance_mm).toBeCloseTo(592, -1);
    // Net turn: 94.7 − 9.5 = 85.2° clockwise.
    expect(b.angle_deg).toBeCloseTo(85.2, 0);
    expect(c.distance_mm).toBeCloseTo(304, -1);
  });

  it("keeps a real short drive (20 mm or more) between turns", () => {
    const rec = recording([
      { v: 0, w: -90 * deg / 0.4, s: 0.4 },
      { v: 0.2, w: 0, s: 0.2 },
      { v: 0, w: 90 * deg / 0.4, s: 0.4 },
    ]);
    expect(segmentSteps(rec, 250).map((s) => s.kind)).toEqual(["turn", "drive", "turn"]);
  });
});

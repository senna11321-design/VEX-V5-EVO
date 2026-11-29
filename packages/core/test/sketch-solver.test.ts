import { describe, expect, it } from "vitest";
import { rectangleSketch, solveSketch, type Sketch } from "../src/index.js";

const point = (sketch: Sketch, id: string) => {
  const entity = sketch.entities.find((candidate) => candidate.id === id);
  if (entity?.type !== "point") throw new Error(`missing point ${id}`);
  return entity;
};

function perturbed(): Sketch {
  // A 40 × 20 mm rectangle whose corners were dragged off by up to 3 mm.
  const base = rectangleSketch("r", "Rectangle", 0.04, 0.02);
  const offsets: Record<string, [number, number]> = { "r.p1": [0.001, -0.002], "r.p2": [0.003, 0.001], "r.p3": [-0.002, 0.002], "r.p4": [0.001, -0.001] };
  return {
    ...base,
    entities: base.entities.map((entity) => entity.type === "point" && offsets[entity.id]
      ? { ...entity, x_m: entity.x_m + offsets[entity.id]![0], y_m: entity.y_m + offsets[entity.id]![1] }
      : entity),
  };
}

describe("sketch constraint solver", () => {
  it("restores width and height and reports the 2 translational degrees of freedom", () => {
    // 8 coordinates − (4 horizontal/vertical + width + height) = 2 DOF.
    const result = solveSketch(perturbed());
    expect(result.state).toBe("under-constrained");
    expect(result.degreesOfFreedom).toBe(2);
    expect(result.maxResidual_m).toBeLessThan(1e-9);
    const p1 = point(result.sketch, "r.p1");
    const p2 = point(result.sketch, "r.p2");
    const p3 = point(result.sketch, "r.p3");
    expect(p2.x_m - p1.x_m).toBeCloseTo(0.04, 9);
    expect(p3.y_m - p2.y_m).toBeCloseTo(0.02, 9);
    expect(p2.y_m).toBeCloseTo(p1.y_m, 9);
  });

  it("is fully constrained once a corner is fixed, and keeps that corner in place", () => {
    const sketch = perturbed();
    const fixedSketch = { ...sketch, constraints: [...sketch.constraints, { id: "fix", type: "fixed" as const, point: "r.p1" }] };
    const result = solveSketch(fixedSketch);
    expect(result.state).toBe("fully-constrained");
    expect(result.degreesOfFreedom).toBe(0);
    expect(point(result.sketch, "r.p1")).toEqual(point(sketch, "r.p1"));
    expect(point(result.sketch, "r.p3").x_m - point(result.sketch, "r.p1").x_m).toBeCloseTo(0.04, 9);
  });

  it("flags conflicting dimensions as inconsistent and leaves the sketch unchanged", () => {
    const sketch = perturbed();
    const conflicting = { ...sketch, constraints: [...sketch.constraints, { id: "w2", type: "horizontalDistance" as const, a: "r.p4", b: "r.p3", value_m: 0.05 }] };
    const result = solveSketch(conflicting);
    expect(result.state).toBe("inconsistent");
    expect(result.message).toMatch(/Remove or change/);
    expect(result.sketch).toBe(conflicting);
  });

  it("flags a duplicate dimension as over-constrained (redundant) but still solves", () => {
    const sketch = perturbed();
    const duplicate = { ...sketch, constraints: [...sketch.constraints, { id: "w2", type: "horizontalDistance" as const, a: "r.p4", b: "r.p3", value_m: 0.04 }] };
    const result = solveSketch(duplicate);
    expect(result.state).toBe("over-constrained");
    expect(result.maxResidual_m).toBeLessThan(1e-9);
  });

  it("solves distance, radius, equal-length, and implicit arc-radius constraints", () => {
    const sketch: Sketch = {
      id: "s", name: "s", plane: "XY",
      entities: [
        { id: "c", type: "point", x_m: 0, y_m: 0 },
        { id: "a", type: "point", x_m: 0.011, y_m: 0 },
        { id: "b", type: "point", x_m: 0, y_m: 0.009 },
        { id: "arc", type: "arc", center: "c", start: "a", end: "b" },
        { id: "q", type: "point", x_m: 0.03, y_m: 0.001 },
        { id: "l1", type: "line", start: "a", end: "q" },
        { id: "l2", type: "line", start: "b", end: "q" },
        { id: "circle-center", type: "point", x_m: 0.05, y_m: 0.05 },
        { id: "circle", type: "circle", center: "circle-center", radius_m: 0.002 },
      ],
      constraints: [
        { id: "fix", type: "fixed", point: "c" },
        { id: "r", type: "radius", entity: "arc", value_m: 0.01 },
        { id: "eq", type: "equalLength", a: "l1", b: "l2" },
        { id: "d", type: "distance", a: "c", b: "q", value_m: 0.03 },
        { id: "rc", type: "radius", entity: "circle", value_m: 0.00225 },
      ],
    };
    const result = solveSketch(sketch);
    expect(result.maxResidual_m).toBeLessThan(1e-9);
    const s = result.sketch;
    const len = (u: string, v: string) => Math.hypot(point(s, u).x_m - point(s, v).x_m, point(s, u).y_m - point(s, v).y_m);
    expect(len("c", "a")).toBeCloseTo(0.01, 9);
    expect(len("c", "b")).toBeCloseTo(0.01, 9);
    expect(len("c", "q")).toBeCloseTo(0.03, 9);
    expect(len("a", "q")).toBeCloseTo(len("b", "q"), 9);
    const circle = s.entities.find((entity) => entity.id === "circle");
    expect(circle?.type === "circle" && circle.radius_m).toBeCloseTo(0.00225, 12);
  });

  it("holds a moved (pinned) point in place and moves the rest of the sketch", () => {
    // Moving p2 right by 3 mm on a 40 mm wide rectangle: width stays 40 mm,
    // so p1 and p4 follow; p2 stays exactly where it was dropped.
    const solved = solveSketch(perturbed()).sketch;
    const p2 = point(solved, "r.p2");
    const moved = { ...solved, entities: solved.entities.map((entity) => entity.id === "r.p2" && entity.type === "point" ? { ...entity, x_m: entity.x_m + 0.003 } : entity) };
    const result = solveSketch(moved, { pinned: ["r.p2"] });
    expect(point(result.sketch, "r.p2").x_m).toBeCloseTo(p2.x_m + 0.003, 12);
    expect(point(result.sketch, "r.p2").x_m - point(result.sketch, "r.p1").x_m).toBeCloseTo(0.04, 9);
    expect(result.degreesOfFreedom).toBe(2);
    // A fixed point cannot be dragged: the pinned solve conflicts, so the unpinned solve wins.
    const fixedSketch = { ...moved, constraints: [...moved.constraints, { id: "fix", type: "fixed" as const, point: "r.p1" }] };
    const fallback = solveSketch(fixedSketch, { pinned: ["r.p2"] });
    expect(fallback.state).toBe("fully-constrained");
    expect(point(fallback.sketch, "r.p2").x_m - point(fallback.sketch, "r.p1").x_m).toBeCloseTo(0.04, 9);
  });

  it("is deterministic: the same input gives bit-identical output", () => {
    expect(JSON.stringify(solveSketch(perturbed()))).toBe(JSON.stringify(solveSketch(perturbed())));
  });
});

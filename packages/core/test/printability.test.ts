import { beforeAll, describe, expect, it } from "vitest";
import {
  checkPartPrintability,
  createDefaultPartDesign,
  defaultPrintCheckOptions,
  fasteners,
  loadManifoldBackend,
  makeVexHalfInchPattern,
  rectangleSketch,
  type ManifoldBackend,
  type PartDesign,
} from "../src/index.js";

let backend: ManifoldBackend;
beforeAll(async () => {
  backend = await loadManifoldBackend();
});

const options = defaultPrintCheckOptions();
const report = (design: PartDesign, overrides: Partial<typeof options> = {}) =>
  checkPartPrintability(design, backend.buildMesh(design), { ...options, ...overrides });
const state = (design: PartDesign, id: string, overrides: Partial<typeof options> = {}) =>
  report(design, overrides).checks.find((check) => check.id === id)?.state;
const withFeatures = (...features: PartDesign["features"]): PartDesign => {
  const base = createDefaultPartDesign();
  return { ...base, features: [...base.features, ...features] };
};

describe("3D-print readiness checks", () => {
  it("uses the sourced #8-32 thread diameter: 0.164 in = 4.1656 mm", () => {
    expect(fasteners[0]!.threadMajorDiameter_m).toBeCloseTo(0.164 * 0.0254, 12);
  });

  it("wall thickness: a blind pocket that leaves a 1.0 mm floor warns against a 1.2 mm minimum", () => {
    // Default plate is 6.35 mm thick; a 5.35 mm deep pocket leaves 6.35 − 5.35 = 1.00 mm.
    const base = createDefaultPartDesign();
    const design: PartDesign = {
      ...base,
      sketches: [...base.sketches, rectangleSketch("pocket", "Pocket", 0.02, 0.02)],
      features: [...base.features, { id: "cut", name: "Pocket", type: "cut", sketchId: "pocket", depth: { kind: "blind", depth_m: 0.00535 } }],
    };
    expect(state(design, "minimum-wall-thickness")).toBe("warning");
    expect(report(design).checks[0]!.message).toMatch(/1\.00 mm/);
    expect(state(createDefaultPartDesign(), "minimum-wall-thickness")).toBe("pass");
  });

  it("minimum web: 12 mm holes on a 12.7 mm pitch leave a 0.70 mm web", () => {
    // web = pitch − diameter = 12.7 − 12.0 = 0.70 mm < 1.2 mm
    const design = withFeatures(makeVexHalfInchPattern("big", 2, 1, 0.012));
    expect(state(design, "minimum-web")).toBe("warning");
    expect(report(design).checks.find((check) => check.id === "minimum-web")!.message).toMatch(/0\.70 mm/);
    expect(state(withFeatures(makeVexHalfInchPattern("small", 2, 1, 0.0045)), "minimum-web")).toBe("pass");
  });

  it("overhang: a holed plate printed flat needs no supports, printed on its side it does", () => {
    // Flat: only vertical walls and horizontal faces; the bottom rests on the bed.
    // Side (Y up): the upper half of each horizontal hole faces downward.
    const design = withFeatures(makeVexHalfInchPattern("hp", 3, 1, 0.0045));
    expect(state(design, "overhang", { orientation: "flat" })).toBe("pass");
    expect(state(design, "overhang", { orientation: "side" })).toBe("warning");
  });

  it("screw clearance against the #8-32 data: too small, tight, and clear", () => {
    // thread 4.1656 mm, illustrative clearance 4.4958 mm
    expect(state(withFeatures(makeVexHalfInchPattern("a", 1, 1, 0.004)), "screw-clearance:a")).toBe("warning");
    expect(state(withFeatures(makeVexHalfInchPattern("b", 1, 1, 0.0043)), "screw-clearance:b")).toBe("warning");
    expect(state(withFeatures(makeVexHalfInchPattern("c", 1, 1, 0.0046)), "screw-clearance:c")).toBe("pass");
  });

  it("rejects invalid thresholds with a clear message", () => {
    expect(() => report(createDefaultPartDesign(), { maxOverhangAngle_rad: Math.PI })).toThrow(/between 0 and 90 degrees/);
  });
});

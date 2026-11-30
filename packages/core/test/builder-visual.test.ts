import { describe, expect, it } from "vitest";
import visuals from "../data/builder-visuals.json";
import {
  boundsOf,
  extrusionPoint,
  fastenerVisuals,
  findPart,
  holePitch_m,
  partGeometry,
  partLibrary,
  placeAssembly,
  sampleRobot,
  visualBounds,
  visualPart,
  type Box,
  type PartDefinition,
  type VisualExtrusion,
} from "../src/index.js";

/**
 * How far a detailed model may extend past the checked box, per family, with
 * the reason (docs/LIMITATIONS.md "Detailed part models").
 */
function allowance(part: PartDefinition): number {
  switch (part.family) {
    case "gear":
      // Tooth tips sit one module (d / N) outside the pitch circle the box uses.
      return part.diameter_m!.value / part.teeth!;
    case "standoff":
      // Hex corners: circumradius (w/2)/cos 30° versus the box half-width w/2.
      return part.width_m!.value / 2 / Math.cos(Math.PI / 6) - part.width_m!.value / 2;
    case "wheel":
      // Mecanum rollers tilt 45°, so their ends reach slightly past the rim radius and width.
      return 0.004;
    case "brain":
    case "battery":
    case "radio":
    case "motor":
      // Screen, label, port and cap decals stand half their depth proud of the faces.
      return visuals.electronics.faceDetailDepth_m / 2;
    default:
      return 1e-9;
  }
}

const faces = (box: Box) => [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z];

describe("detailed part models", () => {
  const drawn = partLibrary.filter((part) => part.family !== "screw" && part.family !== "nut");

  it.each(drawn.map((part) => [part.id, part] as const))("%s matches its checked box within the stated allowance", (_id, part) => {
    const model = visualPart(part)!;
    expect(model.extrusions.length).toBeGreaterThan(0);
    const box = boundsOf(partGeometry(part).boxes);
    const visual = visualBounds(model);
    const a = allowance(part);
    faces(visual).forEach((value, index) => expect(Math.abs(value - faces(box)[index]!)).toBeLessThanOrEqual(a + 1e-9));
  });

  it("cuts a real square hole at every hole the checks use (C-channel, angle, plates)", () => {
    for (const id of ["kit.1x2x1x25-steel-c-channels", "kit.2x2x25-steel-angles", "kit.15x30-base-plates", "kit.2x2x2x20-steel-u-channel"]) {
      const part = findPart(id)!;
      const model = visualPart(part)!;
      const checked = partGeometry(part).holes.filter((hole) => hole.kind === "square");
      const centres = model.extrusions.flatMap((e) => e.holes.map((hole) => {
        const mid = { x: hole.reduce((sum, p) => sum + p.x, 0) / hole.length, y: hole.reduce((sum, p) => sum + p.y, 0) / hole.length };
        return extrusionPoint(e, mid, e.depth / 2);
      }));
      expect(centres).toHaveLength(checked.length);
      for (const hole of checked) {
        expect(centres.some((c) => Math.hypot(c.x - hole.center.x, c.y - hole.center.y, c.z - hole.center.z) < 1e-9)).toBe(true);
      }
    }
  });

  it("draws a channel cut to 13 holes at 13 × 0.5 in long", () => {
    const part = findPart("kit.2x2x20-steel-angles")!;
    const bounds = visualBounds(visualPart(part, 13)!);
    // 13 holes × 12.7 mm pitch = 165.1 mm.
    expect(bounds.max.x - bounds.min.x).toBeCloseTo(13 * holePitch_m, 12);
    expect(visualPart(part, 13)!.key).not.toBe(visualPart(part)!.key);
  });

  it("gives a gear one tooth per tooth with tips one module outside the pitch circle", () => {
    const part = findPart("kit.60t-high-strength-gears")!;
    const outline = visualPart(part)!.extrusions[0]!.shape;
    // Four outline points per tooth (two root, two tip).
    expect(outline).toHaveLength(4 * 60);
    const d = part.diameter_m!.value;
    // Hand calculation: module m = d / N; tip radius = d/2 + m; root radius = d/2 − 1.25 m.
    const m = d / 60;
    const radii = outline.map((p) => Math.hypot(p.x, p.y));
    expect(Math.max(...radii)).toBeCloseTo(d / 2 + m, 12);
    expect(Math.min(...radii)).toBeCloseTo(d / 2 - visuals.gear.dedendumFactor * m, 12);
  });

  it("sets mecanum rollers at 45° to the wheel axis and omni rollers square to it", () => {
    const axisOf = (e: VisualExtrusion) => {
      const n = { x: e.u.y * e.v.z - e.u.z * e.v.y, y: e.u.z * e.v.x - e.u.x * e.v.z, z: e.u.x * e.v.y - e.u.y * e.v.x };
      return n;
    };
    const mecanum = visualPart(findPart("kit.4in-mecanum-wheels")!)!.extrusions.filter((e) => e.material === "roller");
    expect(mecanum).toHaveLength(visuals.wheel.mecanumRollerCount);
    mecanum.forEach((e) => expect(Math.abs(axisOf(e).y)).toBeCloseTo(Math.SQRT1_2, 12));
    const omni = visualPart(findPart("kit.4in-omni-directional-wheels")!)!.extrusions.filter((e) => e.material === "roller");
    expect(omni.length).toBeGreaterThanOrEqual(12);
    omni.forEach((e) => expect(Math.abs(axisOf(e).y)).toBeLessThan(1e-12));
  });

  it("draws one screw head and shank per fastener, with nuts only on through-bolted joints", () => {
    const robot = sampleRobot();
    const placed = placeAssembly(robot);
    const parts = fastenerVisuals(robot, placed);
    const heads = parts.filter((e) => e.depth === visuals.screw.headHeight_m);
    expect(heads).toHaveLength(robot.fasteners.length);
    const nuts = robot.fasteners.filter((f) => f.nutPartId !== undefined).length;
    // Keps nuts are drawn as a hex plus a washer disc.
    const kepsNuts = robot.fasteners.filter((f) => f.nutPartId?.includes("keps")).length;
    expect(parts).toHaveLength(2 * robot.fasteners.length + nuts + kepsNuts);
    // The first screw's head sits on the outer face of its first hole.
    const fastener = robot.fasteners[0]!;
    const hole = placed.find((item) => item.instance.id === fastener.holes[0]!.instance)!.worldHoles.get(fastener.holes[0]!.hole)!;
    const head = heads[0]!;
    const centre = head.origin;
    const along = (centre.x - hole.center.x) * hole.axis.x + (centre.y - hole.center.y) * hole.axis.y + (centre.z - hole.center.z) * hole.axis.z;
    expect(Math.abs(along)).toBeCloseTo(hole.depth_m / 2, 12);
  });
});

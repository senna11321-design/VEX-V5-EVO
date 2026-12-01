import visuals from "../../data/builder-visuals.json";
import type { Vector3 } from "../physics/types.js";
import type { PlacedInstance, RobotAssembly } from "./assembly.js";
import { findPart, holePitch_m, holeSize_m, partGeometry, type Box, type PartDefinition } from "./library.js";

/**
 * Detailed appearance models for the builder's 3D view.
 *
 * Every part is described as flat outlines (with holes) extruded along a
 * direction, in part-local metres, so a renderer only needs one primitive.
 * Shapes come from our own part data (data/parts) and appearance values
 * (data/builder-visuals.json); no vendor CAD is used.
 *
 * APPROXIMATION: These models are for appearance only (Description). Mass,
 * interference, hole alignment, rule checks and physics keep using the box
 * geometry from `partGeometry` (Reason: one tested geometry source for
 * checks). Small visual features (gear tooth tips, wheel rollers, screw
 * heads) may extend up to a few millimetres beyond the checked boxes
 * (Impact); docs/LIMITATIONS.md "Detailed part models".
 */

export interface VisualPoint {
  readonly x: number;
  readonly y: number;
}

export type VisualMaterial = keyof typeof visuals.materials;

/**
 * A closed outline with holes, extruded `depth` metres along n = u × v from
 * `origin`. A 2D point (s, t) maps to origin + s·u + t·v.
 */
export interface VisualExtrusion {
  readonly shape: readonly VisualPoint[];
  readonly holes: readonly (readonly VisualPoint[])[];
  readonly depth: number;
  readonly origin: Vector3;
  readonly u: Vector3;
  readonly v: Vector3;
  readonly material: VisualMaterial;
}

export interface VisualModel {
  /** Cache key: models with the same key are identical. */
  readonly key: string;
  readonly extrusions: readonly VisualExtrusion[];
}

export const visualMaterials = visuals.materials;

// ---------- small vector and outline helpers ----------

const v3 = (x: number, y: number, z: number): Vector3 => ({ x, y, z });
const X = v3(1, 0, 0);
const Y = v3(0, 1, 0);
const Z = v3(0, 0, 1);
const add = (a: Vector3, b: Vector3): Vector3 => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a: Vector3, k: number): Vector3 => v3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vector3, b: Vector3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vector3, b: Vector3): Vector3 => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const normalize = (a: Vector3): Vector3 => scale(a, 1 / Math.hypot(a.x, a.y, a.z));

const CIRCLE_SEGMENTS = 32;

function rect(x0: number, y0: number, x1: number, y1: number): VisualPoint[] {
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

function circle(cx: number, cy: number, r: number, segments = CIRCLE_SEGMENTS, phase = 0): VisualPoint[] {
  return Array.from({ length: segments }, (_, i) => {
    const a = phase + (2 * Math.PI * i) / segments;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}

function roundedRect(x0: number, y0: number, x1: number, y1: number, radius: number, segments = 4): VisualPoint[] {
  const r = Math.max(0, Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2));
  if (r === 0) return rect(x0, y0, x1, y1);
  const corners: [number, number, number][] = [[x1 - r, y0 + r, -Math.PI / 2], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, Math.PI / 2], [x0 + r, y0 + r, Math.PI]];
  return corners.flatMap(([cx, cy, start]) => Array.from({ length: segments + 1 }, (_, i) => {
    const a = start + (Math.PI / 2) * (i / segments);
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  }));
}

const squareAt = (cx: number, cy: number, side: number): VisualPoint[] => rect(cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2);

/** Frame whose extrusion direction u × v equals `normal`. */
function frameFor(normal: Vector3): { u: Vector3; v: Vector3 } {
  const n = normalize(normal);
  const helper = Math.abs(n.x) < 0.9 ? X : Y;
  const u = normalize(cross(helper, n));
  return { u, v: cross(n, u) };
}

/** Disc-like extrusion on the part's Y axis spanning y ∈ [y0, y1]; 2D (s, t) = (x, z). */
function onY(shape: VisualPoint[], holes: VisualPoint[][], y0: number, y1: number, material: VisualMaterial): VisualExtrusion {
  // X × Z = −Y, so start at y1 and extrude towards y0.
  return { shape, holes, depth: y1 - y0, origin: v3(0, y1, 0), u: X, v: Z, material };
}

// ---------- per-family models ----------

const shaftSocket = () => {
  const shaft = findPart("kit.2in-shafts");
  return (shaft?.width_m?.value ?? holeSize_m) + visuals.shaft.socketClearance_m;
};

function structure(part: PartDefinition, cut?: number): VisualExtrusion[] {
  const geometry = partGeometry(part, cut);
  const p = holePitch_m;
  const t = part.thickness_m!.value;
  const material: VisualMaterial = part.material === "aluminum" ? "aluminum" : "steel";
  const length = (cut ?? part.lengthHoles!) * p;
  const squareHoles = (axis: "z" | "y", y0: number) => geometry.holes
    .filter((hole) => hole.kind === "square" && (axis === "z" ? hole.axis.z !== 0 : hole.axis.y !== 0 && Math.abs(hole.center.y - (y0 + t / 2)) < t))
    .map((hole) => squareAt(hole.center.x, axis === "z" ? hole.center.y : hole.center.z, holeSize_m));
  const out: VisualExtrusion[] = [];
  if (part.family === "plate") {
    const W = part.widthHoles! * p;
    out.push({ shape: rect(0, 0, length, W), holes: squareHoles("z", 0), depth: t, origin: v3(0, 0, 0), u: X, v: Y, material });
    if (part.lipHeight_m !== undefined) {
      const lip = part.lipHeight_m.value;
      for (const y1 of [t, W]) out.push({ shape: rect(0, 0, length, lip), holes: [], depth: t, origin: v3(0, y1, 0), u: X, v: Z, material });
    }
    return out;
  }
  const profile = part.profileHoles!;
  const [first, web, second] = part.family === "channel" ? [profile[0]!, profile[1]!, profile[2]!] : [profile[1]!, profile[0]!, 0];
  const W = web * p;
  out.push({ shape: rect(0, 0, length, W), holes: squareHoles("z", 0), depth: t, origin: v3(0, 0, 0), u: X, v: Y, material });
  const flange = (count: number, y0: number) => {
    if (count > 0) out.push({ shape: rect(0, 0, length, count * p), holes: squareHoles("y", y0), depth: t, origin: v3(0, y0 + t, 0), u: X, v: Z, material });
  };
  flange(first, 0);
  flange(second, W - t);
  return out;
}

function prismOnZ(part: PartDefinition): VisualExtrusion[] {
  const L = part.length_m!.value;
  const w = part.width_m!.value;
  if (part.family === "standoff") {
    // Hex: across-flats w, so the circumradius is (w/2)/cos 30°.
    const hex = circle(0, 0, w / 2 / Math.cos(Math.PI / 6), 6);
    return [{ shape: hex, holes: [circle(0, 0, visuals.standoff.tapDrillDiameter_m / 2, 16)], depth: L, origin: v3(0, 0, 0), u: X, v: Y, material: "steel" }];
  }
  if (part.family === "spacer") {
    return [{ shape: circle(0, 0, w / 2), holes: [circle(0, 0, holeSize_m / 2, 16)], depth: L, origin: v3(0, 0, 0), u: X, v: Y, material: "lightPlastic" }];
  }
  const r = w * visuals.shaft.cornerRadiusFraction;
  return [{ shape: roundedRect(-w / 2, -w / 2, w / 2, w / 2, r, 2), holes: [], depth: L, origin: v3(0, 0, 0), u: X, v: Y, material: "steel" }];
}

function gear(part: PartDefinition): VisualExtrusion[] {
  const g = visuals.gear;
  const n = part.teeth!;
  const rp = part.diameter_m!.value / 2;
  const w = part.width_m!.value;
  const module = (2 * rp) / n;
  const ra = rp + module;
  const rf = rp - g.dedendumFactor * module;
  const pitch = (2 * Math.PI) / n;
  const outline: VisualPoint[] = [];
  for (let k = 0; k < n; k += 1) {
    const c = k * pitch;
    for (const [angle, r] of [[c - g.toothRootHalfWidth * pitch, rf], [c - g.toothTipHalfWidth * pitch, ra], [c + g.toothTipHalfWidth * pitch, ra], [c + g.toothRootHalfWidth * pitch, rf]] as const) {
      outline.push({ x: r * Math.cos(angle), y: r * Math.sin(angle) });
    }
  }
  const holes: VisualPoint[][] = [squareAt(0, 0, shaftSocket())];
  if (rp >= g.lighteningHoleMinPitchRadius_m) {
    for (let i = 0; i < g.lighteningHoleCount; i += 1) {
      const a = (2 * Math.PI * i) / g.lighteningHoleCount;
      holes.push(circle(g.lighteningHoleCircleFraction * rp * Math.cos(a), g.lighteningHoleCircleFraction * rp * Math.sin(a), g.lighteningHoleRadiusFraction * rp, 16));
    }
  }
  return [onY(outline, holes, -w / 2, w / 2, "acetal")];
}

/** A roller whose axis is `axis`, centred at `center`. */
function roller(center: Vector3, axis: Vector3, radius: number, length: number): VisualExtrusion {
  const { u, v } = frameFor(axis);
  return { shape: circle(0, 0, radius, 12), holes: [], depth: length, origin: add(center, scale(normalize(axis), -length / 2)), u, v, material: "roller" };
}

function wheel(part: PartDefinition): VisualExtrusion[] {
  const wv = visuals.wheel;
  const R = part.diameter_m!.value / 2;
  const w = part.width_m!.value;
  const socket = squareAt(0, 0, shaftSocket());
  const hubHoles = (radius: number) => [socket, ...Array.from({ length: wv.hubHoleCount }, (_, i) => {
    const a = (2 * Math.PI * i) / wv.hubHoleCount;
    return circle(wv.hubHoleCircleFraction * radius * Math.cos(a), wv.hubHoleCircleFraction * radius * Math.sin(a), wv.hubHoleRadiusFraction * radius, 16);
  })];
  const kind = part.id.includes("omni") ? "omni" : part.id.includes("mecanum") ? "mecanum" : "plain";
  if (kind === "plain") {
    const inner = R * (1 - wv.tyreThicknessFraction);
    const hubHalf = (w * wv.hubWidthFraction) / 2;
    return [
      onY(circle(0, 0, R, 48), [circle(0, 0, inner, 48)], -w / 2, w / 2, "rubber"),
      onY(circle(0, 0, inner, 48), hubHoles(inner), -hubHalf, hubHalf, "darkPlastic"),
    ];
  }
  const plateR = R * wv.omniPlateRadiusFraction;
  const plateT = w * wv.omniPlateThicknessFraction;
  const out: VisualExtrusion[] = [
    onY(circle(0, 0, plateR, 48), hubHoles(plateR), -w / 2, -w / 2 + plateT, "darkPlastic"),
    onY(circle(0, 0, plateR, 48), hubHoles(plateR), w / 2 - plateT, w / 2, "darkPlastic"),
  ];
  if (kind === "omni") {
    const rr = R * wv.omniRollerRadiusFraction;
    const ring = R - rr;
    const count = Math.max(6, Math.round((2 * Math.PI * ring) / wv.omniRollerPitch_m));
    const length = ((2 * Math.PI * ring) / count) * wv.omniRollerLengthFraction;
    for (const [row, y] of [[0, -w / 4], [1, w / 4]] as const) {
      for (let i = 0; i < count; i += 1) {
        const a = (2 * Math.PI * (i + row * 0.5)) / count;
        // Wheel plane is x–z; the tangent at angle a is (−sin a, 0, cos a).
        out.push(roller(v3(ring * Math.cos(a), y, ring * Math.sin(a)), v3(-Math.sin(a), 0, Math.cos(a)), rr, length));
      }
    }
    return out;
  }
  const rr = R * wv.mecanumRollerRadiusFraction;
  const ring = R - rr;
  const tilt = (wv.mecanumRollerAngle_deg * Math.PI) / 180;
  // A tilted roller reaches (L/2)·sin θ + r·cos θ along the axle; keep that inside the wheel width.
  const length = (2 * ((w / 2) * wv.mecanumRollerLengthFraction - rr * Math.cos(tilt))) / Math.sin(tilt);
  for (let i = 0; i < wv.mecanumRollerCount; i += 1) {
    const a = (2 * Math.PI * i) / wv.mecanumRollerCount;
    const tangent = v3(-Math.sin(a), 0, Math.cos(a));
    out.push(roller(v3(ring * Math.cos(a), 0, ring * Math.sin(a)), add(scale(tangent, Math.cos(tilt)), scale(Y, Math.sin(tilt))), rr, length));
  }
  return out;
}

function electronics(part: PartDefinition): VisualExtrusion[] {
  const e = visuals.electronics;
  const [sx, sy, sz] = part.size_m!.map((value) => value.value) as [number, number, number];
  const d = e.faceDetailDepth_m;
  if (part.family === "licensePlate") {
    const p = holePitch_m;
    return [{ shape: rect(0, 0, sx, sz), holes: [circle(p / 2, p / 2, holeSize_m / 2, 16), circle(7.5 * p, p / 2, holeSize_m / 2, 16)], depth: sy, origin: v3(0, sy, 0), u: X, v: Z, material: "lightPlastic" }];
  }
  const out: VisualExtrusion[] = [{ shape: roundedRect(0, 0, sx, sy, e.cornerRadius_m), holes: [], depth: sz, origin: v3(0, 0, 0), u: X, v: Y, material: "darkPlastic" }];
  // A thin detail just proud of the top face (+Z).
  const topDetail = (shape: VisualPoint[], material: VisualMaterial): VisualExtrusion => ({ shape, holes: [], depth: d, origin: v3(0, 0, sz - d / 2), u: X, v: Y, material });
  // The claw has no label: its placeholder envelope is drawn as a plain block until it is measured and modelled.
  if (part.family === "claw" || part.family === "pneumatic") return out;
  if (part.family === "brain") {
    const m = e.screenMarginFraction * Math.min(sx, sy);
    out.push(topDetail(roundedRect(m, m, sx - m, sy - m, e.cornerRadius_m / 2), "screen"));
    const [pw, ph] = e.portSize_m as [number, number];
    // Port decals straddle the ±X side faces; u = Y, v = Z gives n = +X, so (s, t) = (y, z).
    for (const x of [sx - d / 2, -d / 2]) {
      for (let i = 0; i < e.portCountPerSide; i += 1) {
        const cy = ((i + 0.5) * sy) / e.portCountPerSide;
        out.push({ shape: rect(cy - pw / 2, sz / 2 - ph / 2, cy + pw / 2, sz / 2 + ph / 2), holes: [], depth: d, origin: v3(x, 0, 0), u: Y, v: Z, material: "port" });
      }
    }
  } else if (part.family === "motor") {
    // Output face is +Y (partGeometry puts the shaft socket there). Z × X = +Y, so (s, t) = (z, x).
    const r = e.motorCapRadiusFraction * Math.min(sx, sz);
    out.push({ shape: circle(sz / 2, sx / 2, r), holes: [squareAt(sz / 2, sx / 2, shaftSocket())], depth: d, origin: v3(0, sy - d / 2, 0), u: Z, v: X, material: "accentPlastic" });
  } else {
    const m = e.labelMarginFraction * Math.min(sx, sy);
    out.push(topDetail(roundedRect(m, m, sx - m, sy - m, e.cornerRadius_m / 2), part.family === "battery" ? "lightPlastic" : "accentPlastic"));
  }
  return out;
}

/**
 * Detailed appearance of a library part in part-local coordinates (the same
 * frame as `partGeometry`). Returns null for families drawn elsewhere
 * (screws and nuts are drawn from fasteners).
 */
export function visualPart(part: PartDefinition, cutToHoles?: number): VisualModel | null {
  const key = `${part.id}@${cutToHoles ?? "full"}`;
  switch (part.family) {
    case "channel":
    case "angle":
    case "plate":
      return { key, extrusions: structure(part, cutToHoles) };
    case "standoff":
    case "spacer":
    case "shaft":
      return { key, extrusions: prismOnZ(part) };
    case "gear":
      return { key, extrusions: gear(part) };
    case "wheel":
    case "roller":
      return { key, extrusions: wheel(part) };
    case "brain":
    case "battery":
    case "radio":
    case "motor":
    case "claw":
    case "pneumatic":
    case "licensePlate":
      return { key, extrusions: electronics(part) };
    case "screw":
    case "nut":
      return null;
  }
}

/** World point of a 2D outline point at extrusion distance `d`. */
export function extrusionPoint(e: VisualExtrusion, p: VisualPoint, d: number): Vector3 {
  const n = cross(e.u, e.v);
  return add(add(add(e.origin, scale(e.u, p.x)), scale(e.v, p.y)), scale(n, d));
}

/** Axis-aligned bounds of a model (outline vertices at both ends of each extrusion). */
export function visualBounds(model: { readonly extrusions: readonly VisualExtrusion[] }): Box {
  const points = model.extrusions.flatMap((e) => e.shape.flatMap((p) => [extrusionPoint(e, p, 0), extrusionPoint(e, p, e.depth)]));
  return {
    min: v3(Math.min(...points.map((q) => q.x)), Math.min(...points.map((q) => q.y)), Math.min(...points.map((q) => q.z))),
    max: v3(Math.max(...points.map((q) => q.x)), Math.max(...points.map((q) => q.y)), Math.max(...points.map((q) => q.z))),
  };
}

/**
 * Screws and nuts for every fastener, in world coordinates. The head sits on
 * the outer face of the first hole and the shank runs through the holes in
 * order; a nut sits on the outer face of the last clearance hole.
 */
export function fastenerVisuals(assembly: RobotAssembly, placed: readonly PlacedInstance[]): readonly VisualExtrusion[] {
  const byId = new Map(placed.map((item) => [item.instance.id, item]));
  const out: VisualExtrusion[] = [];
  for (const fastener of assembly.fasteners) {
    const holes = fastener.holes.map((ref) => byId.get(ref.instance)?.worldHoles.get(ref.hole));
    const screw = findPart(fastener.screwPartId);
    if (holes.some((hole) => hole === undefined) || holes.length < 2 || screw === undefined) continue;
    const first = holes[0]!;
    const last = holes[holes.length - 1]!;
    const toward = v3(last.center.x - first.center.x, last.center.y - first.center.y, last.center.z - first.center.z);
    const axis = dot(first.axis, toward) >= 0 ? first.axis : scale(first.axis, -1);
    const headBase = add(first.center, scale(axis, -first.depth_m / 2));
    const thread = screw.threadDiameter_m?.value ?? holeSize_m;
    const head = frameFor(scale(axis, -1));
    out.push({ shape: circle(0, 0, visuals.screw.headDiameter_m / 2, 24), holes: [circle(0, 0, visuals.screw.socketRadiusFraction * visuals.screw.headDiameter_m / 2, 6)], depth: visuals.screw.headHeight_m, origin: headBase, ...head, material: "zinc" });
    const shank = frameFor(axis);
    out.push({ shape: circle(0, 0, thread / 2, 12), holes: [], depth: screw.length_m!.value, origin: headBase, ...shank, material: "zinc" });
    const nut = fastener.nutPartId === undefined ? undefined : findPart(fastener.nutPartId);
    if (nut !== undefined && last.kind !== "threaded") {
      const base = add(last.center, scale(axis, last.depth_m / 2));
      const t = nut.thickness_m?.value ?? 0;
      const af = visuals.nut.acrossFlats_m;
      out.push({ shape: circle(0, 0, af / 2 / Math.cos(Math.PI / 6), 6), holes: [circle(0, 0, thread / 2, 12)], depth: t, origin: base, ...shank, material: "zinc" });
      if (nut.id.includes("keps")) {
        out.push({ shape: circle(0, 0, (af * visuals.nut.kepsWasherDiameterFraction) / 2, 24), holes: [circle(0, 0, thread / 2, 12)], depth: t * visuals.nut.kepsWasherThicknessFraction, origin: base, ...shank, material: "zinc" });
      }
    }
  }
  return out;
}

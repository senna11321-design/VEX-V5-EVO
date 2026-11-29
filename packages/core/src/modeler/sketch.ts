import defaults from "../../data/modeler-defaults.json";
import type { Sketch, SketchEntity, SketchPoint } from "./types.js";

/** 2D point in the sketch plane, metres. */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/** Closed polygon (last vertex connects to first), metres. */
export type Polygon2 = readonly Vec2[];

/** Corner rounding request for a sketch point. */
export interface CornerFillet {
  readonly point: string;
  readonly radius_m: number;
}

type Segment =
  | { readonly type: "line"; readonly node: string; readonly from: Vec2; readonly to: Vec2 }
  | { readonly type: "arc"; readonly node: string; readonly from: Vec2; readonly to: Vec2; readonly center: Vec2; readonly ccw: boolean };

const TAU = 2 * Math.PI;
const tolerance_m = defaults.geometryTolerance_m;

export class SketchError extends RangeError {
  public constructor(message: string) {
    super(message);
    this.name = "SketchError";
  }
}

/** Resolves coincident constraints so that coincident points share one node id. */
export function coincidentNodes(sketch: Sketch): (pointId: string) => string {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (const constraint of sketch.constraints) {
    if (constraint.type !== "coincident") continue;
    const a = find(constraint.a);
    const b = find(constraint.b);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  return find;
}

export function sketchPoints(sketch: Sketch): ReadonlyMap<string, SketchPoint> {
  const points = new Map<string, SketchPoint>();
  for (const entity of sketch.entities) {
    if (entity.type === "point") points.set(entity.id, entity);
  }
  return points;
}

/**
 * Checks ids and references; throws a SketchError that names what to fix.
 * With `geometry: false` only structure is checked (the solver input may
 * still violate geometric rules such as arc end points on one circle).
 */
export function validateSketch(sketch: Sketch, options: { readonly geometry?: boolean } = {}): void {
  const geometry = options.geometry ?? true;
  if (sketch.plane !== "XY") throw new SketchError(`sketch ${sketch.id} must use the XY plane`);
  const ids = new Set<string>();
  for (const item of [...sketch.entities, ...sketch.constraints]) {
    if (!item.id.trim()) throw new SketchError(`sketch ${sketch.id} has an item with an empty id`);
    if (ids.has(item.id)) throw new SketchError(`sketch ${sketch.id} uses the id ${item.id} twice; rename one of them`);
    ids.add(item.id);
  }
  const points = sketchPoints(sketch);
  const byId = new Map<string, SketchEntity>(sketch.entities.map((entity) => [entity.id, entity]));
  const requirePoint = (id: string, owner: string): SketchPoint => {
    const point = points.get(id);
    if (point === undefined) throw new SketchError(`${owner} refers to missing point ${id}`);
    return point;
  };
  for (const entity of sketch.entities) {
    switch (entity.type) {
      case "point":
        if (!Number.isFinite(entity.x_m) || !Number.isFinite(entity.y_m)) {
          throw new SketchError(`point ${entity.id} needs finite coordinates`);
        }
        break;
      case "line": {
        const a = requirePoint(entity.start, `line ${entity.id}`);
        const b = requirePoint(entity.end, `line ${entity.id}`);
        if (entity.start === entity.end || (geometry && distance(a, b) <= tolerance_m)) {
          throw new SketchError(`line ${entity.id} has zero length; move one end point or delete the line`);
        }
        break;
      }
      case "arc": {
        const c = requirePoint(entity.center, `arc ${entity.id}`);
        const s = requirePoint(entity.start, `arc ${entity.id}`);
        const e = requirePoint(entity.end, `arc ${entity.id}`);
        const rs = distance(c, s);
        const re = distance(c, e);
        if (geometry && rs <= tolerance_m) throw new SketchError(`arc ${entity.id} has zero radius`);
        if (geometry && Math.abs(rs - re) > Math.max(tolerance_m, rs * 1e-6)) {
          throw new SketchError(`arc ${entity.id} end points are not the same distance from its centre; solve the sketch or move an end point`);
        }
        if (entity.start === entity.end) throw new SketchError(`arc ${entity.id} starts and ends at one point; use a circle instead`);
        break;
      }
      case "circle":
        requirePoint(entity.center, `circle ${entity.id}`);
        if (!(entity.radius_m > tolerance_m)) throw new SketchError(`circle ${entity.id} needs a positive radius`);
        break;
    }
  }
  for (const constraint of sketch.constraints) {
    const refs: string[] = [];
    switch (constraint.type) {
      case "fixed": refs.push(constraint.point); break;
      case "coincident":
      case "distance":
      case "horizontalDistance":
      case "verticalDistance":
        refs.push(constraint.a, constraint.b); break;
      case "horizontal":
      case "vertical": refs.push(constraint.line); break;
      case "radius": refs.push(constraint.entity); break;
      case "equalLength": refs.push(constraint.a, constraint.b); break;
    }
    for (const ref of refs) {
      if (!byId.has(ref)) throw new SketchError(`constraint ${constraint.id} refers to missing item ${ref}`);
    }
    if ("value_m" in constraint && !(Number.isFinite(constraint.value_m) && constraint.value_m >= 0)) {
      throw new SketchError(`constraint ${constraint.id} needs a non-negative finite value`);
    }
  }
}

/**
 * Converts a sketch into closed polygons. Lines and arcs must chain into
 * closed loops (each joint shared by exactly two edges); circles are loops
 * on their own. The region is the even-odd fill of all loops.
 */
export function sketchLoops(sketch: Sketch, fillets: readonly CornerFillet[] = []): readonly Polygon2[] {
  validateSketch(sketch);
  const node = coincidentNodes(sketch);
  const points = sketchPoints(sketch);
  const position = (id: string): Vec2 => {
    const point = points.get(node(id)) ?? points.get(id)!;
    return { x: point.x_m, y: point.y_m };
  };
  interface Edge { readonly id: string; readonly a: string; readonly b: string; readonly center?: string }
  const edges: Edge[] = [];
  const loops: Polygon2[] = [];
  for (const entity of sketch.entities) {
    if (entity.type === "line") edges.push({ id: entity.id, a: node(entity.start), b: node(entity.end) });
    if (entity.type === "arc") edges.push({ id: entity.id, a: node(entity.start), b: node(entity.end), center: entity.center });
    if (entity.type === "circle") loops.push(circlePolygon(position(entity.center), entity.radius_m));
  }
  const incident = new Map<string, Edge[]>();
  for (const edge of edges) {
    if (edge.a === edge.b) throw new SketchError(`${edge.id} starts and ends at the same point`);
    for (const end of [edge.a, edge.b]) incident.set(end, [...(incident.get(end) ?? []), edge]);
  }
  for (const [point, list] of incident) {
    if (list.length === 1) throw new SketchError(`sketch ${sketch.id} has an open profile at point ${point}; connect ${list[0]!.id} to another edge or delete it`);
    if (list.length > 2) throw new SketchError(`point ${point} joins ${list.length} edges (${list.map((edge) => edge.id).join(", ")}); a profile corner must join exactly two`);
  }
  const filletAt = new Map<string, number>();
  for (const fillet of fillets) {
    const id = node(fillet.point);
    if (!incident.has(id)) throw new SketchError(`fillet point ${fillet.point} is not a corner of a closed profile`);
    filletAt.set(id, fillet.radius_m);
  }
  const visited = new Set<string>();
  for (const first of edges) {
    if (visited.has(first.id)) continue;
    const segments: Segment[] = [];
    let edge = first;
    let from = first.a;
    for (;;) {
      visited.add(edge.id);
      const forward = edge.a === from;
      const to = forward ? edge.b : edge.a;
      if (edge.center === undefined) {
        segments.push({ type: "line", node: from, from: position(from), to: position(to) });
      } else {
        segments.push({ type: "arc", node: from, from: position(from), to: position(to), center: position(edge.center), ccw: forward });
      }
      from = to;
      if (from === first.a) break;
      const next = incident.get(from)!.find((candidate) => candidate !== edge)!;
      edge = next;
    }
    loops.push(tessellate(applyFillets(segments, filletAt)));
  }
  if (loops.length === 0) throw new SketchError(`sketch ${sketch.id} has no closed profile; draw lines, arcs, or circles that form a closed shape`);
  return loops;
}

/**
 * Regular polygon whose area equals the circle's: r' = r √(θ / sin θ), θ = 2π/n.
 * APPROXIMATION: Circles become area-preserving polygons (Description); mesh
 * kernels need flat facets (Reason); volume and mass are exact, while
 * second moments differ from a true circle by under 0.1 % at the default 48
 * segments, and the boundary deviates by at most r(√(θ/sin θ) − cos(θ/2)) (Impact).
 */
export function circlePolygon(center: Vec2, radius_m: number, segments = defaults.holeMeshSegments): Polygon2 {
  const theta = TAU / segments;
  const scaled = radius_m * Math.sqrt(theta / Math.sin(theta));
  return Array.from({ length: segments }, (_, index) => ({
    x: center.x + scaled * Math.cos(index * theta),
    y: center.y + scaled * Math.sin(index * theta),
  }));
}

export function polygonArea(polygon: Polygon2): number {
  let twice = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]!;
    const b = polygon[(index + 1) % polygon.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  return twice / 2;
}

/** Even-odd point containment for a set of loops. */
export function insideRegion(point: Vec2, loops: readonly Polygon2[]): boolean {
  let inside = false;
  for (const loop of loops) {
    for (let index = 0, previous = loop.length - 1; index < loop.length; previous = index, index += 1) {
      const a = loop[index]!;
      const b = loop[previous]!;
      if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** Shortest distance from a point to any loop edge. */
export function distanceToLoops(point: Vec2, loops: readonly Polygon2[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const loop of loops) {
    for (let index = 0; index < loop.length; index += 1) {
      best = Math.min(best, distanceToSegment(point, loop[index]!, loop[(index + 1) % loop.length]!));
    }
  }
  return best;
}

export function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function applyFillets(segments: readonly Segment[], filletAt: ReadonlyMap<string, number>): readonly Segment[] {
  if (filletAt.size === 0) return segments;
  const count = segments.length;
  const trimmedStart: (Vec2 | undefined)[] = Array.from({ length: count }, () => undefined);
  const trimmedEnd: (Vec2 | undefined)[] = Array.from({ length: count }, () => undefined);
  const arcs: (Segment | undefined)[] = Array.from({ length: count }, () => undefined);
  for (let index = 0; index < count; index += 1) {
    const outgoing = segments[index]!;
    const radius = filletAt.get(outgoing.node);
    if (radius === undefined) continue;
    const incomingIndex = (index - 1 + count) % count;
    const incoming = segments[incomingIndex]!;
    if (incoming.type !== "line" || outgoing.type !== "line") {
      throw new SketchError(`fillet at point ${outgoing.node} needs two straight edges; remove the fillet or replace the arc with lines`);
    }
    if (!(radius > tolerance_m)) throw new SketchError(`fillet at point ${outgoing.node} needs a positive radius`);
    const corner = outgoing.from;
    const toA = unit(sub(incoming.from, corner));
    const toB = unit(sub(outgoing.to, corner));
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(toA, toB))));
    if (angle < 1e-6 || Math.PI - angle < 1e-6) {
      throw new SketchError(`point ${outgoing.node} is not a corner (its edges are straight through); remove the fillet`);
    }
    const tangentLength = radius / Math.tan(angle / 2);
    const bisector = unit({ x: toA.x + toB.x, y: toA.y + toB.y });
    const center = add(corner, scale(bisector, radius / Math.sin(angle / 2)));
    const t1 = add(corner, scale(toA, tangentLength));
    const t2 = add(corner, scale(toB, tangentLength));
    trimmedEnd[incomingIndex] = t1;
    trimmedStart[index] = t2;
    const turn = cross(sub(corner, incoming.from), sub(outgoing.to, corner));
    arcs[index] = { type: "arc", node: outgoing.node, from: t1, to: t2, center, ccw: turn > 0 };
  }
  const result: Segment[] = [];
  for (let index = 0; index < count; index += 1) {
    const arc = arcs[index];
    if (arc !== undefined) result.push(arc);
    const segment = segments[index]!;
    if (segment.type === "line") {
      const from = trimmedStart[index] ?? segment.from;
      const to = trimmedEnd[index] ?? segment.to;
      const original = sub(segment.to, segment.from);
      const remaining = dot(sub(to, from), original) / Math.hypot(original.x, original.y);
      if (remaining < -tolerance_m) {
        throw new SketchError(`fillets at point ${segment.node} are too large for their edge; reduce the radius`);
      }
      if (remaining > tolerance_m) result.push({ ...segment, from, to });
    } else {
      result.push(segment);
    }
  }
  return result;
}

/**
 * APPROXIMATION: Arcs become chords with `arcSegmentsPerTurn` segments per
 * full turn (Description); mesh kernels need flat facets (Reason); arc
 * regions lose at most the sagitta r(1 − cos(π/n)) at each chord, about
 * 0.2 % of r at n = 48 (Impact).
 */
function tessellate(segments: readonly Segment[]): Polygon2 {
  const polygon: Vec2[] = [];
  for (const segment of segments) {
    polygon.push(segment.from);
    if (segment.type === "arc") {
      const start = Math.atan2(segment.from.y - segment.center.y, segment.from.x - segment.center.x);
      const end = Math.atan2(segment.to.y - segment.center.y, segment.to.x - segment.center.x);
      let sweep = segment.ccw ? end - start : start - end;
      while (sweep <= 0) sweep += TAU;
      while (sweep > TAU) sweep -= TAU;
      if (!segment.ccw) sweep = -sweep;
      const radius = Math.hypot(segment.from.x - segment.center.x, segment.from.y - segment.center.y);
      const steps = Math.max(1, Math.ceil((defaults.arcSegmentsPerTurn * Math.abs(sweep)) / TAU));
      for (let step = 1; step < steps; step += 1) {
        const angle = start + (sweep * step) / steps;
        polygon.push({ x: segment.center.x + radius * Math.cos(angle), y: segment.center.y + radius * Math.sin(angle) });
      }
    }
  }
  return polygon;
}

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const scale = (a: Vec2, factor: number): Vec2 => ({ x: a.x * factor, y: a.y * factor });
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
const unit = (a: Vec2): Vec2 => scale(a, 1 / Math.hypot(a.x, a.y));
const distance = (a: SketchPoint, b: SketchPoint): number => Math.hypot(a.x_m - b.x_m, a.y_m - b.y_m);

/** Builds an axis-aligned rectangle sketch centred on the origin, with dimension constraints. */
export function rectangleSketch(id: string, name: string, width_m: number, height_m: number): Sketch {
  const w = width_m / 2;
  const h = height_m / 2;
  const p = (suffix: string, x_m: number, y_m: number): SketchPoint => ({ id: `${id}.p${suffix}`, type: "point", x_m, y_m });
  return {
    id,
    name,
    plane: "XY",
    entities: [
      p("1", -w, -h), p("2", w, -h), p("3", w, h), p("4", -w, h),
      { id: `${id}.bottom`, type: "line", start: `${id}.p1`, end: `${id}.p2` },
      { id: `${id}.right`, type: "line", start: `${id}.p2`, end: `${id}.p3` },
      { id: `${id}.top`, type: "line", start: `${id}.p3`, end: `${id}.p4` },
      { id: `${id}.left`, type: "line", start: `${id}.p4`, end: `${id}.p1` },
    ],
    constraints: [
      { id: `${id}.h1`, type: "horizontal", line: `${id}.bottom` },
      { id: `${id}.h2`, type: "horizontal", line: `${id}.top` },
      { id: `${id}.v1`, type: "vertical", line: `${id}.right` },
      { id: `${id}.v2`, type: "vertical", line: `${id}.left` },
      { id: `${id}.width`, type: "horizontalDistance", a: `${id}.p1`, b: `${id}.p2`, value_m: width_m },
      { id: `${id}.height`, type: "verticalDistance", a: `${id}.p2`, b: `${id}.p3`, value_m: height_m },
    ],
  };
}

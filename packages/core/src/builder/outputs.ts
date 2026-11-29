import defaults from "../../data/builder-defaults.json";
import type { PartGeometryBackend, TriangleMesh } from "../modeler/types.js";
import type { Vector3 } from "../physics/types.js";
import { placeAssembly, type PlacedInstance, type RobotAssembly } from "./assembly.js";
import { boundsOf, findPart, kitContents, type Box } from "./library.js";

export interface BomRow {
  readonly partId: string;
  readonly name: string;
  readonly quantity: number;
  readonly kitQuantity: number | null;
  readonly status: "ok" | "over-kit" | "not-in-kit" | "custom";
  readonly unitMass_kg: number;
  readonly massStatus: string;
}

/** Bill of materials: placed parts plus every screw and nut. */
export function billOfMaterials(assembly: RobotAssembly, backend?: PartGeometryBackend): readonly BomRow[] {
  const placed = placeAssembly(assembly, undefined, backend);
  const rows = new Map<string, { name: string; quantity: number; unitMass_kg: number; massStatus: string; custom: boolean }>();
  const add = (partId: string, name: string, mass: number, status: string, custom = false) => {
    const row = rows.get(partId) ?? { name, quantity: 0, unitMass_kg: mass, massStatus: status, custom };
    row.quantity += 1;
    rows.set(partId, row);
  };
  for (const item of placed) {
    const key = item.instance.cutToHoles === undefined ? item.instance.partId : `${item.instance.partId}@${item.instance.cutToHoles}`;
    const name = item.instance.cutToHoles === undefined ? item.name : `${item.name}, cut to ${item.instance.cutToHoles} holes`;
    add(key, name, item.geometry.mass_kg, item.geometry.massStatus, item.custom !== null);
  }
  for (const fastener of assembly.fasteners) {
    for (const id of [fastener.screwPartId, fastener.nutPartId]) {
      if (id === undefined) continue;
      const part = findPart(id);
      add(id, part?.name ?? id, part?.mass_kg.value ?? 0, part?.mass_kg.status ?? "placeholder");
    }
  }
  // Cut pieces still consume a whole kit item of the uncut part.
  const kitUse = new Map<string, number>();
  for (const [key, row] of rows) kitUse.set(key.split("@")[0]!, (kitUse.get(key.split("@")[0]!) ?? 0) + row.quantity);
  return [...rows].map(([partId, row]) => {
    const base = partId.split("@")[0]!;
    const kit = kitContents.items.find((item) => item.partId === base);
    const status: BomRow["status"] = row.custom ? "custom" : kit === undefined ? "not-in-kit" : kitUse.get(base)! > kit.quantity ? "over-kit" : "ok";
    return { partId, name: row.name, quantity: row.quantity, kitQuantity: kit?.quantity ?? null, status, unitMass_kg: row.unitMass_kg, massStatus: row.massStatus };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function bomCsv(rows: readonly BomRow[]): string {
  const cell = (value: string | number | null) => {
    const text = value === null ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return ["part_id,name,quantity,kit_quantity,status,unit_mass_g,mass_status", ...rows.map((row) =>
    [row.partId, row.name, row.quantity, row.kitQuantity, row.status, (row.unitMass_kg * 1000).toFixed(2), row.massStatus].map(cell).join(","))].join("\n") + "\n";
}

export interface AssemblyMass {
  readonly mass_kg: number;
  readonly centerOfMass_m: Vector3;
  /** Share of total mass that comes from placeholder (unmeasured) values, 0–1. */
  readonly unverifiedFraction: number;
}

/**
 * Total mass and centre of mass: Σ mᵢ and Σ mᵢ rᵢ / Σ mᵢ over parts, screws,
 * and nuts. Fasteners are placed at the centre of their first hole.
 */
export function assemblyMass(assembly: RobotAssembly, poseId?: string, backend?: PartGeometryBackend): AssemblyMass {
  const placed = placeAssembly(assembly, poseId, backend);
  const byId = new Map(placed.map((item) => [item.instance.id, item]));
  const points: { mass: number; at: Vector3; placeholder: boolean }[] = placed.map((item) => ({ mass: item.geometry.mass_kg, at: item.centerOfMass_m, placeholder: item.geometry.massStatus === "placeholder" }));
  for (const fastener of assembly.fasteners) {
    const ref = fastener.holes[0];
    const at = ref === undefined ? undefined : byId.get(ref.instance)?.worldHoles.get(ref.hole)?.center;
    if (at === undefined) continue;
    for (const id of [fastener.screwPartId, fastener.nutPartId]) {
      const part = id === undefined ? undefined : findPart(id);
      if (part !== undefined) points.push({ mass: part.mass_kg.value, at, placeholder: part.mass_kg.status === "placeholder" });
    }
  }
  const mass = points.reduce((sum, point) => sum + point.mass, 0);
  if (!(mass > 0)) throw new RangeError("the robot has no mass; add parts first");
  const weighted = (axis: keyof Vector3) => points.reduce((sum, point) => sum + point.mass * point.at[axis], 0) / mass;
  return {
    mass_kg: mass,
    centerOfMass_m: { x: weighted("x"), y: weighted("y"), z: weighted("z") },
    unverifiedFraction: points.filter((point) => point.placeholder).reduce((sum, point) => sum + point.mass, 0) / mass,
  };
}

export interface TippingEdge {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
  /** Horizontal distance from the centre-of-mass projection to this edge, metres (negative = outside). */
  readonly margin_m: number;
  /** Static tilt angle before the robot tips over this edge: θ = atan(d / h). */
  readonly tipAngle_rad: number;
  /** Quasi-static horizontal acceleration that tips the robot over this edge: a = g · d / h. */
  readonly tipAcceleration_m_s2: number;
}

export interface TippingEstimate {
  readonly method: string;
  readonly supportPolygon: readonly { readonly x: number; readonly y: number }[];
  readonly comHeight_m: number;
  readonly edges: readonly TippingEdge[];
  readonly weakest: TippingEdge;
}

/**
 * Static tipping estimate. Ground contacts are the lowest points of wheels
 * (wheel centre minus radius) or, without wheels, the corners of boxes resting
 * within the contact tolerance of the lowest point. The support polygon is
 * their convex hull (Andrew's monotone chain). For each hull edge, d is the
 * distance from the centre-of-mass ground projection to the edge and h is the
 * centre-of-mass height above ground.
 *
 * APPROXIMATION: Rigid robot on flat ground, quasi-static loading (Description);
 * it ignores suspension, wheel compliance, and dynamic load transfer (Reason).
 * Real robots tip at somewhat lower accelerations under jerky driving (Impact).
 */
export function tippingEstimate(assembly: RobotAssembly, poseId?: string, backend?: PartGeometryBackend): TippingEstimate {
  const placed = placeAssembly(assembly, poseId, backend);
  const { centerOfMass_m: com } = assemblyMass(assembly, poseId, backend);
  const ground = Math.min(...placed.flatMap((item) => item.worldBoxes.map((box) => box.min.z)));
  const contacts: { x: number; y: number }[] = [];
  const wheels = placed.filter((item) => item.definition?.family === "wheel");
  for (const wheel of wheels) {
    const box = wheel.worldBoxes[0]!;
    if (box.min.z - ground <= defaults.groundContactTolerance_m) {
      const hub = wheel.worldHoles.get("hub")!;
      // The contact patch spans the tread width along the axle.
      const half = (Math.abs(hub.axis.x) * (box.max.x - box.min.x) + Math.abs(hub.axis.y) * (box.max.y - box.min.y)) / 2;
      contacts.push({ x: hub.center.x - hub.axis.x * half, y: hub.center.y - hub.axis.y * half }, { x: hub.center.x + hub.axis.x * half, y: hub.center.y + hub.axis.y * half });
    }
  }
  if (contacts.length === 0) {
    for (const item of placed) {
      for (const box of item.worldBoxes) {
        if (box.min.z - ground <= defaults.groundContactTolerance_m) {
          contacts.push({ x: box.min.x, y: box.min.y }, { x: box.max.x, y: box.min.y }, { x: box.min.x, y: box.max.y }, { x: box.max.x, y: box.max.y });
        }
      }
    }
  }
  const hull = convexHull(contacts);
  if (hull.length < 3) throw new RangeError("the robot touches the ground along a line or point only, so it cannot stand; add wheels or a wider base");
  const h = com.z - ground;
  const g = defaults.standardGravity_m_s2;
  const edges = hull.map((from, index) => {
    const to = hull[(index + 1) % hull.length]!;
    const ex = to.x - from.x, ey = to.y - from.y;
    // Counter-clockwise hull: inside is to the left, so the signed distance is cross / |edge|.
    const margin = (ex * (com.y - from.y) - ey * (com.x - from.x)) / Math.hypot(ex, ey);
    return { from, to, margin_m: margin, tipAngle_rad: Math.atan2(margin, h), tipAcceleration_m_s2: (g * margin) / h };
  });
  return {
    method: "Static: θ = atan(d / h), a = g · d / h over each edge of the ground-contact convex hull.",
    supportPolygon: hull,
    comHeight_m: h,
    edges,
    weakest: edges.reduce((min, edge) => (edge.margin_m < min.margin_m ? edge : min)),
  };
}

function convexHull(points: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: typeof sorted) => {
    const out: { x: number; y: number }[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 1e-15) out.pop();
      out.push(p);
    }
    return out;
  };
  const lower = half(sorted);
  const upper = half([...sorted].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

export interface BuildStep {
  readonly step: number;
  readonly add: readonly string[];
  readonly fasteners: readonly string[];
  readonly shafts: readonly string[];
}

/**
 * Build order: breadth-first from the Brain's structure over fastener and
 * shaft links. Each step adds the parts one connection away from what is
 * already built and lists the connections that become complete.
 */
export function buildOrder(assembly: RobotAssembly): readonly BuildStep[] {
  const neighbours = new Map<string, Set<string>>(assembly.instances.map((instance) => [instance.id, new Set<string>()]));
  const link = (a: string, b: string) => { if (a !== b) { neighbours.get(a)?.add(b); neighbours.get(b)?.add(a); } };
  for (const fastener of assembly.fasteners) fastener.holes.forEach((ref) => link(fastener.holes[0]!.instance, ref.instance));
  for (const shaft of assembly.shafts) shaft.holes.forEach((ref) => link(shaft.shaftInstance, ref.instance));
  const structural = assembly.instances.find((instance) => ["plate", "channel", "angle"].includes(findPart(instance.partId)?.family ?? ""));
  const start = structural?.id ?? assembly.instances[0]?.id;
  if (start === undefined) return [];
  const built = new Set([start]);
  const done = new Set<string>();
  const steps: BuildStep[] = [{ step: 1, add: [start], fasteners: [], shafts: [] }];
  let frontier = [start];
  while (frontier.length > 0) {
    const next = [...new Set(frontier.flatMap((id) => [...neighbours.get(id)!]))].filter((id) => !built.has(id)).sort();
    next.forEach((id) => built.add(id));
    const complete = (refs: readonly { instance: string }[], extra: readonly string[] = []) => [...refs.map((ref) => ref.instance), ...extra].every((id) => built.has(id));
    const fasteners = assembly.fasteners.filter((fastener) => !done.has(fastener.id) && complete(fastener.holes)).map((fastener) => fastener.id);
    const shafts = assembly.shafts.filter((shaft) => !done.has(shaft.id) && complete(shaft.holes, [shaft.shaftInstance])).map((shaft) => shaft.id);
    [...fasteners, ...shafts].forEach((id) => done.add(id));
    if (next.length === 0 && fasteners.length === 0 && shafts.length === 0) break;
    steps.push({ step: steps.length + 1, add: next, fasteners, shafts });
    frontier = next;
  }
  return steps;
}

/** Closed box meshes (12 triangles each) for every part; exported as one multi-shell STL/3MF. */
export function assemblyMesh(assembly: RobotAssembly, poseId?: string, backend?: PartGeometryBackend): TriangleMesh {
  const vertices_m: Vector3[] = [];
  const triangles: [number, number, number][] = [];
  for (const item of placeAssembly(assembly, poseId, backend)) {
    for (const box of item.worldBoxes) {
      const base = vertices_m.length;
      for (let i = 0; i < 8; i += 1) vertices_m.push({ x: i & 1 ? box.max.x : box.min.x, y: i & 2 ? box.max.y : box.min.y, z: i & 4 ? box.max.z : box.min.z });
      for (const [a, b, c] of [[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]] as const) {
        triangles.push([base + a, base + b, base + c]);
      }
    }
  }
  return { vertices_m, triangles };
}

/**
 * Dimensioned orthographic drawing (top, front, side) as SVG, millimetres.
 * Box outlines only; overall dimensions in mm and inches.
 */
export function dimensionedDrawingSvg(assembly: RobotAssembly, poseId?: string, backend?: PartGeometryBackend): string {
  const placed = placeAssembly(assembly, poseId, backend);
  const boxes = placed.flatMap((item) => item.worldBoxes);
  if (boxes.length === 0) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text x="1" y="5">Empty robot</text></svg>`;
  const b = boundsOf(boxes);
  const mm = (m: number) => m * 1000;
  const views: { title: string; u: "x" | "y"; v: "y" | "z" }[] = [
    { title: "TOP (X right, Y up)", u: "x", v: "y" },
    { title: "FRONT (X right, Z up)", u: "x", v: "z" },
    { title: "SIDE (Y right, Z up)", u: "y", v: "z" },
  ];
  const gap = 60;
  let offset = 20;
  const parts: string[] = [];
  let height = 0;
  for (const view of views) {
    const w = mm(b.max[view.u] - b.min[view.u]);
    const h = mm(b.max[view.v] - b.min[view.v]);
    height = Math.max(height, h);
    const rects = boxes.map((box: Box) => `<rect x="${(offset + mm(box.min[view.u] - b.min[view.u])).toFixed(2)}" y="${(40 + h - mm(box.max[view.v] - b.min[view.v])).toFixed(2)}" width="${mm(box.max[view.u] - box.min[view.u]).toFixed(2)}" height="${mm(box.max[view.v] - box.min[view.v]).toFixed(2)}" fill="none" stroke="#222" stroke-width="0.4"/>`).join("");
    const label = (value: number) => `${value.toFixed(1)} mm (${(value / 25.4).toFixed(2)} in)`;
    parts.push(`<g><text x="${offset}" y="20" font-size="9" font-family="sans-serif">${view.title}</text>${rects}<line x1="${offset}" y1="${50 + h}" x2="${offset + w}" y2="${50 + h}" stroke="#000" stroke-width="0.5"/><text x="${offset + w / 2}" y="${62 + h}" font-size="8" text-anchor="middle" font-family="sans-serif">${label(w)}</text><text x="${offset + w + 6}" y="${40 + h / 2}" font-size="8" font-family="sans-serif">${label(h)}</text></g>`);
    offset += w + gap + 90;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${offset} ${height + 80}" role="img" aria-label="${escape(assembly.name)} dimensioned drawing"><title>${escape(assembly.name)}: top, front, and side views with overall dimensions</title>${parts.join("")}</svg>`;
}

function escape(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/** STEP is not available: ADR 0003 chose a mesh kernel (manifold-3d) with no B-rep. */
export const stepExportSupport = {
  supported: false,
  reason: "STEP needs a B-rep CAD kernel. ADR 0003 adopted manifold-3d (mesh only) after OpenCascade failed the rebuild-time gate. Export STL or 3MF instead.",
} as const;

export type { PlacedInstance };

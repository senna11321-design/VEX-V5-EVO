import fastenerData from "../../data/fasteners.json";
import defaults from "../../data/modeler-defaults.json";
import { assertPositive } from "../physics/types.js";
import { activeFeatures, evaluatePart } from "./features.js";
import { validatePartDesign } from "./part.js";
import { distanceToLoops } from "./sketch.js";
import type { PartDesign, PartPrintabilityReport, TriangleMesh } from "./types.js";

export interface FastenerSpec {
  readonly id: string;
  readonly name: string;
  readonly threadMajorDiameter_m: number;
  readonly clearanceDiameter_m: number;
  readonly calibrationStatus: string;
  readonly clearanceStatus: string;
  readonly source: string;
  readonly clearanceSource: string;
}

export const fasteners = fastenerData.fasteners as readonly FastenerSpec[];

/** Build direction: flat = part Z up, side = part Y up, end = part X up. */
export type PrintOrientation = "flat" | "side" | "end";

export interface PrintCheckOptions {
  readonly minimumWallThickness_m: number;
  readonly minimumWeb_m: number;
  /** Largest overhang angle from vertical the printer handles without supports, radians. */
  readonly maxOverhangAngle_rad: number;
  readonly orientation: PrintOrientation;
  readonly fastener: FastenerSpec;
}

export function defaultPrintCheckOptions(): PrintCheckOptions {
  return {
    minimumWallThickness_m: defaults.defaultMinimumWallThickness_m,
    minimumWeb_m: defaults.print.defaultMinimumWeb_m,
    maxOverhangAngle_rad: defaults.print.defaultMaxOverhangAngle_rad,
    orientation: defaults.print.defaultOrientation as PrintOrientation,
    fastener: fasteners[0]!,
  };
}

type Check = PartPrintabilityReport["checks"][number];
const mm = (value_m: number): string => `${(value_m * 1000).toFixed(2)} mm`;

/** 3D-print readiness checks. Thresholds are user settings, illustrative by default. */
export function checkPartPrintability(
  design: PartDesign,
  mesh: TriangleMesh,
  options: PrintCheckOptions = defaultPrintCheckOptions(),
): PartPrintabilityReport {
  validatePartDesign(design);
  assertPositive(options.minimumWallThickness_m, "minimumWallThickness_m");
  assertPositive(options.minimumWeb_m, "minimumWeb_m");
  if (!(options.maxOverhangAngle_rad > 0 && options.maxOverhangAngle_rad < Math.PI / 2)) {
    throw new RangeError("maximum overhang angle must be between 0 and 90 degrees");
  }
  const checks: Check[] = [wallCheck(design, options), webCheck(design, options), overhangCheck(mesh, options), ...clearanceChecks(design, options)];
  return { printable: checks.every((check) => check.state !== "fail"), checks };
}

function wallCheck(design: PartDesign, options: PrintCheckOptions): Check {
  const { top_m } = evaluatePart(design);
  const thicknesses: { value_m: number; where: string }[] = [];
  for (const feature of activeFeatures(design)) {
    if (feature.type === "extrude") thicknesses.push({ value_m: feature.depth_m, where: feature.name });
    if ((feature.type === "cut" || feature.type === "hole" || feature.type === "holePattern") && feature.depth.kind === "blind" && feature.depth.depth_m < top_m) {
      thicknesses.push({ value_m: top_m - feature.depth.depth_m, where: `floor under ${feature.name}` });
    }
  }
  const thinnest = thicknesses.reduce((best, item) => (item.value_m < best.value_m ? item : best));
  const ok = thinnest.value_m >= options.minimumWallThickness_m;
  return {
    id: "minimum-wall-thickness",
    state: ok ? "pass" : "warning",
    message: ok
      ? `Thinnest wall is ${mm(thinnest.value_m)} (${thinnest.where}), at least the ${mm(options.minimumWallThickness_m)} minimum.`
      : `${thinnest.where} is ${mm(thinnest.value_m)} thick, below the ${mm(options.minimumWallThickness_m)} minimum. Make it thicker or lower the minimum for your printer.`,
  };
}

/** Narrowest material bridge between holes, and between holes or cuts and the outline. */
function webCheck(design: PartDesign, options: PrintCheckOptions): Check {
  const { operations, footprint } = evaluatePart(design);
  let narrowest = Number.POSITIVE_INFINITY;
  let where = "";
  const consider = (gap_m: number, label: string): void => {
    if (gap_m < narrowest) {
      narrowest = gap_m;
      where = label;
    }
  };
  const circles = operations.flatMap((operation) => operation.circles.map((circle) => ({ ...circle, featureId: operation.featureId })));
  // Circle pairs: gap = |c₁ − c₂| − r₁ − r₂. Sorting by x lets the scan stop early.
  const sorted = [...circles].sort((a, b) => a.center.x - b.center.x);
  const largestRadius_m = Math.max(0, ...circles.map((circle) => circle.radius_m));
  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i]!;
    consider(distanceToLoops(a.center, footprint) - a.radius_m, `hole in ${a.featureId} to the part edge`);
    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = sorted[j]!;
      if (b.center.x - a.center.x - a.radius_m - largestRadius_m > narrowest) break;
      consider(Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) - a.radius_m - b.radius_m, `holes in ${a.featureId} and ${b.featureId}`);
    }
  }
  for (const operation of operations) {
    if (operation.kind !== "subtract" || operation.circles.length > 0) continue;
    for (const loop of operation.loops) {
      for (const vertex of loop) consider(distanceToLoops(vertex, footprint), `cut ${operation.featureId} to the part edge`);
    }
  }
  if (!Number.isFinite(narrowest)) {
    return { id: "minimum-web", state: "pass", message: "No holes or cuts, so there are no narrow webs." };
  }
  const ok = narrowest >= options.minimumWeb_m;
  return {
    id: "minimum-web",
    state: ok ? "pass" : "warning",
    message: ok
      ? `Narrowest web is ${mm(narrowest)} (${where}).`
      : `Web between ${where} is ${mm(narrowest)}, below the ${mm(options.minimumWeb_m)} minimum. Move the features apart or make them smaller.`,
  };
}

/**
 * A face needs support when it points downward more steeply than the
 * allowed overhang: with build direction u and unit normal n, the face's
 * overhang angle from vertical is 90° − acos(−n·u), so it is unsupported
 * when −n·u > sin(maxOverhang). Faces resting on the bed are excluded.
 */
function overhangCheck(mesh: TriangleMesh, options: PrintCheckOptions): Check {
  const axis = options.orientation === "flat" ? "z" : options.orientation === "side" ? "y" : "x";
  const bed = Math.min(...mesh.vertices_m.map((vertex) => vertex[axis]));
  const limit = Math.sin(options.maxOverhangAngle_rad);
  let area_m2 = 0;
  for (const [ia, ib, ic] of mesh.triangles) {
    const a = mesh.vertices_m[ia]!;
    const b = mesh.vertices_m[ib]!;
    const c = mesh.vertices_m[ic]!;
    if (Math.max(a[axis], b[axis], c[axis]) - bed <= defaults.print.bedContactTolerance_m) continue;
    const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
    const normal = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (length === 0) continue;
    if (-normal[axis] / length > limit) area_m2 += length / 2;
  }
  const degrees = (options.maxOverhangAngle_rad * 180) / Math.PI;
  return area_m2 === 0
    ? { id: "overhang", state: "pass", message: `No faces overhang more than ${degrees.toFixed(0)}° when printed ${options.orientation}.` }
    : {
      id: "overhang",
      state: "warning",
      message: `${(area_m2 * 1e6).toFixed(1)} mm² of faces overhang more than ${degrees.toFixed(0)}° when printed ${options.orientation}. Enable supports or print the part flat.`,
    };
}

function clearanceChecks(design: PartDesign, options: PrintCheckOptions): Check[] {
  const { fastener } = options;
  const checks: Check[] = [];
  for (const feature of activeFeatures(design)) {
    if (feature.type !== "hole" && feature.type !== "holePattern") continue;
    const diameter_m = feature.type === "hole" ? feature.diameter_m : feature.holeDiameter_m;
    let state: Check["state"] = "pass";
    let message = `${mm(diameter_m)} holes clear a ${fastener.name} (clearance ${mm(fastener.clearanceDiameter_m)}).`;
    if (diameter_m < fastener.threadMajorDiameter_m) {
      state = "warning";
      message = `${mm(diameter_m)} holes are smaller than the ${fastener.name} thread (${mm(fastener.threadMajorDiameter_m)}). The screw will not pass; enlarge them to ${mm(fastener.clearanceDiameter_m)} or plan to tap them.`;
    } else if (diameter_m < fastener.clearanceDiameter_m) {
      state = "warning";
      message = `${mm(diameter_m)} holes are a tight fit for a ${fastener.name}. Printed holes usually shrink, so enlarge them toward ${mm(fastener.clearanceDiameter_m)}.`;
    }
    checks.push({ id: `screw-clearance:${feature.id}`, state, message });
  }
  return checks;
}

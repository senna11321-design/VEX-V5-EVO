import { holePitch_m, placeAssembly, type Hole, type PartGeometryBackend, type RobotAssembly, type Vector3 } from "@evo/core";
import { newInstance } from "./commands.js";

/**
 * Drag-and-drop placement: where a part dragged from the library lands.
 * Pure functions so the snapping can be tested without a 3D view.
 * All lengths in metres.
 */

export interface PlanePoint {
  readonly x: number;
  readonly y: number;
}

/** Overlap below this (m) does not count as resting on a part; it stops a part beside another from landing on it. */
const FOOTPRINT_EPSILON_M = 1e-6;

/**
 * Snaps a point in the XY plane to the 0.5 in hole lattice through the hole
 * nearest to it. With no holes the lattice runs through the origin.
 */
export function snapToHoleLattice(point: PlanePoint, holes: readonly Vector3[], pitch_m: number = holePitch_m): PlanePoint {
  let anchor: PlanePoint = { x: 0, y: 0 };
  let best = Number.POSITIVE_INFINITY;
  for (const hole of holes) {
    const distance = Math.hypot(hole.x - point.x, hole.y - point.y);
    if (distance < best) {
      best = distance;
      anchor = hole;
    }
  }
  const snap = (value: number, origin: number) => origin + Math.round((value - origin) / pitch_m) * pitch_m;
  return { x: snap(point.x, anchor.x), y: snap(point.y, anchor.y) };
}

export interface DropPlacement {
  /** Instance origin (m). */
  readonly position_m: Vector3;
  /** Instance whose top the part rests on, or null for the floor. */
  readonly restingOn: string | null;
  /** The snapped hole of the dropped part, on the surface it rests on (m); where the drop marker is drawn. */
  readonly anchor_m: Vector3;
}

/** Holes whose axis is within about 25° of vertical: the ones that line up when parts are stacked. */
export const isVerticalHole = (hole: Hole) => Math.abs(hole.axis.z) > 0.9;

/**
 * Where `partId` lands when dropped at `point`: unrotated, moved so that one of
 * its vertical holes sits on the 0.5 in lattice of the robot's nearest
 * vertical hole, with its lowest face resting on the highest part under its
 * footprint (or on the floor, z = 0).
 */
export function dropPlacement(design: RobotAssembly, partId: string, point: PlanePoint, backend?: PartGeometryBackend): DropPlacement {
  const placed = placeAssembly(design, undefined, backend);
  const robotHoles = placed.flatMap((item) => [...item.worldHoles.values()].filter(isVerticalHole).map((hole) => hole.center));
  // Place the part at the origin on its own to measure its footprint, its holes, and how far its lowest face sits below its origin.
  const probe = placeAssembly({ ...design, instances: [newInstance("drop-probe", partId, { x: 0, y: 0, z: 0 })], fasteners: [], shafts: [], joints: [], mechanisms: [], poses: [] }, undefined, backend)[0];
  const probeBoxes = probe?.worldBoxes ?? [];
  const probeHoles = probe === undefined ? [] : [...probe.worldHoles.values()].filter(isVerticalHole).map((hole) => hole.center);
  // The part hole nearest its own origin is the one put on the lattice; with no vertical holes, the origin is.
  const offset = probeHoles.reduce<PlanePoint>((best, hole) => (Math.hypot(hole.x, hole.y) < Math.hypot(best.x, best.y) ? hole : best), probeHoles[0] ?? { x: 0, y: 0 });
  const snapped = snapToHoleLattice({ x: point.x + offset.x, y: point.y + offset.y }, robotHoles);
  const xy = { x: snapped.x - offset.x, y: snapped.y - offset.y };
  if (probeBoxes.length === 0) return { position_m: { x: xy.x, y: xy.y, z: 0 }, restingOn: null, anchor_m: { x: snapped.x, y: snapped.y, z: 0 } };
  const footprint = {
    minX: xy.x + Math.min(...probeBoxes.map((box) => box.min.x)), maxX: xy.x + Math.max(...probeBoxes.map((box) => box.max.x)),
    minY: xy.y + Math.min(...probeBoxes.map((box) => box.min.y)), maxY: xy.y + Math.max(...probeBoxes.map((box) => box.max.y)),
  };
  const bottom = Math.min(...probeBoxes.map((box) => box.min.z));
  let top = 0;
  let restingOn: string | null = null;
  for (const item of placed) {
    for (const box of item.worldBoxes) {
      const overlaps = box.min.x < footprint.maxX - FOOTPRINT_EPSILON_M && box.max.x > footprint.minX + FOOTPRINT_EPSILON_M
        && box.min.y < footprint.maxY - FOOTPRINT_EPSILON_M && box.max.y > footprint.minY + FOOTPRINT_EPSILON_M;
      if (overlaps && box.max.z > top) {
        top = box.max.z;
        restingOn = item.instance.id;
      }
    }
  }
  return { position_m: { x: xy.x, y: xy.y, z: top - bottom }, restingOn, anchor_m: { x: snapped.x, y: snapped.y, z: top } };
}

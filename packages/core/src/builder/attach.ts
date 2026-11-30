import defaults from "../../data/builder-defaults.json";
import type { PartGeometryBackend } from "../modeler/types.js";
import type { Vector3 } from "../physics/types.js";
import { placeAssembly, type HoleRef, type RobotAssembly } from "./assembly.js";
import { kitFor, kitNutId, kitQuantity, partLibrary, type PartDefinition } from "./library.js";

export interface AttachCandidate {
  /** Holes from the head side to the nut or threaded end. */
  readonly holes: readonly HoleRef[];
  readonly grip_m: number;
  readonly threadedEnd: boolean;
  /** Shortest kit screw that fits, or undefined if none is long enough. */
  readonly screwPartId?: string;
  readonly nutPartId?: string;
  readonly description: string;
}

const dot = (a: Vector3, b: Vector3) => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * Finds screw positions that join `instanceId` to touching neighbours: pairs
 * of coaxial holes whose faces meet (axial gap at most the alignment
 * tolerance). Each candidate suggests the shortest kit screw whose length
 * covers the clearance stack plus a nut, or reaches a threaded socket.
 */
export function findAttachCandidates(assembly: RobotAssembly, instanceId: string, backend?: PartGeometryBackend): readonly AttachCandidate[] {
  const placed = placeAssembly(assembly, undefined, backend);
  const self = placed.find((item) => item.instance.id === instanceId);
  if (self === undefined) return [];
  const used = new Set(assembly.fasteners.flatMap((fastener) => fastener.holes.map((ref) => `${ref.instance}:${ref.hole}`)));
  const tolerance = defaults.holeAlignmentTolerance_m;
  const kit = kitFor(assembly);
  const screws = partLibrary.filter((part) => part.family === "screw" && !part.locking && kitQuantity(kit, part.id) > 0)
    .sort((a, b) => a.length_m!.value - b.length_m!.value);
  const nut = partLibrary.find((part) => part.id === kitNutId(kit));
  const candidates: AttachCandidate[] = [];
  for (const [holeId, hole] of self.worldHoles) {
    if (hole.kind === "shaft-socket" || used.has(`${instanceId}:${holeId}`)) continue;
    for (const other of placed) {
      if (other.instance.id === instanceId) continue;
      for (const [otherId, otherHole] of other.worldHoles) {
        if (otherHole.kind === "shaft-socket" || used.has(`${other.instance.id}:${otherId}`)) continue;
        if (hole.kind === "threaded" && otherHole.kind === "threaded") continue;
        if (Math.abs(Math.abs(dot(hole.axis, otherHole.axis)) - 1) > 1e-6) continue;
        const d = { x: otherHole.center.x - hole.center.x, y: otherHole.center.y - hole.center.y, z: otherHole.center.z - hole.center.z };
        const along = dot(d, hole.axis);
        const radial = Math.hypot(d.x - hole.axis.x * along, d.y - hole.axis.y * along, d.z - hole.axis.z * along);
        if (radial > tolerance || Math.abs(Math.abs(along) - (hole.depth_m + otherHole.depth_m) / 2) > tolerance) continue;
        // A threaded socket is always the far end of the screw.
        const ordered = hole.kind === "threaded" ? [{ instance: other.instance.id, hole: otherId, h: otherHole }, { instance: instanceId, hole: holeId, h: hole }]
          : [{ instance: instanceId, hole: holeId, h: hole }, { instance: other.instance.id, hole: otherId, h: otherHole }];
        const threadedEnd = ordered[1]!.h.kind === "threaded";
        const grip = ordered.filter((entry) => entry.h.kind !== "threaded").reduce((sum, entry) => sum + entry.h.depth_m, 0) + (threadedEnd ? 0 : nut?.thickness_m?.value ?? 0);
        const screw: PartDefinition | undefined = screws.find((part) => part.length_m!.value > grip + (threadedEnd ? 0 : -1e-12));
        candidates.push({
          holes: ordered.map(({ instance, hole: id }) => ({ instance, hole: id })),
          grip_m: grip,
          threadedEnd,
          screwPartId: screw?.id,
          nutPartId: threadedEnd ? undefined : nut?.id,
          description: `${self.name} ${holeId} ↔ ${other.name} (${other.instance.id}) ${otherId}${threadedEnd ? ", into threaded socket" : ", with nut"}`,
        });
      }
    }
  }
  return candidates;
}

export interface ShaftCandidate {
  readonly hole: HoleRef;
  readonly description: string;
}

/** Holes and sockets on other parts that lie on a shaft's axis within its length. */
export function findShaftCandidates(assembly: RobotAssembly, shaftInstanceId: string, backend?: PartGeometryBackend): readonly ShaftCandidate[] {
  const placed = placeAssembly(assembly, undefined, backend);
  const shaft = placed.find((item) => item.instance.id === shaftInstanceId);
  if (shaft?.definition?.family !== "shaft") return [];
  const box = shaft.worldBoxes[0]!;
  const size = { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z };
  const along = size.x >= size.y && size.x >= size.z ? "x" : size.y >= size.z ? "y" : "z";
  const center = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 };
  const linked = new Set(assembly.shafts.filter((link) => link.shaftInstance === shaftInstanceId).flatMap((link) => link.holes.map((ref) => `${ref.instance}:${ref.hole}`)));
  const tolerance = defaults.holeAlignmentTolerance_m;
  const out: ShaftCandidate[] = [];
  for (const other of placed) {
    if (other.instance.id === shaftInstanceId) continue;
    for (const [id, hole] of other.worldHoles) {
      if (linked.has(`${other.instance.id}:${id}`) || hole.kind === "threaded" || Math.abs(Math.abs(hole.axis[along]) - 1) > 1e-6) continue;
      const off = (["x", "y", "z"] as const).filter((axis) => axis !== along).map((axis) => Math.abs(hole.center[axis] - center[axis]));
      if (off.every((value) => value <= tolerance) && hole.center[along] >= box.min[along] - tolerance && hole.center[along] <= box.max[along] + tolerance) {
        out.push({ hole: { instance: other.instance.id, hole: id }, description: `${other.name} (${other.instance.id}) ${id}` });
      }
    }
  }
  return out;
}

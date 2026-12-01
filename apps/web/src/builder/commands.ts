import {
  findPart,
  holePitch_m,
  placeAssembly,
  type AssemblyInstance,
  type AttachCandidate,
  type HoleRef,
  type MechanismKind,
  type PartGeometryBackend,
  type QuarterTurns,
  type RobotAssembly,
  type Vector3,
} from "@evo/core";

/**
 * Builder edits as pure functions over the robot document. Each returns a new
 * assembly; `app.ts` validates it, records it in the undo history and
 * announces it. Positions are in metres (SI, docs/CONVENTIONS.md).
 */

export type Axis = "x" | "y" | "z";

/** First free `${prefix}-N` id across every kind of item in the robot. */
export function nextId(design: RobotAssembly, prefix: string): string {
  const used = new Set([...design.instances, ...design.fasteners, ...design.shafts, ...design.joints, ...design.mechanisms, ...design.customParts, ...design.poses].map((item) => item.id));
  let index = 1;
  while (used.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

/** First free id for a new mechanism of this kind (ids are shared with parts). */
export function nextMechanismId(design: RobotAssembly, kind: MechanismKind): string {
  const prefix = kind.split("-")[0]!;
  let index = 1;
  const used = new Set([...design.mechanisms.map((mechanism) => mechanism.id), ...design.instances.map((instance) => instance.id)]);
  while (used.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

/** Where a part added from the library goes: at the origin, one hole pitch above the robot's highest point. */
export function abovePosition(design: RobotAssembly, backend?: PartGeometryBackend): Vector3 {
  const top = design.instances.length === 0 ? 0 : Math.max(...placeAssembly(design, undefined, backend).flatMap((item) => item.worldBoxes.map((box) => box.max.z)));
  return { x: 0, y: 0, z: top + holePitch_m };
}

/** A new library-part instance, unrotated. Motors start as mechanism motors (subsystem 3). */
export function newInstance(id: string, partId: string, position_m: Vector3): AssemblyInstance {
  return { id, partId, position_m, rotation: [0, 0, 0], ...(findPart(partId)?.family === "motor" ? { subsystem: 3 as const } : {}) };
}

export function addInstance(design: RobotAssembly, instance: AssemblyInstance): RobotAssembly {
  return { ...design, instances: [...design.instances, instance] };
}

export function updateInstance(design: RobotAssembly, id: string, update: (instance: AssemblyInstance) => AssemblyInstance): RobotAssembly {
  return { ...design, instances: design.instances.map((instance) => (instance.id === id ? update(instance) : instance)) };
}

/** Moves a part by `delta_m` along one axis. Relative moves keep hole alignment made by mating; they never snap to an absolute grid. */
export function moveInstance(design: RobotAssembly, id: string, axis: Axis, delta_m: number): RobotAssembly {
  return updateInstance(design, id, (instance) => ({ ...instance, position_m: { ...instance.position_m, [axis]: instance.position_m[axis] + delta_m } }));
}

/** Turns a part a quarter turn about X (0), Y (1) or Z (2). */
export function rotateInstance(design: RobotAssembly, id: string, index: 0 | 1 | 2): RobotAssembly {
  return updateInstance(design, id, (instance) => {
    const rotation = [...instance.rotation] as [number, number, number];
    rotation[index] = (rotation[index] + 1) % 4;
    return { ...instance, rotation: rotation as unknown as QuarterTurns };
  });
}

/** Deletes a part with its screws, shaft links and pose overrides, and any joint it leaves without a pivot, drive or moving part. */
export function removeInstance(design: RobotAssembly, id: string): RobotAssembly {
  return {
    ...design,
    instances: design.instances.filter((instance) => instance.id !== id),
    fasteners: design.fasteners.filter((fastener) => !fastener.holes.some((ref) => ref.instance === id)),
    shafts: design.shafts.filter((shaft) => shaft.shaftInstance !== id).map((shaft) => ({ ...shaft, holes: shaft.holes.filter((ref) => ref.instance !== id) })),
    poses: design.poses.map((pose) => ({ ...pose, overrides: pose.overrides.filter((entry) => entry.instance !== id) })),
    // Joints lose the part; a joint left with nothing to move, or whose pivot or drive was deleted, goes too.
    joints: design.joints
      .map((joint) => ({ ...joint, moving: joint.moving.filter((moving) => moving !== id) }))
      .filter((joint) => joint.moving.length > 0 && !("track" in joint.on && joint.on.track === id) && !(joint.drive !== undefined && ("motor" in joint.drive ? joint.drive.motor : joint.drive.cylinder) === id))
      .filter((joint) => !("shaft" in joint.on) || design.shafts.some((shaft) => shaft.id === (joint.on as { shaft: string }).shaft && shaft.shaftInstance !== id)),
  };
}

/** Adds the screw (and nut) an attach candidate suggests. The candidate must have a screw. */
export function addFastener(design: RobotAssembly, candidate: AttachCandidate & { readonly screwPartId: string }): RobotAssembly {
  return { ...design, fasteners: [...design.fasteners, { id: nextId(design, "screw"), screwPartId: candidate.screwPartId, holes: candidate.holes, ...(candidate.nutPartId === undefined ? {} : { nutPartId: candidate.nutPartId }) }] };
}

/** Links a shaft through holes on its axis, adding to any link it already has. */
export function linkShaft(design: RobotAssembly, shaftInstance: string, holes: readonly HoleRef[]): RobotAssembly {
  const others = design.shafts.filter((shaft) => shaft.shaftInstance !== shaftInstance);
  const existing = design.shafts.find((shaft) => shaft.shaftInstance === shaftInstance);
  return { ...design, shafts: [...others, { id: existing?.id ?? nextId(design, "axle"), shaftInstance, holes: [...(existing?.holes ?? []), ...holes] }] };
}

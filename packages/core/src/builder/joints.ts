import defaults from "../../data/builder-defaults.json";
import type { Vector3 } from "../physics/types.js";
import type { Joint, PlacedInstance, RobotAssembly } from "./assembly.js";
import type { Box, Hole } from "./library.js";

/** Joint positions by joint id: radians (revolute) or metres (linear). Missing joints are at 0. */
export type JointState = Readonly<Record<string, number>>;

/** p ↦ R·p + t, with R a 3×3 row-major rotation. */
export interface RigidTransform {
  readonly r: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
  readonly t: Vector3;
}

const identity: RigidTransform = { r: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: { x: 0, y: 0, z: 0 } };

const rotateBy = (r: RigidTransform["r"], p: Vector3): Vector3 => ({
  x: r[0][0] * p.x + r[0][1] * p.y + r[0][2] * p.z,
  y: r[1][0] * p.x + r[1][1] * p.y + r[1][2] * p.z,
  z: r[2][0] * p.x + r[2][1] * p.y + r[2][2] * p.z,
});

export const applyTransform = (transform: RigidTransform, p: Vector3): Vector3 => {
  const q = rotateBy(transform.r, p);
  return { x: q.x + transform.t.x, y: q.y + transform.t.y, z: q.z + transform.t.z };
};

/** a ∘ b: apply b first, then a. */
function compose(a: RigidTransform, b: RigidTransform): RigidTransform {
  const r = [0, 1, 2].map((i) => [0, 1, 2].map((j) => a.r[i]![0] * b.r[0]![j]! + a.r[i]![1] * b.r[1]![j]! + a.r[i]![2] * b.r[2]![j]!)) as unknown as RigidTransform["r"];
  return { r, t: applyTransform(a, b.t) };
}

/**
 * Transform of one joint at position q, in the assembly frame at the stored
 * (q = 0) configuration.
 * Revolute: Rodrigues rotation by q about unit axis k through origin o:
 *   R = I + sin q·K + (1 − cos q)·K², p' = R·(p − o) + o.
 * Linear: p' = p + q·k.
 */
export function jointTransform(joint: Joint, q: number): RigidTransform {
  const k = joint.axis;
  if (joint.kind === "linear") return { r: identity.r, t: { x: k.x * q, y: k.y * q, z: k.z * q } };
  const s = Math.sin(q);
  const c1 = 1 - Math.cos(q);
  const K = [[0, -k.z, k.y], [k.z, 0, -k.x], [-k.y, k.x, 0]];
  const K2 = [0, 1, 2].map((i) => [0, 1, 2].map((j) => K[i]![0]! * K[0]![j]! + K[i]![1]! * K[1]![j]! + K[i]![2]! * K[2]![j]!));
  const r = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + s * K[i]![j]! + c1 * K2[i]![j]!)) as unknown as RigidTransform["r"];
  const o = joint.origin_m;
  const ro = rotateBy(r, o);
  return { r, t: { x: o.x - ro.x, y: o.y - ro.y, z: o.z - ro.z } };
}

/** The instance a joint turns or slides on (its pivot). */
export function jointPivot(assembly: RobotAssembly, joint: Joint): string | undefined {
  return "track" in joint.on ? joint.on.track : assembly.shafts.find((shaft) => shaft.id === (joint.on as { shaft: string }).shaft)?.shaftInstance;
}

/** Joint that moves each instance directly. */
export function jointOfInstance(assembly: RobotAssembly): ReadonlyMap<string, Joint> {
  const map = new Map<string, Joint>();
  for (const joint of assembly.joints) for (const id of joint.moving) map.set(id, joint);
  return map;
}

/** The chain of joints that move an instance, innermost first. Validation guarantees no loops. */
export function jointChain(assembly: RobotAssembly, instanceId: string, byInstance = jointOfInstance(assembly)): readonly Joint[] {
  const chain: Joint[] = [];
  let joint = byInstance.get(instanceId);
  while (joint !== undefined && !chain.includes(joint)) {
    chain.push(joint);
    const pivot = jointPivot(assembly, joint);
    joint = pivot === undefined ? undefined : byInstance.get(pivot);
  }
  return chain;
}

/**
 * World transform for every instance moved by a joint. An instance on an
 * inner joint also follows every joint its pivot hangs from:
 * T = T_outer ∘ … ∘ T_inner. Positions outside a joint's limits are an error.
 */
export function instanceTransforms(assembly: RobotAssembly, state: JointState): ReadonlyMap<string, RigidTransform> {
  for (const [id, q] of Object.entries(state)) {
    const joint = assembly.joints.find((candidate) => candidate.id === id);
    if (joint === undefined) throw new RangeError(`joint ${id} does not exist`);
    if (!Number.isFinite(q) || q < joint.limits[0] - 1e-12 || q > joint.limits[1] + 1e-12) {
      throw new RangeError(`joint ${id} position ${q} is outside its limits [${joint.limits[0]}, ${joint.limits[1]}]`);
    }
  }
  const byInstance = jointOfInstance(assembly);
  const result = new Map<string, RigidTransform>();
  for (const id of byInstance.keys()) {
    let total = identity;
    for (const joint of jointChain(assembly, id, byInstance)) total = compose(jointTransform(joint, state[joint.id] ?? 0), total);
    result.set(id, total);
  }
  return result;
}

function transformBox(box: Box, transform: RigidTransform): Box {
  const corners: Vector3[] = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(applyTransform(transform, { x, y, z }));
  return {
    min: { x: Math.min(...corners.map((p) => p.x)), y: Math.min(...corners.map((p) => p.y)), z: Math.min(...corners.map((p) => p.z)) },
    max: { x: Math.max(...corners.map((p) => p.x)), y: Math.max(...corners.map((p) => p.y)), z: Math.max(...corners.map((p) => p.z)) },
  };
}

/**
 * Moves placed instances to a joint state.
 *
 * APPROXIMATION: A part turned by a revolute joint to an angle that is not a
 * multiple of 90° is represented by the axis-aligned box around its rotated
 * boxes (Description); interference and size checks work on boxes (Reason).
 * Its size and overlaps are over-estimated by up to √2 in the turned plane
 * (Impact), which errs on the side of reporting a rule problem.
 */
export function applyJointState(assembly: RobotAssembly, placed: readonly PlacedInstance[], state: JointState): readonly PlacedInstance[] {
  if (assembly.joints.length === 0) return placed;
  const transforms = instanceTransforms(assembly, state);
  return placed.map((item) => {
    const transform = transforms.get(item.instance.id);
    if (transform === undefined) return item;
    const worldHoles = new Map<string, Hole>([...item.worldHoles].map(([id, hole]) => [id, { ...hole, center: applyTransform(transform, hole.center), axis: rotateBy(transform.r, hole.axis) }]));
    return { ...item, worldBoxes: item.worldBoxes.map((box) => transformBox(box, transform)), worldHoles, centerOfMass_m: applyTransform(transform, item.centerOfMass_m), jointMotion: transform };
  });
}

/** Sample positions for one joint: both limits, 0, and interior steps (revolute every `jointSampleStep_rad`, linear only limits). */
function jointSamples(joint: Joint): readonly number[] {
  const [low, high] = joint.limits;
  const values = new Set([low, 0, high]);
  if (joint.kind === "revolute") {
    const step = defaults.jointSampleStep_rad;
    // Integer steps avoid accumulated rounding adding a sample next to the upper limit.
    for (let i = 1; low + i * step < high - 1e-9; i += 1) values.add(low + i * step);
  }
  return [...values].sort((a, b) => a - b);
}

export interface JointSweep {
  readonly states: readonly JointState[];
  /** True when every combination was sampled; false when the count cap forced per-joint sampling. */
  readonly complete: boolean;
}

/**
 * Joint states that expansion checks (SG2/SG3) visit: every combination of
 * each joint's samples, or, above `maxJointSweepStates`, each joint swept on
 * its own with the others at both of their limits.
 *
 * APPROXIMATION: A revolute joint is sampled every `jointSampleStep_rad`
 * (Description); the exact extreme angle depends on part shape (Reason). A
 * part can reach slightly further between samples, by at most
 * r·(1 − cos(step/2)) for a point at radius r (Impact; 1.7 % of r at 15°).
 */
export function jointSweep(assembly: RobotAssembly): JointSweep {
  const joints = assembly.joints;
  if (joints.length === 0) return { states: [{}], complete: true };
  const samples = joints.map(jointSamples);
  const total = samples.reduce((product, list) => product * list.length, 1);
  if (total <= defaults.maxJointSweepStates) {
    let states: JointState[] = [{}];
    joints.forEach((joint, index) => {
      states = states.flatMap((state) => samples[index]!.map((q) => ({ ...state, [joint.id]: q })));
    });
    return { states, complete: true };
  }
  const states: JointState[] = [];
  for (const corner of [0, 1] as const) {
    joints.forEach((joint, index) => {
      const others = Object.fromEntries(joints.filter((other) => other !== joint).map((other) => [other.id, other.limits[corner]]));
      for (const q of samples[index]!) states.push({ ...others, [joint.id]: q });
    });
  }
  return { states, complete: false };
}

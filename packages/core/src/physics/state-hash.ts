import type { Quaternion } from "./rapier-world.js";
import type { Vector3 } from "./types.js";

/** One body's pose as it goes into a state hash. */
export interface HashablePose {
  readonly id: string;
  readonly position_m: Vector3;
  readonly rotation: Quaternion;
}

export interface StateHashOptions {
  /** Position grid, metres. Default 1 µm. */
  readonly positionQuantum_m?: number;
  /** Quaternion component grid (unitless). Default 1e-6. */
  readonly rotationQuantum?: number;
}

/**
 * Hashing grids. These are not physical values: they only decide which
 * digits of a pose the replay hash looks at. The determinism check expects
 * bit-identical states, so the grids are fine; they exist so the golden hash
 * does not depend on how a float prints, and so -0 and +0 hash the same.
 */
export const DEFAULT_POSITION_QUANTUM_M = 1e-6;
export const DEFAULT_ROTATION_QUANTUM = 1e-6;

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/**
 * Quantises every pose (position to `positionQuantum_m`, quaternion
 * components to `rotationQuantum`, with q and −q folded together so w ≥ 0),
 * sorts by id, and returns a 64-bit FNV-1a hash as 16 hex digits.
 *
 * Integer rounding and BigInt arithmetic are exact on every platform, so the
 * hash itself adds no cross-platform difference.
 */
export function hashPoses(poses: readonly HashablePose[], options: StateHashOptions = {}): string {
  const p = options.positionQuantum_m ?? DEFAULT_POSITION_QUANTUM_M;
  const r = options.rotationQuantum ?? DEFAULT_ROTATION_QUANTUM;
  if (!(p > 0) || !(r > 0)) throw new RangeError("hash quanta must be positive");
  const sorted = [...poses].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let hash = FNV_OFFSET;
  const feed = (text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      hash ^= BigInt(text.charCodeAt(i));
      hash = (hash * FNV_PRIME) & MASK_64;
    }
  };
  for (const pose of sorted) {
    const q = pose.rotation;
    const sign = q.w < 0 ? -1 : 1;
    const values = [
      quantise(pose.position_m.x, p),
      quantise(pose.position_m.y, p),
      quantise(pose.position_m.z, p),
      quantise(sign * q.x, r),
      quantise(sign * q.y, r),
      quantise(sign * q.z, r),
      quantise(sign * q.w, r),
    ];
    feed(`${pose.id}:${values.join(",")};`);
  }
  return hash.toString(16).padStart(16, "0");
}

/** Rounds to the nearest grid step; never returns -0; rejects non-finite values. */
export function quantise(value: number, quantum: number): number {
  if (!Number.isFinite(value)) throw new RangeError(`cannot hash a non-finite value: ${value}`);
  const n = Math.round(value / quantum);
  return n === 0 ? 0 : n;
}

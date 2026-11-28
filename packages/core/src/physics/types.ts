/** A world-space vector in SI units. */
export interface Vector3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Kernel-neutral physical result for a modeled part; dimensions are its bounds. */
export interface PhysicsPartDescriptor {
  readonly id: string;
  readonly mass_kg: number;
  readonly dimensions_m: Vector3;
  readonly centerOfMassOffset_m: Vector3;
}

/** Configuration passed to every physics world; timestep and gravity are SI. */
export interface PhysicsWorldConfig {
  readonly schemaVersion: 1;
  readonly fixedTimestep_s: number;
  readonly gravity_m_s2: Vector3;
  readonly solverIterations: number;
  readonly maxCcdSubsteps: number;
}

/** Reject invalid physical configuration before it reaches the engine. */
export function validateWorldConfig(config: PhysicsWorldConfig): void {
  assertPositive(config.fixedTimestep_s, "fixedTimestep_s");
  assertPositiveInteger(config.solverIterations, "solverIterations");
  assertPositiveInteger(config.maxCcdSubsteps, "maxCcdSubsteps");
  assertFinite(config.gravity_m_s2.x, "gravity_m_s2.x");
  assertFinite(config.gravity_m_s2.y, "gravity_m_s2.y");
  assertFinite(config.gravity_m_s2.z, "gravity_m_s2.z");
}

export function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be finite`);
  }
}

export function assertPositive(value: number, name: string): void {
  assertFinite(value, name);
  if (value <= 0) {
    throw new RangeError(`${name} must be greater than zero`);
  }
}

export function assertNonNegative(value: number, name: string): void {
  assertFinite(value, name);
  if (value < 0) {
    throw new RangeError(`${name} must not be negative`);
  }
}

export function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
}

import { assertNonNegative, assertPositive, type Vector3 } from "./types.js";

export type WheelType = "standard" | "omni" | "mecanum";

export interface WheelModel {
  readonly id: string;
  readonly type: WheelType;
  readonly radius_m: number;
  /** Ground-plane unit vector in the wheel's forward traction direction. */
  readonly tractionDirection: Vector3;
  /** Omni/mecanum roller contact reduction; standard wheels use one. */
  readonly lateralFrictionScale: number;
}

export interface FrictionCoefficients {
  readonly staticCoefficient: number;
  readonly kineticCoefficient: number;
}

export interface WheelContactInput {
  readonly wheelAngularSpeed_rad_s: number;
  readonly groundSpeedAlongTraction_m_s: number;
  readonly normalLoad_N: number;
  readonly requestedTraction_N: number;
  readonly friction: FrictionCoefficients;
}

export interface WheelContactOutput {
  readonly slipSpeed_m_s: number;
  readonly traction_N: number;
  readonly frictionLimit_N: number;
  readonly slipping: boolean;
}

/**
 * Computes surface slip and Coulomb-limited traction along the configured wheel
 * direction. Contact coefficients come from a material-pair record.
 */
export function computeWheelContact(
  wheel: WheelModel,
  input: WheelContactInput,
): WheelContactOutput {
  validateWheel(wheel);
  assertNonNegative(input.normalLoad_N, "normalLoad_N");
  assertNonNegative(input.friction.staticCoefficient, "staticCoefficient");
  assertNonNegative(input.friction.kineticCoefficient, "kineticCoefficient");
  if (input.friction.kineticCoefficient > input.friction.staticCoefficient) {
    throw new RangeError("kinetic friction must not exceed static friction");
  }
  if (
    !Number.isFinite(input.wheelAngularSpeed_rad_s) ||
    !Number.isFinite(input.groundSpeedAlongTraction_m_s) ||
    !Number.isFinite(input.requestedTraction_N)
  ) {
    throw new RangeError("wheel speeds and requested traction must be finite");
  }

  const slipSpeed_m_s =
    wheel.radius_m * input.wheelAngularSpeed_rad_s -
    input.groundSpeedAlongTraction_m_s;
  const directionScale = wheel.type === "standard" ? 1 : wheel.lateralFrictionScale;
  const staticLimit_N =
    input.friction.staticCoefficient * input.normalLoad_N * directionScale;
  const kineticLimit_N =
    input.friction.kineticCoefficient * input.normalLoad_N * directionScale;
  const atRest = slipSpeed_m_s === 0;
  // APPROXIMATION: Each wheel has one traction direction; roller contact and load transfer are not solved here.
  const staticCapacityExceeded = Math.abs(input.requestedTraction_N) > staticLimit_N;
  const slipping = !atRest || staticCapacityExceeded;
  const limit_N = slipping ? kineticLimit_N : staticLimit_N;
  const slipDirection = Math.sign(slipSpeed_m_s || input.requestedTraction_N);

  return {
    slipSpeed_m_s,
    traction_N: slipping
      ? slipDirection * Math.min(Math.abs(input.requestedTraction_N), limit_N)
      : input.requestedTraction_N,
    frictionLimit_N: limit_N,
    slipping,
  };
}

/**
 * Returns ideal Mecanum inverse kinematics in SI using configured signs/geometry.
 */
export function mecanumWheelSpeeds(
  chassis: {
    readonly forwardSpeed_m_s: number;
    readonly lateralSpeed_m_s: number;
    readonly yawRate_rad_s: number;
  },
  geometry: {
    readonly wheelRadius_m: number;
    /** Sum of the robot's half wheelbase and half track width. */
    readonly yawLeverArm_m: number;
    /** Per-wheel roller signs in front-left, front-right, rear-left, rear-right order. */
    readonly rollerSigns: readonly [number, number, number, number];
    /** Yaw contribution signs in front-left, front-right, rear-left, rear-right order. */
    readonly yawSigns: readonly [number, number, number, number];
  },
): readonly [number, number, number, number] {
  assertPositive(geometry.wheelRadius_m, "wheelRadius_m");
  assertNonNegative(geometry.yawLeverArm_m, "yawLeverArm_m");
  const values = [
    chassis.forwardSpeed_m_s,
    chassis.lateralSpeed_m_s,
    chassis.yawRate_rad_s,
  ];
  if (values.some((value) => !Number.isFinite(value))) {
    throw new RangeError("chassis velocities must be finite");
  }
  if (
    [...geometry.rollerSigns, ...geometry.yawSigns].some(
      (sign) => sign !== -1 && sign !== 1,
    )
  ) {
    throw new RangeError("rollerSigns and yawSigns must contain only -1 or 1");
  }

  const { forwardSpeed_m_s, lateralSpeed_m_s, yawRate_rad_s } = chassis;
  // APPROXIMATION: Rigid rollers and symmetric geometry are assumed; wheel slip is handled separately.
  const yawSpeed_m_s = yawRate_rad_s * geometry.yawLeverArm_m;
  const [frontLeft, frontRight, rearLeft, rearRight] = geometry.rollerSigns;
  const [frontLeftYaw, frontRightYaw, rearLeftYaw, rearRightYaw] =
    geometry.yawSigns;
  return [
    (forwardSpeed_m_s + frontLeft * lateralSpeed_m_s + frontLeftYaw * yawSpeed_m_s) /
      geometry.wheelRadius_m,
    (forwardSpeed_m_s + frontRight * lateralSpeed_m_s + frontRightYaw * yawSpeed_m_s) /
      geometry.wheelRadius_m,
    (forwardSpeed_m_s + rearLeft * lateralSpeed_m_s + rearLeftYaw * yawSpeed_m_s) /
      geometry.wheelRadius_m,
    (forwardSpeed_m_s + rearRight * lateralSpeed_m_s + rearRightYaw * yawSpeed_m_s) /
      geometry.wheelRadius_m,
  ];
}

function validateWheel(wheel: WheelModel): void {
  if (wheel.id.length === 0) throw new RangeError("wheel id must not be empty");
  assertPositive(wheel.radius_m, "radius_m");
  assertNonNegative(wheel.lateralFrictionScale, "lateralFrictionScale");
  const { x, y, z } = wheel.tractionDirection;
  if (![x, y, z].every(Number.isFinite) || z !== 0) {
    throw new RangeError("tractionDirection must be finite and in the ground plane");
  }
  const magnitude = Math.hypot(x, y);
  if (magnitude === 0) throw new RangeError("tractionDirection must be non-zero");
}

import { assertNonNegative, assertPositive } from "./types.js";

export interface FastenerStrength {
  readonly tension_N: number;
  readonly shear_N: number;
  readonly torque_Nm: number;
}

/** Loads are the magnitudes carried by one connection during one tick. */
export interface ConnectionLoad {
  readonly tension_N?: number;
  readonly shear_N?: number;
  readonly torque_Nm?: number;
  readonly tensionImpulse_Ns?: number;
  readonly shearImpulse_Ns?: number;
  readonly torqueImpulse_Nms?: number;
}

export interface DamagePreset {
  readonly id: "arcade" | "realistic";
  readonly strengthMultiplier: number;
  readonly warningFraction: number;
}

export type ConnectionDamageState = "intact" | "near-failure" | "broken";

export interface ConnectionDamageResult {
  readonly state: ConnectionDamageState;
  readonly tensionRatio: number;
  readonly shearRatio: number;
  readonly torqueRatio: number;
  readonly breakingChannel?: "tension" | "shear" | "torque";
}

/**
 * Converts impulse to average force over the fixed tick, then compares each
 * load component with its configured strength. A threshold is inclusive.
 */
export function assessConnectionDamage(
  strength: FastenerStrength,
  load: ConnectionLoad,
  timestep_s: number,
  preset: DamagePreset,
): ConnectionDamageResult {
  assertPositive(timestep_s, "timestep_s");
  assertPositive(strength.tension_N, "strength.tension_N");
  assertPositive(strength.shear_N, "strength.shear_N");
  assertPositive(strength.torque_Nm, "strength.torque_Nm");
  assertPositive(preset.strengthMultiplier, "strengthMultiplier");
  if (preset.warningFraction <= 0 || preset.warningFraction >= 1) {
    throw new RangeError("warningFraction must be between zero and one");
  }

  const tension_N = maximumLoad(
    load.tension_N,
    load.tensionImpulse_Ns,
    timestep_s,
    "tension",
  );
  // APPROXIMATION: Supplied loads are checked directly; geometry-based stress distribution is deferred.
  const shear_N = maximumLoad(
    load.shear_N,
    load.shearImpulse_Ns,
    timestep_s,
    "shear",
  );
  const torque_Nm = maximumLoad(
    load.torque_Nm,
    load.torqueImpulse_Nms,
    timestep_s,
    "torque",
  );

  const tensionRatio = tension_N / (strength.tension_N * preset.strengthMultiplier);
  const shearRatio = shear_N / (strength.shear_N * preset.strengthMultiplier);
  const torqueRatio = torque_Nm / (strength.torque_Nm * preset.strengthMultiplier);
  const ratios = [
    ["tension", tensionRatio],
    ["shear", shearRatio],
    ["torque", torqueRatio],
  ] as const;
  const exceeded = ratios.find(([, ratio]) => ratio >= 1);
  const maximumRatio = Math.max(tensionRatio, shearRatio, torqueRatio);

  if (exceeded !== undefined) {
    return {
      state: "broken",
      tensionRatio,
      shearRatio,
      torqueRatio,
      breakingChannel: exceeded[0],
    };
  }

  return {
    state:
      maximumRatio >= preset.warningFraction ? "near-failure" : "intact",
    tensionRatio,
    shearRatio,
    torqueRatio,
  };
}

function maximumLoad(
  direct: number | undefined,
  impulse: number | undefined,
  timestep_s: number,
  name: string,
): number {
  if (direct !== undefined) assertNonNegative(direct, `${name} load`);
  if (impulse !== undefined) assertNonNegative(impulse, `${name} impulse`);
  return Math.max(direct ?? 0, (impulse ?? 0) / timestep_s);
}

export interface PartDamageThresholds {
  readonly yieldStress_Pa: number;
  readonly breakStress_Pa: number;
  readonly bendMoment_Nm: number;
}

export type PartDamageState = "intact" | "yielded" | "broken";

/** Compares supplied material stress and moment with data-defined limits. */
export function assessPartDamage(
  thresholds: PartDamageThresholds,
  stress_Pa: number,
  bendMoment_Nm: number,
): PartDamageState {
  assertNonNegative(stress_Pa, "stress_Pa");
  assertNonNegative(bendMoment_Nm, "bendMoment_Nm");
  if (stress_Pa >= thresholds.breakStress_Pa) return "broken";
  if (
    stress_Pa >= thresholds.yieldStress_Pa ||
    bendMoment_Nm >= thresholds.bendMoment_Nm
  ) {
    return "yielded";
  }
  return "intact";
}

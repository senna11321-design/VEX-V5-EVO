import { assertNonNegative, assertPositive } from "./types.js";

export interface EncoderModel {
  readonly ticksPerRevolution: number;
}

export interface GyroModel {
  readonly bias_rad_s: number;
  readonly driftRate_rad_s2: number;
  readonly noiseAmplitude_rad_s: number;
}

export interface GyroState {
  readonly drift_rad_s: number;
  readonly randomState: number;
}

export interface DistanceModel {
  readonly minimumRange_m: number;
  readonly maximumRange_m: number;
  readonly noiseAmplitude_m: number;
}

export interface DistanceReading {
  readonly distance_m: number | null;
  readonly randomState: number;
}

/** Quantizes angular position to the sensor's data-defined encoder resolution. */
export function readEncoderTicks(
  angle_rad: number,
  model: EncoderModel,
): number {
  assertPositive(model.ticksPerRevolution, "ticksPerRevolution");
  if (!Number.isSafeInteger(model.ticksPerRevolution)) {
    throw new RangeError("ticksPerRevolution must be an integer");
  }
  if (!Number.isFinite(angle_rad)) throw new RangeError("angle_rad must be finite");
  return Math.round((angle_rad / (2 * Math.PI)) * model.ticksPerRevolution);
}

/**
 * Adds configured bias, linear drift, and repeatable seeded noise to angular rate.
 */
export function readGyroRate(
  trueRate_rad_s: number,
  model: GyroModel,
  state: GyroState,
  timestep_s: number,
): { readonly rate_rad_s: number; readonly nextState: GyroState } {
  assertNonNegative(model.driftRate_rad_s2, "driftRate_rad_s2");
  assertNonNegative(model.noiseAmplitude_rad_s, "noiseAmplitude_rad_s");
  assertNonNegative(timestep_s, "timestep_s");
  if (!Number.isFinite(model.bias_rad_s) || !Number.isFinite(trueRate_rad_s)) {
    throw new RangeError("gyro rates and bias must be finite");
  }
  const nextDrift_rad_s = state.drift_rad_s + model.driftRate_rad_s2 * timestep_s;
  const random = nextRandom(state.randomState);
  // APPROXIMATION: Uniform noise is used because no V5 IMU noise distribution is published.
  const noise = (random.value * 2 - 1) * model.noiseAmplitude_rad_s;
  return {
    rate_rad_s: trueRate_rad_s + model.bias_rad_s + nextDrift_rad_s + noise,
    nextState: { drift_rad_s: nextDrift_rad_s, randomState: random.state },
  };
}

/**
 * Returns a noisy distance reading, or null when truth is out of range.
 */
export function readDistance(
  trueDistance_m: number,
  model: DistanceModel,
  randomState: number,
): DistanceReading {
  assertNonNegative(model.minimumRange_m, "minimumRange_m");
  assertPositive(model.maximumRange_m, "maximumRange_m");
  assertNonNegative(model.noiseAmplitude_m, "noiseAmplitude_m");
  assertNonNegative(trueDistance_m, "trueDistance_m");
  if (model.maximumRange_m <= model.minimumRange_m) {
    throw new RangeError("maximumRange_m must exceed minimumRange_m");
  }
  const random = nextRandom(randomState);
  if (
    trueDistance_m < model.minimumRange_m ||
    trueDistance_m > model.maximumRange_m
  ) {
    return { distance_m: null, randomState: random.state };
  }
  // APPROXIMATION: Uniform noise is used because no V5 ultrasonic noise distribution is published.
  const noise = (random.value * 2 - 1) * model.noiseAmplitude_m;
  const measured = trueDistance_m + noise;
  return {
    distance_m: Math.min(
      model.maximumRange_m,
      Math.max(model.minimumRange_m, measured),
    ),
    randomState: random.state,
  };
}

/** Xorshift32 PRNG: fixed integer operations yield repeatable sensor noise. */
export function nextRandom(randomState: number): {
  readonly value: number;
  readonly state: number;
} {
  if (!Number.isSafeInteger(randomState) || randomState < 0 || randomState > 0xffffffff) {
    throw new RangeError("randomState must be an unsigned 32-bit integer");
  }
  if (randomState === 0) return { value: 0.5, state: 0 };
  let value = randomState >>> 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  value >>>= 0;
  return { value: value / 0x100000000, state: value };
}

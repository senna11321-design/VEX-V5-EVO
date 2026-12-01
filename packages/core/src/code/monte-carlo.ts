import sim from "../../data/games/override-sim.json";
import { nextRandom } from "../physics/sensors.js";
import { datan2, dcos, dsin } from "../physics/det-math.js";

/**
 * Monte Carlo tester (Step 5): run an autonomous routine N times with small
 * seeded variations and report how often it succeeds, with a confidence
 * interval. Trial 0 is the unvaried run; the others vary the start pose,
 * each motor's strength and the sensor-noise seed (values in
 * override-sim.json "monteCarlo").
 */
export const MONTE_CARLO = sim.monteCarlo;
/** The red robot's standard start pose: the unvaried trial starts here. */
export const NOMINAL_START: Pose2 = sim.startPoses.red;
/** Where beginner lessons start: open floor, so a lesson's square never turns into a Goal. */
export const LESSON_START: Pose2 = sim.startPoses.lesson;

export interface Pose2 {
  readonly x_m: number;
  readonly y_m: number;
  readonly heading_rad: number;
}

export interface Variation {
  readonly index: number;
  readonly start: Pose2;
  /** Port → multiplier on that motor's command. */
  readonly motorGain: Readonly<Record<number, number>>;
  /** Sensor-noise seed for the bridge (non-zero 32-bit). */
  readonly sensorSeed: number;
}

export interface TrialResult {
  readonly index: number;
  readonly end: Pose2;
  readonly score: number;
  /** Set when the program raised an error. */
  readonly error?: string;
}

export type Criterion =
  | { readonly kind: "nearNominal"; readonly tolerance_mm: number; readonly tolerance_deg: number }
  | { readonly kind: "score"; readonly atLeast: number };

/** Trial variations, deterministic for a seed. Trial 0 has none. */
export function variations(runs: number, seed: number, ports: readonly number[], nominal: Pose2): Variation[] {
  let state = seed >>> 0 || 1;
  const uniform = (half: number) => {
    const r = nextRandom(state);
    state = r.state;
    return (r.value * 2 - 1) * half;
  };
  const out: Variation[] = [];
  for (let i = 0; i < runs; i += 1) {
    if (i === 0) {
      out.push({ index: 0, start: nominal, motorGain: Object.fromEntries(ports.map((p) => [p, 1])), sensorSeed: sim.sensors.seed });
      continue;
    }
    const start = {
      x_m: nominal.x_m + uniform(MONTE_CARLO.startJitter_m),
      y_m: nominal.y_m + uniform(MONTE_CARLO.startJitter_m),
      heading_rad: nominal.heading_rad + (uniform(MONTE_CARLO.headingJitter_deg) * Math.PI) / 180,
    };
    const motorGain = Object.fromEntries(ports.map((p) => [p, 1 + uniform(MONTE_CARLO.motorGainJitter)]));
    out.push({ index: i, start, motorGain, sensorSeed: ((sim.sensors.seed + i * 0x9e3779b9) >>> 0) || 1 });
  }
  return out;
}

/**
 * Wilson score interval for a success proportion (better than the normal
 * approximation for small N or rates near 0 or 1).
 * Centre (p + z²/2n) / (1 + z²/n), half-width z·√(p(1−p)/n + z²/4n²) / (1 + z²/n).
 */
export function wilsonInterval(successes: number, n: number, z: number = MONTE_CARLO.confidenceZ): { readonly low: number; readonly high: number } {
  if (n <= 0) return { low: 0, high: 1 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

const wrap = (a: number) => datan2(dsin(a), dcos(a));

export interface MonteCarloReport {
  readonly trials: readonly (TrialResult & { readonly success: boolean; readonly distance_mm: number; readonly headingError_deg: number })[];
  readonly successes: number;
  readonly runs: number;
  readonly rate: number;
  readonly low: number;
  readonly high: number;
}

/** Judges each trial against the criterion; a trial with an error fails. */
export function judgeTrials(results: readonly TrialResult[], criterion: Criterion): MonteCarloReport {
  const nominal = results.find((r) => r.index === 0);
  const trials = results.map((r) => {
    const distance_mm = nominal === undefined ? 0 : Math.hypot(r.end.x_m - nominal.end.x_m, r.end.y_m - nominal.end.y_m) * 1000;
    const headingError_deg = nominal === undefined ? 0 : Math.abs((wrap(r.end.heading_rad - nominal.end.heading_rad) * 180) / Math.PI);
    const ok = criterion.kind === "score" ? r.score >= criterion.atLeast : distance_mm <= criterion.tolerance_mm && headingError_deg <= criterion.tolerance_deg;
    return { ...r, distance_mm, headingError_deg, success: r.error === undefined && ok };
  });
  const successes = trials.filter((t) => t.success).length;
  const { low, high } = wilsonInterval(successes, trials.length);
  return { trials, successes, runs: trials.length, rate: trials.length === 0 ? 0 : successes / trials.length, low, high };
}

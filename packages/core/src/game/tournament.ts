import { nextRandom } from "../physics/sensors.js";
import type { Fault } from "./faults.js";
import { FaultDetector } from "./faults.js";
import { OverrideFieldSim, type FieldRobot, type RobotDriveSpec, type RobotInput } from "./field-sim.js";
import { rankTeams, type QualificationResult, type TeamRanking } from "./match.js";
import { ScriptedOpponent, SIM_START_POSES } from "./opponent.js";
import { overrideGame, scoreMatch, type FieldState, type MatchScore } from "./override.js";

/**
 * Tournament simulation: a seeded Qualification schedule, Head-to-Head
 * Matches with four scripted robots, and T13 rankings via `rankTeams`.
 *
 * Every Team plays `matchesPerTeam` counted Matches. When the slots do not
 * divide into Matches of four, the spare slots go to surrogates: Teams that
 * play an extra Match whose result does not count for them, as at events.
 */

export interface ScheduledMatch {
  /** Qualification Match number, from 1. */
  readonly number: number;
  readonly red: readonly [string, string];
  readonly blue: readonly [string, string];
  /** Teams playing this Match as surrogates (result not counted for them). */
  readonly surrogates: readonly string[];
}

class Rng {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }
  next(): number {
    const r = nextRandom(this.state);
    this.state = r.state;
    return r.value;
  }
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Builds the Qualification schedule. Greedy and seeded: each Match takes the
 * Teams with the fewest Matches so far, avoids a Team playing two Matches in a
 * row where it can, and splits them into Alliances to avoid repeat partners.
 */
export function qualificationSchedule(teams: readonly string[], matchesPerTeam: number, seed = 1): readonly ScheduledMatch[] {
  if (new Set(teams).size !== teams.length) throw new RangeError("team numbers must be unique");
  if (teams.length < 4) throw new RangeError("a Head-to-Head tournament needs at least 4 Teams");
  if (!Number.isInteger(matchesPerTeam) || matchesPerTeam < 1) throw new RangeError("matchesPerTeam must be a positive whole number");
  const rng = new Rng(seed);
  const played = new Map(teams.map((t) => [t, 0]));
  const surrogateCount = new Map(teams.map((t) => [t, 0]));
  const partners = new Map<string, number>();
  const opponents = new Map<string, number>();
  const matchCount = Math.ceil((teams.length * matchesPerTeam) / 4);
  const schedule: ScheduledMatch[] = [];
  let previous = new Set<string>();

  for (let number = 1; number <= matchCount; number += 1) {
    // Order by need (fewest counted Matches), then rest (not in the last Match), then a seeded draw.
    const draws = new Map(teams.map((t) => [t, rng.next()]));
    const needers = teams.filter((t) => played.get(t)! < matchesPerTeam);
    const order = (list: readonly string[], extra: (t: string) => number) =>
      [...list].sort((a, b) => extra(a) - extra(b) || (previous.has(a) ? 1 : 0) - (previous.has(b) ? 1 : 0) || draws.get(a)! - draws.get(b)!);
    type Split = [[string, string], [string, string]];
    const splitsOf = ([a, b, c, d]: readonly string[]): Split[] => [
      [[a!, b!], [c!, d!]],
      [[a!, c!], [b!, d!]],
      [[a!, d!], [b!, c!]],
    ];
    const cost = ([x, y]: Split) =>
      10 * ((partners.get(pairKey(...x)) ?? 0) + (partners.get(pairKey(...y)) ?? 0)) + x.reduce((sum, p) => sum + y.reduce((s, q) => s + (opponents.get(pairKey(p, q)) ?? 0), 0), 0);
    const bestSplit = (four: readonly string[]) => splitsOf(four).reduce((best, split) => (cost(split) < cost(best) ? split : best));

    // Teams with fewer Matches than the 4th-neediest must play; the rest of the
    // Match is the lowest-repeat set among the next-neediest (up to 8 of them).
    const sorted = order(needers, (t) => played.get(t)!);
    let chosen: string[];
    if (sorted.length >= 4) {
      const cut = played.get(sorted[3]!)!;
      const must = sorted.filter((t) => played.get(t)! < cut);
      const pool = sorted.filter((t) => played.get(t)! === cut).slice(0, 8);
      let best: { four: string[]; cost: number } | null = null;
      const pick = (start: number, acc: string[]) => {
        if (acc.length === 4) {
          const c = cost(bestSplit(acc)) + 3 * acc.filter((t) => previous.has(t)).length;
          if (best === null || c < best.cost) best = { four: [...acc], cost: c };
          return;
        }
        for (let i = start; i < pool.length; i += 1) pick(i + 1, [...acc, pool[i]!]);
      };
      pick(0, must);
      chosen = best!.four;
    } else {
      chosen = sorted;
    }
    const surrogates: string[] = [];
    if (chosen.length < 4) {
      const fill = order(teams.filter((t) => !chosen.includes(t)), (t) => surrogateCount.get(t)!).slice(0, 4 - chosen.length);
      surrogates.push(...fill);
      chosen.push(...fill);
    }
    // The Alliance split (3 ways to pair four Teams) with the fewest repeats.
    const best = bestSplit(chosen);
    const [red, blue] = rng.next() < 0.5 ? best : ([best[1], best[0]] as const);
    partners.set(pairKey(...red), (partners.get(pairKey(...red)) ?? 0) + 1);
    partners.set(pairKey(...blue), (partners.get(pairKey(...blue)) ?? 0) + 1);
    for (const p of red) for (const q of blue) opponents.set(pairKey(p, q), (opponents.get(pairKey(p, q)) ?? 0) + 1);
    for (const team of chosen) {
      if (surrogates.includes(team)) surrogateCount.set(team, surrogateCount.get(team)! + 1);
      else played.set(team, played.get(team)! + 1);
    }
    schedule.push({ number, red: [red[0], red[1]], blue: [blue[0], blue[1]], surrogates });
    previous = new Set(chosen);
  }
  return schedule;
}

/**
 * Seeded Team strengths, 0.6–1.0: the scripted robot's drive speed scale.
 * A stand-in for skill so results differ between Teams; not a rating.
 */
export function teamStrengths(teams: readonly string[], seed = 1): Readonly<Record<string, number>> {
  const rng = new Rng((seed ^ 0x5bd1e995) >>> 0);
  return Object.fromEntries([...teams].sort().map((team) => [team, Math.round((0.6 + 0.4 * rng.next()) * 100) / 100]));
}

export interface MatchLength {
  readonly autonomous_s: number;
  readonly driver_s: number;
}

/** Full Head-to-Head periods from the game data (15 s + 1:45). */
export const FULL_MATCH: MatchLength = overrideGame.timing.headToHead;

export interface QualificationMatchResult extends QualificationResult {
  readonly number: number;
  readonly surrogates: readonly string[];
  readonly faults: readonly Fault[];
}

const SLOTS = [
  { id: "red1", alliance: "red", side: "red", index: 0 },
  { id: "red2", alliance: "red", side: "red", index: 1 },
  { id: "blue1", alliance: "blue", side: "blue", index: 0 },
  { id: "blue2", alliance: "blue", side: "blue", index: 1 },
] as const;

type Period = "autonomous" | "driver" | "scoring" | "ended";

/**
 * Plays one scheduled Match on the Head-to-Head field: four scripted robots,
 * the automatic referee's applied faults count (SG7, SG9), SC1 scoring delay.
 * Advance in slices with `advance` so a page can stay responsive.
 */
export class QualificationMatchRunner {
  private period: Period = "autonomous";
  private periodTime_s = 0;
  private autoState: FieldState | null = null;
  private score: MatchScore | null = null;
  private readonly drivers: readonly { readonly id: string; readonly team: string; readonly driver: ScriptedOpponent }[];

  private constructor(
    readonly match: ScheduledMatch,
    private readonly field: OverrideFieldSim,
    private readonly referee: FaultDetector,
    private readonly strengths: Readonly<Record<string, number>>,
    private readonly length: MatchLength,
  ) {
    this.drivers = SLOTS.map((slot) => ({ id: slot.id, team: match[slot.side][slot.index], driver: new ScriptedOpponent(slot.id, slot.alliance) }));
  }

  static async create(match: ScheduledMatch, options: { readonly spec: RobotDriveSpec; readonly strengths?: Readonly<Record<string, number>>; readonly length?: MatchLength }): Promise<QualificationMatchRunner> {
    const robots: FieldRobot[] = SLOTS.map((slot) => ({
      id: slot.id,
      alliance: slot.alliance,
      spec: options.spec,
      ...(slot.index === 1 ? { start: SIM_START_POSES[slot.id as "red2" | "blue2"] } : {}),
    }));
    const field = await OverrideFieldSim.create(robots);
    const referee = new FaultDetector(robots.map((r) => ({ id: r.id, alliance: r.alliance, spec: r.spec })), field);
    return new QualificationMatchRunner(match, field, referee, options.strengths ?? {}, options.length ?? FULL_MATCH);
  }

  get done(): boolean {
    return this.period === "ended";
  }

  /** Match time so far, s (for progress). */
  get elapsed_s(): number {
    if (this.period === "autonomous") return this.periodTime_s;
    if (this.period === "driver") return this.length.autonomous_s + this.periodTime_s;
    return this.length.autonomous_s + this.length.driver_s;
  }

  get duration_s(): number {
    return this.length.autonomous_s + this.length.driver_s;
  }

  get fieldSim(): OverrideFieldSim {
    return this.field;
  }

  /** Runs up to `maxSteps` fixed steps. Returns true once the Match has ended. */
  advance(maxSteps: number): boolean {
    const dt = this.field.step_s;
    for (let i = 0; i < maxSteps && this.period !== "ended"; i += 1) {
      const playing = this.period === "autonomous" || this.period === "driver";
      const inputs: Record<string, RobotInput> = {};
      if (playing) {
        for (const { id, team, driver } of this.drivers) {
          const input = driver.input(this.field);
          const k = this.strengths[team] ?? 1;
          inputs[id] = { ...input, left: input.left * k, right: input.right * k };
        }
      }
      this.field.step(inputs);
      if (playing) this.referee.step(this.field, this.period as "autonomous" | "driver");
      this.periodTime_s += dt;
      const eps = 1e-9;
      if (this.period === "autonomous" && this.periodTime_s >= this.length.autonomous_s - eps) {
        this.autoState = this.field.fieldState();
        this.next(this.length.driver_s > 0 ? "driver" : "scoring");
      } else if (this.period === "driver" && this.periodTime_s >= this.length.driver_s - eps) {
        this.next("scoring");
      } else if (this.period === "scoring" && (this.field.atRest() || this.periodTime_s >= overrideGame.timing.scoringDelay_s - eps)) {
        const final = this.field.fieldState();
        this.score = scoreMatch(this.autoState ?? final, final, this.referee.violations());
        this.next("ended");
      }
    }
    return this.done;
  }

  private next(period: Period): void {
    this.period = period;
    this.periodTime_s = 0;
  }

  /** The Match result; surrogates are listed but `countedResult` leaves them out of ranking. */
  result(): QualificationMatchResult {
    if (this.score === null) throw new Error("the Match has not ended");
    return { number: this.match.number, red: this.match.red, blue: this.match.blue, score: this.score, surrogates: this.match.surrogates, faults: this.referee.faults };
  }

  dispose(): void {
    this.field.dispose();
  }
}

/** The result as ranking sees it: surrogate Teams are not credited. */
export function countedResult(result: QualificationMatchResult): QualificationResult {
  const counted = (teams: readonly string[]) => teams.filter((team) => !result.surrogates.includes(team));
  return { red: counted(result.red), blue: counted(result.blue), score: result.score };
}

export function tournamentRankings(results: readonly QualificationMatchResult[], seed = 1): readonly TeamRanking[] {
  return rankTeams(results.map(countedResult), seed);
}

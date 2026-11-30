import { nextRandom } from "../physics/sensors.js";
import { overrideGame, type Alliance, type MatchScore } from "./override.js";

/**
 * Match flow (glossary "Match" table, "Endgame"; SC1). Pure and fixed-step:
 * advance with `stepMatch` from the 240 Hz clock; no wall-clock time.
 */

export type MatchType = "headToHead" | "drivingSkills" | "autonomousCodingSkills";
export type MatchPhase = "pre-match" | "autonomous" | "driver" | "scoring" | "ended";

export interface MatchState {
  readonly type: MatchType;
  readonly phase: MatchPhase;
  /** Time spent in the current phase, seconds. */
  readonly phaseTime_s: number;
  readonly endgame: boolean;
}

export interface MatchEvent {
  readonly kind: "phase" | "endgame";
  readonly phase: MatchPhase;
  readonly at_s: number;
}

const timing = overrideGame.timing;
/** Phase boundaries tolerate float rounding from summing 1/240 s steps (about 1e-11 s after a full Match). */
const TIME_EPSILON_s = 1e-9;

export function phaseLength_s(type: MatchType, phase: MatchPhase): number {
  const t = timing[type];
  if (phase === "autonomous") return t.autonomous_s;
  if (phase === "driver") return t.driver_s;
  if (phase === "scoring") return timing.scoringDelay_s;
  return Infinity;
}

export function createMatch(type: MatchType): MatchState {
  return { type, phase: "pre-match", phaseTime_s: 0, endgame: false };
}

const order: readonly MatchPhase[] = ["pre-match", "autonomous", "driver", "scoring", "ended"];

function nextPhase(state: MatchState, from: MatchPhase): MatchPhase {
  let index = order.indexOf(from) + 1;
  // Skip periods this match type does not have (Skills has only one).
  while (order[index] === "autonomous" || order[index] === "driver") {
    if (phaseLength_s(state.type, order[index]!) > 0) break;
    index += 1;
  }
  return order[index] ?? "ended";
}

/** Starts the match: enters the first period this match type has. */
export function startMatch(state: MatchState): MatchState {
  if (state.phase !== "pre-match") return state;
  return { ...state, phase: nextPhase(state, "pre-match"), phaseTime_s: 0 };
}

/**
 * Advances the clock by `dt_s`. `atRest` ends the scoring delay early (SC1:
 * scores are taken 5 s after the Match or when everything is at rest,
 * whichever comes first).
 */
export function stepMatch(state: MatchState, dt_s: number, atRest = false): { readonly state: MatchState; readonly events: readonly MatchEvent[] } {
  if (!(dt_s >= 0) || !Number.isFinite(dt_s)) throw new RangeError("dt_s must be a finite non-negative number");
  if (state.phase === "pre-match" || state.phase === "ended") return { state, events: [] };
  const events: MatchEvent[] = [];
  let current = state;
  let remaining = dt_s;
  while (remaining > 0 && current.phase !== "ended") {
    const length = phaseLength_s(current.type, current.phase);
    if (current.phase === "scoring" && atRest) {
      current = { ...current, phase: "ended", phaseTime_s: 0 };
      events.push({ kind: "phase", phase: "ended", at_s: dt_s - remaining });
      break;
    }
    const step = Math.min(remaining, length - current.phaseTime_s);
    const time = current.phaseTime_s + step;
    let endgame = current.endgame;
    if (current.type === "headToHead" && current.phase === "driver" && !endgame && length - time <= timing.endgame_s + TIME_EPSILON_s) {
      endgame = true;
      events.push({ kind: "endgame", phase: "driver", at_s: dt_s - remaining + step });
    }
    remaining -= step;
    if (time >= length - TIME_EPSILON_s) {
      const phase = nextPhase(current, current.phase);
      current = { ...current, phase, phaseTime_s: 0, endgame: phase === "driver" ? endgame : false };
      events.push({ kind: "phase", phase, at_s: dt_s - remaining });
    } else {
      current = { ...current, phaseTime_s: time, endgame };
    }
  }
  return { state: current, events };
}

/** Seconds left in the current period (for the match timer display). */
export function timeRemaining_s(state: MatchState): number {
  const length = phaseLength_s(state.type, state.phase);
  return Number.isFinite(length) ? Math.max(0, length - state.phaseTime_s) : 0;
}

// ---------- ranking (glossary WP/AP/SP; T13) ----------

export interface QualificationResult {
  readonly red: readonly string[];
  readonly blue: readonly string[];
  readonly score: MatchScore;
  /** Teams Disqualified in this Match. */
  readonly disqualified?: readonly string[];
}

export interface TeamRanking {
  readonly team: string;
  readonly matches: number;
  readonly winPoints: number;
  readonly autonomousPoints: number;
  readonly strengthOfSchedule: number;
  readonly scores: readonly number[];
  readonly rank: number;
}

const rank = overrideGame.ranking;

/** Ranks teams by T13 tiebreakers; the final random draw uses the seeded PRNG. */
export function rankTeams(results: readonly QualificationResult[], seed = 1): readonly TeamRanking[] {
  const table = new Map<string, { matches: number; wp: number; ap: number; sp: number; scores: number[] }>();
  const row = (team: string) => {
    let found = table.get(team);
    if (found === undefined) {
      found = { matches: 0, wp: 0, ap: 0, sp: 0, scores: [] };
      table.set(team, found);
    }
    return found;
  };
  for (const result of results) {
    const s = result.score;
    const dq = new Set(result.disqualified ?? []);
    const allianceDq = (a: Alliance) => result[a].length > 0 && result[a].every((team) => dq.has(team));
    const losing = Math.min(s.red, s.blue);
    for (const alliance of ["red", "blue"] as const) {
      const other: Alliance = alliance === "red" ? "blue" : "red";
      const own = s[alliance];
      const won = s.winner === alliance;
      const tied = s.winner === "tie";
      const bonus = s.bonus.bonus;
      const ap = bonus[alliance] > 0 && bonus[other] > 0 ? rank.autonomousPoints.tieEach : bonus[alliance] > 0 ? rank.autonomousPoints.win : 0;
      // SP: losing score; on a tie the tie score; own score if the whole other Alliance is Disqualified.
      const sp = allianceDq(other) ? own : tied ? own : losing;
      for (const team of result[alliance]) {
        const r = row(team);
        r.matches += 1;
        r.scores.push(own);
        if (dq.has(team)) continue;
        r.wp += (won ? rank.winPoints.win : tied ? rank.winPoints.tie : rank.winPoints.loss) + (s.awp[alliance] ? rank.winPoints.autonomousWinPoint : 0);
        r.ap += ap;
        r.sp += sp;
      }
    }
  }
  let state = seed >>> 0 || 1;
  const draws = new Map<string, number>();
  for (const team of [...table.keys()].sort()) {
    const next = nextRandom(state);
    state = next.state;
    draws.set(team, next.value);
  }
  const avg = (sum: number, n: number) => (n === 0 ? 0 : sum / n);
  const sorted = [...table.entries()].sort(([ta, a], [tb, b]) => {
    const keys: [number, number][] = [
      [avg(a.wp, a.matches), avg(b.wp, b.matches)],
      [avg(a.ap, a.matches), avg(b.ap, b.matches)],
      [avg(a.sp, a.matches), avg(b.sp, b.matches)],
      [Math.max(0, ...a.scores), Math.max(0, ...b.scores)],
      [[...a.scores].sort((x, y) => y - x)[1] ?? 0, [...b.scores].sort((x, y) => y - x)[1] ?? 0],
      [draws.get(ta)!, draws.get(tb)!],
    ];
    for (const [x, y] of keys) if (x !== y) return y - x;
    return 0;
  });
  return sorted.map(([team, r], index) => ({ team, matches: r.matches, winPoints: r.wp, autonomousPoints: r.ap, strengthOfSchedule: r.sp, scores: r.scores, rank: index + 1 }));
}

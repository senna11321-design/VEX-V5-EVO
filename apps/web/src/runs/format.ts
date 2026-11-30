import type { RunKind, TotalRow } from "@evo/core";

/**
 * Text for times and deltas on the runs page. Every Δ carries words and an
 * arrow, never colour alone: ▼ faster/earlier (time went down), ▲
 * slower/later, = same.
 */

const MS_PER_S = 1000;
const SECONDS_DECIMALS = 2;
const PERCENT_DECIMALS = 1;
const MINUS = "−";

export const KIND_LABEL: Record<RunKind, string> = {
  autonomous: "Autonomous",
  program: "Program",
  replay: "Replay",
  "head-to-head": "Head-to-Head",
  "driving-skills": "Driving Skills",
  "coding-skills": "Coding Skills",
  free: "Practice",
};

export const seconds = (ms: number): string => `${(ms / MS_PER_S).toFixed(SECONDS_DECIMALS)} s`;

export type DeltaDirection = "better" | "worse" | "same";

export interface DeltaText {
  readonly direction: DeltaDirection;
  readonly icon: "▼" | "▲" | "=";
  /** For example "−0.42 s faster". */
  readonly text: string;
}

/** Δ = run − baseline, rounded to what is shown, so "−0.00 s faster" never appears. */
export function deltaText(delta_ms: number, words: { readonly better: string; readonly worse: string } = { better: "faster", worse: "slower" }): DeltaText {
  const shown = Number((delta_ms / MS_PER_S).toFixed(SECONDS_DECIMALS));
  if (shown === 0) return { direction: "same", icon: "=", text: `${(0).toFixed(SECONDS_DECIMALS)} s, same` };
  const magnitude = Math.abs(shown).toFixed(SECONDS_DECIMALS);
  return shown < 0
    ? { direction: "better", icon: "▼", text: `${MINUS}${magnitude} s ${words.better}` }
    : { direction: "worse", icon: "▲", text: `+${magnitude} s ${words.worse}` };
}

export const actionWords = { better: "earlier", worse: "later" } as const;

export function percentText(pct: number | null): string {
  if (pct === null) return "";
  const shown = Number(pct.toFixed(PERCENT_DECIMALS));
  return shown === 0 ? "0.0 %" : `${shown < 0 ? MINUS : "+"}${Math.abs(shown).toFixed(PERCENT_DECIMALS)} %`;
}

/** Why a total has no time Δ. */
export function totalNote(row: TotalRow): string {
  if (row.status === "ok") return "";
  const who = row.status === "run-incomplete" ? "This run is incomplete" : row.status === "baseline-incomplete" ? "The baseline is incomplete" : "Both runs are incomplete";
  const score = row.scoreAtEqualTime;
  if (score === undefined) return `${who}; no time comparison.`;
  const fmt = (s: { red: number; blue: number } | null) => (s === null ? "no score" : `red ${s.red}, blue ${s.blue}`);
  return `${who}; no time comparison. Score at ${seconds(score.t_ms)}: this run ${fmt(score.run)}, baseline ${fmt(score.baseline)}.`;
}

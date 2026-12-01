import { finishSplitId, type RunAction, type RunRecord } from "./records.js";

/**
 * Delta maths for comparing runs. Pure functions over RunRecords; all times
 * are simulated milliseconds. Sign convention: Δ = run − baseline, so a
 * negative Δ means the run was faster (or the action happened earlier).
 * Worked examples: packages/core/test/runs.test.ts and docs/RUNS.md.
 */

export const currentRunComparisonSchemaVersion = 1;
export const runComparisonDocumentType = "evo-run-comparison";

const percentPerUnit = 100;
const finishLabel = "Finish";

/** How a baseline was chosen. */
export type BaselineMode = "fastest" | "pinned" | "previous";

export type SegmentStatus = "ok" | "not-reached";
export type TotalStatus = "ok" | "run-incomplete" | "baseline-incomplete" | "both-incomplete";

export interface SegmentDef {
  /** Id of the split that ends the segment ({@link finishSplitId} for the finish). */
  readonly id: string;
  readonly label: string;
  /** Id of the split that starts it, or null for the start of the run. */
  readonly fromId: string | null;
}

export interface SegmentTime {
  readonly status: SegmentStatus;
  /** Time at the end split, ms from start; null if the split was not reached. */
  readonly split_ms: number | null;
  /** Segment length, ms; null unless both the start and end splits were reached. */
  readonly segment_ms: number | null;
}

export interface SegmentRow {
  readonly id: string;
  readonly label: string;
  readonly fromId: string | null;
  /** Fastest segment time across all runs that reached it, or null. */
  readonly best_ms: number | null;
  /** Run ids holding the best time (more than one on a tie). */
  readonly bestRunIds: readonly string[];
  readonly perRun: readonly {
    readonly runId: string;
    readonly status: SegmentStatus;
    readonly split_ms: number | null;
    readonly segment_ms: number | null;
    /** Segment Δ against the baseline, null when either did not reach it. */
    readonly delta_ms: number | null;
    /** Split-time Δ (cumulative) against the baseline, null when either did not reach the split. */
    readonly splitDelta_ms: number | null;
  }[];
}

export interface TotalRow {
  readonly runId: string;
  readonly status: TotalStatus;
  /** duration − baseline duration, only when both runs completed. */
  readonly delta_ms: number | null;
  /** delta_ms / baseline duration × 100; null if not comparable or baseline lasted 0 ms. */
  readonly delta_pct: number | null;
  /** When a run is incomplete: both runs' scores at the shorter run's end time. */
  readonly scoreAtEqualTime?: {
    readonly t_ms: number;
    readonly run: { readonly red: number; readonly blue: number } | null;
    readonly baseline: { readonly red: number; readonly blue: number } | null;
  };
}

export interface ActionMatch {
  readonly action: RunAction;
  readonly target: string | null;
  /** 1-based occurrence of this (action, target) pair in each run. */
  readonly occurrence: number;
  readonly run_ms: number;
  readonly baseline_ms: number;
  /** run − baseline; negative means earlier. */
  readonly delta_ms: number;
}

export interface UnmatchedAction {
  readonly action: RunAction;
  readonly target: string | null;
  readonly occurrence: number;
  readonly t_ms: number;
}

export interface ActionDiff {
  readonly matched: readonly ActionMatch[];
  /** In the run but not in the baseline. */
  readonly onlyInRun: readonly UnmatchedAction[];
  /** In the baseline but not in the run. */
  readonly onlyInBaseline: readonly UnmatchedAction[];
}

export interface Frankensplit {
  /** Σ best segment times, or null if some segment has no time in any run. */
  readonly sumOfBest_ms: number | null;
  readonly missingSegmentIds: readonly string[];
  /** Fastest complete run, or null when no run completed. */
  readonly bestRunId: string | null;
  readonly best_ms: number | null;
  /** best_ms − sumOfBest_ms (the time a perfect run could still save). */
  readonly possibleSaving_ms: number | null;
}

export interface RunComparison {
  readonly schemaVersion: 1;
  readonly documentType: typeof runComparisonDocumentType;
  readonly baseline: { readonly runId: string; readonly mode: BaselineMode };
  readonly runs: readonly {
    readonly id: string;
    readonly label: string;
    readonly kind: RunRecord["kind"];
    readonly completed: boolean;
    readonly duration_ms: number;
    /** 1 = fastest complete run; null for incomplete runs, which are never ranked. */
    readonly rank: number | null;
  }[];
  readonly totals: readonly TotalRow[];
  readonly segments: readonly SegmentRow[];
  readonly frankensplit: Frankensplit;
  readonly actions: readonly ({ readonly runId: string } & ActionDiff)[];
}

// ---------- Segments ----------

/**
 * Merges the split ids of all runs into one order. Each run's splits keep
 * their relative order; a split id seen for the first time is placed right
 * after the run's previous split (or first, if it has none). Completed runs
 * add a final "finish" segment.
 */
export function segmentOrder(runs: readonly RunRecord[]): SegmentDef[] {
  const order: { id: string; label: string }[] = [];
  for (const run of runs) {
    let after = -1;
    for (const split of run.splits) {
      const at = order.findIndex((entry) => entry.id === split.id);
      if (at >= 0) {
        after = Math.max(after, at);
        continue;
      }
      order.splice(after + 1, 0, { id: split.id, label: split.label });
      after += 1;
    }
  }
  if (runs.some((run) => run.completed)) order.push({ id: finishSplitId, label: finishLabel });
  return order.map((entry, index) => ({ ...entry, fromId: index === 0 ? null : order[index - 1]!.id }));
}

function splitTime(run: RunRecord, id: string | null): number | null {
  if (id === null) return 0;
  if (id === finishSplitId) return run.completed ? run.duration_ms : null;
  return run.splits.find((split) => split.id === id)?.t_ms ?? null;
}

/** One run's time for one segment. A missing split is "not reached", never zero. */
export function segmentTime(run: RunRecord, segment: SegmentDef): SegmentTime {
  const end = splitTime(run, segment.id);
  const start = splitTime(run, segment.fromId);
  if (end === null) return { status: "not-reached", split_ms: null, segment_ms: null };
  if (start === null) return { status: "not-reached", split_ms: end, segment_ms: null };
  return { status: "ok", split_ms: end, segment_ms: end - start };
}

// ---------- Baselines and ranking ----------

/** Deterministic tie-break: earlier createdAt, then id. */
function byCreated(a: RunRecord, b: RunRecord): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Complete runs from fastest to slowest (ties: earlier createdAt, then id).
 * Incomplete runs are never ranked.
 */
export function rankRuns(runs: readonly RunRecord[]): RunRecord[] {
  return runs.filter((run) => run.completed).sort((a, b) => a.duration_ms - b.duration_ms || byCreated(a, b));
}

/** Fastest complete run, and whether another complete run had the same time. */
export function fastestRun(runs: readonly RunRecord[]): { run: RunRecord; tied: boolean } | undefined {
  const ranked = rankRuns(runs);
  const first = ranked[0];
  if (first === undefined) return undefined;
  return { run: first, tied: ranked.length > 1 && ranked[1]!.duration_ms === first.duration_ms };
}

/** Latest run saved before `current` with the same kind and robot assembly. */
export function previousRun(runs: readonly RunRecord[], current: RunRecord): RunRecord | undefined {
  const earlier = runs.filter(
    (run) => run.id !== current.id && run.kind === current.kind && run.robot.assemblyId === current.robot.assemblyId && byCreated(run, current) < 0,
  );
  return earlier.sort(byCreated).at(-1);
}

export type BaselineChoice =
  | { readonly mode: "fastest" }
  | { readonly mode: "pinned"; readonly runId: string }
  | { readonly mode: "previous"; readonly currentId: string };

/** Picks the baseline run, or undefined when the choice has no answer (no complete run, no earlier run, unknown id). */
export function chooseBaseline(runs: readonly RunRecord[], choice: BaselineChoice): RunRecord | undefined {
  if (choice.mode === "fastest") return fastestRun(runs)?.run;
  if (choice.mode === "pinned") return runs.find((run) => run.id === choice.runId);
  const current = runs.find((run) => run.id === choice.currentId);
  return current === undefined ? undefined : previousRun(runs, current);
}

// ---------- Totals ----------

function scoreAt(run: RunRecord, t: number): { red: number; blue: number } | null {
  let score: { red: number; blue: number } | null = null;
  for (const event of run.events) {
    if (event.t_ms > t) break;
    if (event.kind === "score") score = { red: event.red, blue: event.blue };
  }
  return score;
}

/** Total Δ of a run against a baseline. Only two complete runs get a time Δ. */
export function totalDelta(run: RunRecord, baseline: RunRecord): TotalRow {
  if (run.completed && baseline.completed) {
    const delta = run.duration_ms - baseline.duration_ms;
    return {
      runId: run.id,
      status: "ok",
      delta_ms: delta,
      delta_pct: baseline.duration_ms > 0 ? (delta / baseline.duration_ms) * percentPerUnit : null,
    };
  }
  const status: TotalStatus = !run.completed && !baseline.completed ? "both-incomplete" : run.completed ? "baseline-incomplete" : "run-incomplete";
  const t = Math.min(run.duration_ms, baseline.duration_ms);
  return { runId: run.id, status, delta_ms: null, delta_pct: null, scoreAtEqualTime: { t_ms: t, run: scoreAt(run, t), baseline: scoreAt(baseline, t) } };
}

// ---------- Actions ----------

interface Occurrence {
  action: RunAction;
  target: string | null;
  occurrence: number;
  t_ms: number;
}

function actionOccurrences(run: RunRecord): Occurrence[] {
  const counts = new Map<string, number>();
  const out: Occurrence[] = [];
  for (const event of run.events) {
    if (event.kind !== "action") continue;
    const target = event.target ?? null;
    const key = `${event.action}\u0000${target ?? ""}`;
    const occurrence = (counts.get(key) ?? 0) + 1;
    counts.set(key, occurrence);
    out.push({ action: event.action, target, occurrence, t_ms: event.t_ms });
  }
  return out;
}

const occurrenceKey = (o: Occurrence): string => `${o.action}\u0000${o.target ?? ""}\u0000${o.occurrence}`;

/** Matches the k-th (action, target) in the run to the k-th in the baseline. */
export function diffActions(run: RunRecord, baseline: RunRecord): ActionDiff {
  const fromBaseline = new Map(actionOccurrences(baseline).map((o) => [occurrenceKey(o), o]));
  const matched: ActionMatch[] = [];
  const onlyInRun: UnmatchedAction[] = [];
  for (const o of actionOccurrences(run)) {
    const other = fromBaseline.get(occurrenceKey(o));
    if (other === undefined) {
      onlyInRun.push({ action: o.action, target: o.target, occurrence: o.occurrence, t_ms: o.t_ms });
      continue;
    }
    fromBaseline.delete(occurrenceKey(o));
    matched.push({ action: o.action, target: o.target, occurrence: o.occurrence, run_ms: o.t_ms, baseline_ms: other.t_ms, delta_ms: o.t_ms - other.t_ms });
  }
  const onlyInBaseline = [...fromBaseline.values()].map((o) => ({ action: o.action, target: o.target, occurrence: o.occurrence, t_ms: o.t_ms }));
  return { matched, onlyInRun, onlyInBaseline };
}

// ---------- Whole comparison ----------

/** Σ best segment times against the fastest complete run. */
export function frankensplit(runs: readonly RunRecord[], segments: readonly SegmentDef[] = segmentOrder(runs)): Frankensplit {
  let sum = 0;
  const missing: string[] = [];
  for (const segment of segments) {
    const times = runs.map((run) => segmentTime(run, segment).segment_ms).filter((t): t is number => t !== null);
    if (times.length === 0) missing.push(segment.id);
    else sum += Math.min(...times);
  }
  const best = fastestRun(runs)?.run ?? null;
  const sumOfBest = missing.length === 0 && segments.length > 0 ? sum : null;
  return {
    sumOfBest_ms: sumOfBest,
    missingSegmentIds: missing,
    bestRunId: best?.id ?? null,
    best_ms: best?.duration_ms ?? null,
    possibleSaving_ms: best !== null && sumOfBest !== null ? best.duration_ms - sumOfBest : null,
  };
}

/**
 * Compares every run with the baseline. `runs` must be non-empty and contain
 * the baseline. A single run compares with itself (every Δ is 0).
 */
export function compareRuns(runs: readonly RunRecord[], baselineId: string, mode: BaselineMode = "pinned"): RunComparison {
  const baseline = runs.find((run) => run.id === baselineId);
  if (baseline === undefined) throw new RangeError(`baseline ${baselineId} is not among the compared runs; add it or pick another baseline`);
  const ids = new Set<string>();
  for (const run of runs) {
    if (ids.has(run.id)) throw new RangeError(`run ${run.id} is listed twice`);
    ids.add(run.id);
  }
  const segments = segmentOrder(runs);
  const ranked = rankRuns(runs);
  const segmentRows: SegmentRow[] = segments.map((segment) => {
    const baseTime = segmentTime(baseline, segment);
    const perRun = runs.map((run) => {
      const time = segmentTime(run, segment);
      return {
        runId: run.id,
        status: time.status,
        split_ms: time.split_ms,
        segment_ms: time.segment_ms,
        delta_ms: time.segment_ms !== null && baseTime.segment_ms !== null ? time.segment_ms - baseTime.segment_ms : null,
        splitDelta_ms: time.split_ms !== null && baseTime.split_ms !== null ? time.split_ms - baseTime.split_ms : null,
      };
    });
    const reached = perRun.filter((row) => row.segment_ms !== null);
    const best = reached.length === 0 ? null : Math.min(...reached.map((row) => row.segment_ms!));
    return {
      id: segment.id,
      label: segment.label,
      fromId: segment.fromId,
      best_ms: best,
      bestRunIds: best === null ? [] : reached.filter((row) => row.segment_ms === best).map((row) => row.runId),
      perRun,
    };
  });
  return {
    schemaVersion: currentRunComparisonSchemaVersion,
    documentType: runComparisonDocumentType,
    baseline: { runId: baseline.id, mode },
    runs: runs.map((run) => {
      const rank = ranked.indexOf(run);
      return { id: run.id, label: run.label, kind: run.kind, completed: run.completed, duration_ms: run.duration_ms, rank: rank < 0 ? null : rank + 1 };
    }),
    totals: runs.map((run) => totalDelta(run, baseline)),
    segments: segmentRows,
    frankensplit: frankensplit(runs, segments),
    actions: runs.filter((run) => run.id !== baseline.id).map((run) => ({ runId: run.id, ...diffActions(run, baseline) })),
  };
}

// ---------- CSV ----------

/** RFC 4180 field: quoted when it holds a comma, quote, CR or LF; quotes doubled. */
export function csvField(value: string | number | null): string {
  if (value === null) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const runComparisonCsvHeader = ["section", "run_id", "run_label", "baseline_id", "item", "label", "occurrence", "run_ms", "baseline_ms", "delta_ms", "status"] as const;

/** CSV (CRLF line ends) with one row per run per segment and one per action. */
export function runComparisonCsv(comparison: RunComparison): string {
  const label = new Map(comparison.runs.map((run) => [run.id, run.label]));
  const baselineId = comparison.baseline.runId;
  const rows: (string | number | null)[][] = [[...runComparisonCsvHeader]];
  for (const segment of comparison.segments) {
    const base = segment.perRun.find((row) => row.runId === baselineId)!;
    for (const row of segment.perRun) {
      rows.push(["segment", row.runId, label.get(row.runId) ?? "", baselineId, segment.id, segment.label, null, row.segment_ms, base.segment_ms, row.delta_ms, row.status]);
    }
  }
  for (const diff of comparison.actions) {
    const runLabel = label.get(diff.runId) ?? "";
    const name = (a: { action: string; target: string | null }): string => (a.target === null ? a.action : `${a.action} ${a.target}`);
    for (const m of diff.matched) rows.push(["action", diff.runId, runLabel, baselineId, m.action, name(m), m.occurrence, m.run_ms, m.baseline_ms, m.delta_ms, "matched"]);
    for (const u of diff.onlyInRun) rows.push(["action", diff.runId, runLabel, baselineId, u.action, name(u), u.occurrence, u.t_ms, null, null, "only-in-run"]);
    for (const u of diff.onlyInBaseline) rows.push(["action", diff.runId, runLabel, baselineId, u.action, name(u), u.occurrence, null, u.t_ms, null, "only-in-baseline"]);
  }
  return rows.map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

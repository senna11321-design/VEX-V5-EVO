import type { FieldActionEvent } from "../game/field-sim.js";
import {
  currentRunSchemaVersion,
  runDocumentType,
  validateRunRecord,
  type RunAction,
  type RunEvent,
  type RunKind,
  type RunRecord,
  type RunSplit,
} from "./records.js";

/**
 * Builds a RunRecord while a run is being played. The host feeds it the
 * simulated time (never wall-clock time), match phases, control values,
 * field actions and scores; `finish` returns the record. Same inputs give an
 * identical record. See docs/RUNS.md "Capture".
 */

const msPerSecond = 1000;
/** Split ids made by `split()` are `${splitIdPrefix}${n}`, so the n-th split of every run aligns. */
export const splitIdPrefix = "split-";
const splitLabelPrefix = "Split ";
/** Split id added by `phase()` when a phase starts after 0 ms: `${phaseSplitPrefix}${phase}`. */
export const phaseSplitPrefix = "phase-";
/** Split id added the first time the run's own Alliance score goes up. */
export const firstScoreSplitId = "first-score";
const firstScoreLabel = "First points";

/**
 * APPROXIMATION: drive actions are derived from the tank-drive commands.
 * - Description: a command whose size is at or below `driveCommandThreshold`
 *   counts as stopped; a moving robot is turning when its left and right
 *   commands differ by more than `turnCommandThreshold`.
 * - Reason: the field has no measured "intent" signal; these thresholds
 *   ignore gamepad noise left after the 0.08 dead zone.
 * - Impact: an analog stick held right at a threshold can log repeated
 *   drive-start/stop or turn actions.
 */
export const driveCommandThreshold = 0.05;
export const turnCommandThreshold = 0.2;

/** 32-bit FNV-1a, used for a short, stable robot-file fingerprint (not security). */
const fnvOffsetBasis = 0x811c9dc5;
const fnvPrime = 0x01000193;
const hexRadix = 16;
const hashHexDigits = 8;

/** Run time after `steps` fixed steps of `step_s` seconds, ms. */
export function runTime_ms(steps: number, step_s: number): number {
  return steps * step_s * msPerSecond;
}

/** Stable fingerprint of a text (for example a robot file's JSON), as 8 hex digits. */
export function hashText(text: string): string {
  let hash = fnvOffsetBasis;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, fnvPrime) >>> 0;
  }
  return hash.toString(hexRadix).padStart(hashHexDigits, "0");
}

export interface RunRecorderOptions {
  readonly id: string;
  readonly label: string;
  readonly kind: RunKind;
  readonly robot: RunRecord["robot"];
  readonly seed: number;
  readonly team?: RunRecord["team"];
  /** Only field actions by this robot are recorded (all robots when omitted). */
  readonly robotId?: string;
  /** The run's own Alliance: its first score increase adds the "first-score" split. */
  readonly alliance?: "red" | "blue";
}

export class RunRecorder {
  private readonly events: RunEvent[] = [];
  private readonly splitList: RunSplit[] = [];
  private readonly lastInput = new Map<string, number>();
  private lastScore: { red: number; blue: number } | null = null;
  private fieldActionsSeen = 0;
  private lastTime = 0;
  private finished: RunRecord | null = null;
  private manualSplits = 0;
  private firstScore: number | null = null;
  private moving = false;
  private turning = false;

  constructor(private readonly options: RunRecorderOptions) {}

  /** Simulated time of the latest event or split, ms. */
  get time_ms(): number {
    return this.lastTime;
  }

  get isFinished(): boolean {
    return this.finished !== null;
  }

  get splits(): readonly RunSplit[] {
    return this.splitList;
  }

  private at(t_ms: number): number {
    if (this.finished !== null) throw new Error("this run is already finished; start a new recorder");
    if (!Number.isFinite(t_ms) || t_ms < this.lastTime) throw new RangeError(`time ${t_ms} ms is earlier than the last recorded time ${this.lastTime} ms`);
    this.lastTime = t_ms;
    return t_ms;
  }

  /**
   * Records a phase change. A phase that starts after 0 ms also adds the split
   * `phase-<phase>` (labelled `label`, default the phase name), so match
   * periods become segments that align across runs. Pass `split: false` for
   * the phase that ends the run (its end is the Finish segment).
   */
  phase(t_ms: number, phase: string, options: { readonly split?: boolean; readonly label?: string } = {}): void {
    const t = this.at(t_ms);
    this.events.push({ t_ms: t, kind: "phase", phase });
    if (t > 0 && options.split !== false) this.mark(t, `${phaseSplitPrefix}${phase}`, options.label ?? phase);
  }

  /**
   * Derives drive-start, drive-stop and turn actions from tank-drive commands
   * (−1…1); call once per step. See the APPROXIMATION above for thresholds.
   */
  drive(t_ms: number, left: number, right: number): void {
    const t = this.at(t_ms);
    const moving = Math.abs(left) > driveCommandThreshold || Math.abs(right) > driveCommandThreshold;
    const turning = moving && Math.abs(left - right) > turnCommandThreshold;
    if (moving && !this.moving) this.action(t, "drive-start");
    if (turning && !this.turning) this.action(t, "turn");
    if (!moving && this.moving) this.action(t, "drive-stop");
    this.moving = moving;
    this.turning = turning;
  }

  /** Records only controls whose value changed since the last call (the first sample of each control counts as a change). */
  input(t_ms: number, controls: Readonly<Record<string, number>>): void {
    const t = this.at(t_ms);
    for (const [control, value] of Object.entries(controls)) {
      if (this.lastInput.get(control) === value) continue;
      this.lastInput.set(control, value);
      this.events.push({ t_ms: t, kind: "input", control, value });
    }
  }

  action(t_ms: number, action: RunAction, target?: string): void {
    this.events.push(target === undefined ? { t_ms: this.at(t_ms), kind: "action", action } : { t_ms: this.at(t_ms), kind: "action", action, target });
  }

  /**
   * Copies field actions logged since the last call. `startTick` is the field
   * tick at which this run started and `step_s` the fixed step, so an action
   * in field step k is at (k + 1 − startTick) × step in run time — the same
   * integer-tick arithmetic as {@link runTime_ms}.
   */
  fieldActions(log: readonly FieldActionEvent[], startTick: number, step_s: number): void {
    for (; this.fieldActionsSeen < log.length; this.fieldActionsSeen += 1) {
      const event = log[this.fieldActionsSeen]!;
      if (event.tick < startTick) continue;
      if (this.options.robotId !== undefined && event.robotId !== this.options.robotId) continue;
      this.action(runTime_ms(event.tick + 1 - startTick, step_s), event.action, event.target);
    }
  }

  /** Skips field actions already in the log (call when a run starts on a field that has been used). */
  skipFieldActions(log: readonly FieldActionEvent[]): void {
    this.fieldActionsSeen = log.length;
  }

  /** Records the score only when it changed. */
  score(t_ms: number, red: number, blue: number): void {
    const t = this.at(t_ms);
    if (this.lastScore !== null && this.lastScore.red === red && this.lastScore.blue === blue) return;
    this.lastScore = { red, blue };
    this.events.push({ t_ms: t, kind: "score", red, blue });
    if (this.options.alliance === undefined) return;
    const own = this.options.alliance === "red" ? red : blue;
    if (this.firstScore === null) this.firstScore = own;
    else if (own > this.firstScore && !this.splitList.some((split) => split.id === firstScoreSplitId)) this.mark(t, firstScoreSplitId, firstScoreLabel);
  }

  fault(t_ms: number, ruleId: string, severity: string): void {
    this.events.push({ t_ms: this.at(t_ms), kind: "fault", ruleId, severity });
  }

  /** Adds the next numbered manual split ("split-1", "Split 1", ...); automatic splits do not change the numbering. */
  split(t_ms: number, label?: string): RunSplit {
    this.manualSplits += 1;
    const n = this.manualSplits;
    return this.mark(t_ms, `${splitIdPrefix}${n}`, label ?? `${splitLabelPrefix}${n}`);
  }

  /** Adds a split with a fixed id (used for automatic splits). Each id may be used once per run. */
  mark(t_ms: number, id: string, label: string): RunSplit {
    if (this.splitList.some((split) => split.id === id)) throw new RangeError(`split ${id} is already in this run`);
    const split = { id, label, t_ms: this.at(t_ms) };
    this.splitList.push(split);
    return split;
  }

  /**
   * Ends the run. `completed` is true when it reached its end condition;
   * a run stopped early is saved with `completed: false`. `createdAt` comes
   * from the host.
   */
  finish(options: { readonly duration_ms: number; readonly completed: boolean; readonly createdAt: string; readonly score?: { readonly red: number; readonly blue: number } }): RunRecord {
    const duration = this.at(options.duration_ms);
    const finalScore = options.score ?? this.lastScore ?? undefined;
    const record: RunRecord = {
      schemaVersion: currentRunSchemaVersion,
      documentType: runDocumentType,
      id: this.options.id,
      label: this.options.label,
      ...(this.options.team === undefined ? {} : { team: { ...this.options.team } }),
      robot: { ...this.options.robot },
      kind: this.options.kind,
      createdAt: options.createdAt,
      seed: this.options.seed,
      duration_ms: duration,
      completed: options.completed,
      ...(finalScore === undefined ? {} : { score: { red: finalScore.red, blue: finalScore.blue } }),
      splits: [...this.splitList],
      events: [...this.events],
    };
    validateRunRecord(record);
    this.finished = record;
    return record;
  }

  /** The finished record, or null while the run is still going. */
  get record(): RunRecord | null {
    return this.finished;
  }
}

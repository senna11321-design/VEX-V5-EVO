import type { OverrideFieldSim } from "../game/field-sim.js";
import { evaluateField } from "../game/override.js";
import type { RunRecord } from "./records.js";
import { RunRecorder, runTime_ms, type RunRecorderOptions } from "./recorder.js";

/**
 * Records a run on an `OverrideFieldSim` that someone else steps (the code
 * page's program worker). Call `afterStep` once after every field step; all
 * times come from the field's tick count, so the same program and inputs
 * give an identical record. See docs/RUNS.md "Capture".
 */

/** Score is sampled every this many steps (0.1 s at 240 Hz) and whenever a field action happens. */
export const scoreSampleSteps = 24;

/** Labels for the automatic split when a match period starts after 0 ms. */
export const phaseSplitLabels: Readonly<Record<string, string>> = {
  autonomous: "Autonomous starts",
  driver: "Driver Control starts",
};

/** Phases that end a run: its time stops when the match clock runs out (the SC1 settling delay is not counted). */
const endPhases = new Set(["scoring", "ended"]);

export class FieldRunCapture {
  readonly recorder: RunRecorder;
  private readonly startTick: number;
  private phase: string;
  private actionsSeen: number;
  private stepsSinceScore = 0;
  private end_ms: number | null = null;

  constructor(private readonly field: OverrideFieldSim, options: RunRecorderOptions, initialPhase: string) {
    this.recorder = new RunRecorder(options);
    this.recorder.skipFieldActions(field.actions);
    this.actionsSeen = field.actions.length;
    this.startTick = field.ticks;
    this.phase = initialPhase;
    this.recorder.phase(0, initialPhase);
    const score = evaluateField(field.fieldState(), "final");
    this.recorder.score(0, score.red, score.blue);
  }

  /** Run time now, ms (integer ticks × step). */
  get time_ms(): number {
    return runTime_ms(this.field.ticks - this.startTick, this.field.step_s);
  }

  /** True once the match clock ran out; later steps are not recorded. */
  get ended(): boolean {
    return this.end_ms !== null;
  }

  /**
   * Records one step: control values (thinned to changes), field actions,
   * the match phase (a new period adds a `phase-<phase>` split), and the
   * score every {@link scoreSampleSteps} steps or after an action.
   */
  afterStep(controls: Readonly<Record<string, number>>, phase?: string): void {
    if (this.end_ms !== null || this.recorder.isFinished) return;
    const t = this.time_ms;
    this.recorder.input(t, controls);
    this.recorder.fieldActions(this.field.actions, this.startTick, this.field.step_s);
    const acted = this.field.actions.length !== this.actionsSeen;
    this.actionsSeen = this.field.actions.length;
    if (phase !== undefined && phase !== this.phase) {
      const ends = endPhases.has(phase);
      this.recorder.phase(t, phase, { split: !ends, label: phaseSplitLabels[phase] ?? phase });
      this.phase = phase;
      if (ends) this.end_ms = t;
    }
    this.stepsSinceScore += 1;
    if (acted || this.stepsSinceScore >= scoreSampleSteps) {
      this.stepsSinceScore = 0;
      const score = evaluateField(this.field.fieldState(), "final");
      this.recorder.score(t, score.red, score.blue);
    }
  }

  /**
   * Ends the run at the match end (if the clock ran out) or now. `score`
   * defaults to the last recorded score; pass the official match score
   * when there is one.
   */
  finish(options: { readonly completed: boolean; readonly createdAt: string; readonly score?: { readonly red: number; readonly blue: number } }): RunRecord {
    return this.recorder.finish({ duration_ms: this.end_ms ?? this.time_ms, ...options });
  }
}

import type { OverrideFieldSim } from "./field-sim.js";
import { evaluateField } from "./override.js";

export interface ScoreSample {
  /** Match time since the Match started, s. */
  readonly t_s: number;
  readonly red: number;
  readonly blue: number;
}

export interface RobotActionCounts {
  readonly grab: number;
  readonly release: number;
  readonly stack: number;
  readonly toggle: number;
}

export interface MatchStatistics {
  /** Live field score through the Match (the end-of-match evaluation at each moment, no Autonomous Bonus). */
  readonly timeline: readonly ScoreSample[];
  /** Mechanism actions per robot id, from the field's action log. */
  readonly perRobot: Readonly<Record<string, RobotActionCounts>>;
  /** Largest lead either way during the Match (positive: red ahead). */
  readonly largestLead: { readonly red: number; readonly blue: number };
}

/**
 * Records match statistics (Step 4): the score timeline, sampled every `sample_s`
 * of Match time, and every robot's mechanism actions. Call `step(field, rules)`
 * after each field step while the Match runs; `statistics()` at any time.
 */
export class MatchStatsRecorder {
  private readonly samples: ScoreSample[] = [];
  private readonly startTick: number;
  private readonly startActions: number;
  private nextSample_s = 0;

  constructor(field: OverrideFieldSim, private readonly sample_s = 0.5) {
    if (!(sample_s > 0)) throw new RangeError("sample_s must be positive");
    this.startTick = field.ticks;
    this.startActions = field.actions.length;
  }

  step(field: OverrideFieldSim, rules: "headToHead" | "skills" = "headToHead"): void {
    const t = (field.ticks - this.startTick) * field.step_s;
    if (t + 1e-9 < this.nextSample_s) return;
    const score = evaluateField(field.fieldState(), "final", rules);
    this.samples.push({ t_s: Math.round(t * 1000) / 1000, red: score.red, blue: score.blue });
    this.nextSample_s += this.sample_s;
  }

  statistics(field: OverrideFieldSim): MatchStatistics {
    const perRobot: Record<string, { grab: number; release: number; stack: number; toggle: number }> = {};
    for (const robot of field.snapshot().robots) perRobot[robot.id] = { grab: 0, release: 0, stack: 0, toggle: 0 };
    for (const action of field.actions.slice(this.startActions)) {
      const counts = (perRobot[action.robotId] ??= { grab: 0, release: 0, stack: 0, toggle: 0 });
      counts[action.action] += 1;
    }
    let red = 0;
    let blue = 0;
    for (const s of this.samples) {
      red = Math.max(red, s.red - s.blue);
      blue = Math.max(blue, s.blue - s.red);
    }
    return { timeline: [...this.samples], perRobot, largestLead: { red, blue } };
  }
}

import { assertNonNegative, assertPositive } from "./types.js";

export interface FixedStepResult {
  readonly steps: number;
  readonly interpolationAlpha: number;
}

/**
 * Converts variable render-frame durations into fixed physics ticks.
 * Excess accumulated time is retained instead of silently dropped.
 */
export class FixedStepClock {
  private accumulator_s = 0;

  public constructor(
    private readonly fixedTimestep_s: number,
    private readonly maxStepsPerFrame: number,
  ) {
    assertPositive(fixedTimestep_s, "fixedTimestep_s");
    if (!Number.isSafeInteger(maxStepsPerFrame) || maxStepsPerFrame <= 0) {
      throw new RangeError("maxStepsPerFrame must be a positive safe integer");
    }
  }

  public advance(frameDuration_s: number, step: () => void): FixedStepResult {
    assertNonNegative(frameDuration_s, "frameDuration_s");
    this.accumulator_s += frameDuration_s;

    let steps = 0;
    while (
      this.accumulator_s >= this.fixedTimestep_s &&
      steps < this.maxStepsPerFrame
    ) {
      step();
      this.accumulator_s -= this.fixedTimestep_s;
      steps += 1;
    }

    return {
      steps,
      interpolationAlpha: this.accumulator_s / this.fixedTimestep_s,
    };
  }

  public reset(): void {
    this.accumulator_s = 0;
  }
}

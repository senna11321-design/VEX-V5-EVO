import { assertPositive } from "./types.js";

export interface ReplayInput {
  readonly tick: number;
  readonly controlId: string;
  readonly value: number;
}

export interface PhysicsReplay {
  readonly schemaVersion: 1;
  readonly simulationVersion: string;
  readonly fixedTimestep_s: number;
  readonly randomSeed: number;
  readonly initialStateDocumentId: string;
  readonly inputs: readonly ReplayInput[];
}

export interface ReplayHeader {
  readonly simulationVersion: string;
  readonly fixedTimestep_s: number;
  readonly randomSeed: number;
  readonly initialStateDocumentId: string;
}

/** Records ordered controls for deterministic fixed-tick playback. */
export class ReplayRecorder {
  private readonly inputs: ReplayInput[] = [];

  public constructor(private readonly header: ReplayHeader) {
    assertPositive(header.fixedTimestep_s, "fixedTimestep_s");
  }

  public record(tick: number, controlId: string, value: number): void {
    const previous = this.inputs.at(-1);
    if (previous !== undefined && tick < previous.tick) {
      throw new RangeError("replay inputs must be recorded in tick order");
    }
    if (!Number.isSafeInteger(tick) || tick < 0) {
      throw new RangeError("tick must be a non-negative safe integer");
    }
    if (controlId.length === 0 || !Number.isFinite(value)) {
      throw new RangeError("replay input controls and values must be valid");
    }
    this.inputs.push({ tick, controlId, value });
  }

  public finish(): PhysicsReplay {
    const replay: PhysicsReplay = {
      schemaVersion: 1,
      ...this.header,
      inputs: this.inputs.map((input) => ({ ...input })),
    };
    validateReplay(replay);
    return replay;
  }
}

/** Validates tick ordering and header fields before deterministic replay. */
export function validateReplay(replay: PhysicsReplay): void {
  assertPositive(replay.fixedTimestep_s, "fixedTimestep_s");
  if (replay.simulationVersion.length === 0) {
    throw new RangeError("simulationVersion must not be empty");
  }
  if (replay.initialStateDocumentId.length === 0) {
    throw new RangeError("initialStateDocumentId must not be empty");
  }
  if (
    !Number.isSafeInteger(replay.randomSeed) ||
    replay.randomSeed < 0 ||
    replay.randomSeed > 0xffffffff
  ) {
    throw new RangeError("randomSeed must be an unsigned 32-bit integer");
  }
  let previousTick = -1;
  for (const input of replay.inputs) {
    if (!Number.isSafeInteger(input.tick) || input.tick < 0) {
      throw new RangeError("replay ticks must be non-negative safe integers");
    }
    if (input.tick < previousTick) {
      throw new RangeError("replay inputs must be ordered by tick");
    }
    if (input.controlId.length === 0 || !Number.isFinite(input.value)) {
      throw new RangeError("replay input controls and values must be valid");
    }
    previousTick = input.tick;
  }
}

/** Returns all inputs for one tick while preserving their recorded order. */
export function inputsAtTick(
  replay: PhysicsReplay,
  tick: number,
): readonly ReplayInput[] {
  validateReplay(replay);
  if (!Number.isSafeInteger(tick) || tick < 0) {
    throw new RangeError("tick must be a non-negative safe integer");
  }
  return replay.inputs.filter((input) => input.tick === tick);
}

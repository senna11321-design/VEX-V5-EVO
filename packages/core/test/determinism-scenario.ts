import {
  driveSpecFromAssembly,
  OverrideFieldSim,
  ReplayRecorder,
  sampleRobot,
  type PhysicsReplay,
  type RobotInput,
  inputsAtTick,
} from "../src/index.js";

/** The cross-OS determinism scenario (test/determinism.test.ts), kept apart so it can also run outside Vitest. */

const TICKS_PER_SECOND = 240;
/** Three loose Pins in the red robot's lane (it starts at (0.35, 0.90) facing +x). */
export const PINS: readonly (readonly [string, number, number])[] = [
  ["det.pin.a", 0.7, 0.84],
  ["det.pin.b", 0.7, 0.96],
  ["det.pin.c", 0.9, 0.9],
];

/** The fixed input recording: push the Pins, turn left, drive on, stop. */
export function recording(): PhysicsReplay {
  const recorder = new ReplayRecorder({ simulationVersion: "determinism-1", fixedTimestep_s: 1 / TICKS_PER_SECOND, randomSeed: 1, initialStateDocumentId: "override.headToHead+det.pins" });
  const at = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND);
  recorder.record(at(0), "left", 0.6);
  recorder.record(at(0), "right", 0.6);
  recorder.record(at(1.5), "left", -0.2);
  recorder.record(at(1.5), "right", 0.6);
  recorder.record(at(2), "left", 0.8);
  recorder.record(at(2), "right", 0.8);
  recorder.record(at(3), "left", 0);
  recorder.record(at(3), "right", 0);
  return recorder.finish();
}

const DURATION_TICKS = 4 * TICKS_PER_SECOND;

/** Plays the recording on the Head-to-Head field; returns one hash per simulated second and the Pins' final poses. */
export async function play(replay: PhysicsReplay) {
  const field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec: driveSpecFromAssembly(sampleRobot()) }], { layout: "headToHead" });
  for (const [id, x, y] of PINS) field.addObject(id, "pin", x, y, { halves: ["yellow", "red"] });
  let input: RobotInput = { left: 0, right: 0, grab: false, release: false };
  const hashes: string[] = [];
  for (let tick = 0; tick < DURATION_TICKS; tick += 1) {
    for (const change of inputsAtTick(replay, tick)) input = { ...input, [change.controlId]: change.value };
    field.step({ red1: input });
    if ((tick + 1) % TICKS_PER_SECOND === 0) hashes.push(field.stateHash());
  }
  const pins = field.snapshot().objects.filter((o) => o.id.startsWith("det.pin."));
  field.dispose();
  return { hashes, pins };
}

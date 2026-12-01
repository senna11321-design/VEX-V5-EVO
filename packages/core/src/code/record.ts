import sim from "../../data/games/override-sim.json";
import type { OverrideFieldSim } from "../game/field-sim.js";
import type { ControllerState, V5Bridge } from "./v5-bridge.js";
import { datan2, dcos, dsin } from "../physics/det-math.js";

/**
 * Record → code (Step 5 part C3, design section 10). While a program drives
 * the robot, the recorder samples every motor's command, the controller and
 * the robot's pose every `period_ms` (50 Hz). Two generators turn a recording
 * into V5 Python:
 * - `exactReplay`: sets each motor's command sample by sample, merging runs
 *   of identical samples into one `wait`. Same simulation, same seed → same
 *   path.
 * - `readableSteps`: splits the measured motion into straight, turn and pause
 *   segments and writes `drivetrain.drive_for`, `drivetrain.turn_for`,
 *   `wait`, and `spin_for` for mechanism motors.
 *
 * Both drift on a real robot (battery, wheel slip, field differences): the
 * page says so next to the generated code.
 */

const STEP_S = sim.simulation.fixedTimestep_s;
const REC = sim.recording;

export type MotorCommand = number | "brake" | "coast";

export interface RecordedMotor {
  readonly port: number;
  /** The program's `reverse` flag for this motor (replayed as is). */
  readonly reverse: boolean;
  /** True if the motor turns drive wheels (readable steps use the drivetrain for these). */
  readonly drive: boolean;
}

export interface RecordSample {
  /** Time since recording started, ms (a multiple of `period_ms`). */
  readonly t_ms: number;
  /** Command per Smart Port. */
  readonly commands: Readonly<Record<number, MotorCommand>>;
  /** Motor angle per Smart Port in the program's terms, degrees. */
  readonly angles_deg: Readonly<Record<number, number>>;
  /** Robot pose on the field: metres and radians counter-clockwise. */
  readonly pose: { readonly x_m: number; readonly y_m: number; readonly heading_rad: number };
  readonly controller: { readonly axes: readonly number[]; readonly buttons: readonly string[] };
}

export interface Recording {
  readonly period_ms: number;
  readonly motors: readonly RecordedMotor[];
  readonly samples: readonly RecordSample[];
}

/** Samples a running program on the 50 Hz grid (call `onStep` from the bridge's `beforeStep`). */
export class Recorder {
  private readonly samples: RecordSample[] = [];
  private startStep: number | null = null;
  private readonly motors: RecordedMotor[] = [];

  constructor(
    private readonly bridge: V5Bridge,
    private readonly field: OverrideFieldSim,
    private readonly robotId: string,
    /** Smart Ports whose motors turn drive wheels. */
    private readonly drivePorts: ReadonlySet<number>,
    private readonly controller: () => ControllerState,
  ) {}

  /** Steps done → sample when this step is on the grid (sample k at round(k × period / step)). */
  onStep(steps: number): void {
    this.startStep ??= steps;
    const k = this.samples.length;
    if (steps - this.startStep < Math.round((k * REC.period_ms) / 1000 / STEP_S)) return;
    this.take(k * REC.period_ms);
  }

  private take(t_ms: number): void {
    const commands: Record<number, MotorCommand> = {};
    const angles_deg: Record<number, number> = {};
    for (const [key, motor] of Object.entries(this.bridge.motorCommands())) {
      const port = Number(key);
      commands[port] = motor.command;
      angles_deg[port] = this.bridge.motorAngleDeg(port);
      if (!this.motors.some((m) => m.port === port)) this.motors.push({ port, reverse: motor.reverse, drive: this.drivePorts.has(port) });
    }
    const robot = this.field.snapshot().robots.find((r) => r.id === this.robotId)!;
    const c = this.controller();
    this.samples.push({ t_ms, commands, angles_deg, pose: { x_m: robot.position_m.x, y_m: robot.position_m.y, heading_rad: robot.heading_rad }, controller: { axes: [...c.axes], buttons: [...c.buttons] } });
  }

  recording(): Recording {
    return { period_ms: REC.period_ms, motors: [...this.motors].sort((a, b) => a.port - b.port), samples: [...this.samples] };
  }
}

const num = (v: number, digits = 1) => String(Number(v.toFixed(digits)));

/** Variable name for a motor the generated function creates itself. */
const motorVar = (port: number) => `replay_port${port}`;

function commandLine(name: string, command: MotorCommand): string {
  if (command === "brake") return `${name}.stop(BRAKE)`;
  if (command === "coast") return `${name}.stop(COAST)`;
  return `${name}.spin(FORWARD, ${num(command, 3)}, PERCENT)`;
}

const sameCommand = (a: MotorCommand | undefined, b: MotorCommand | undefined) => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9);

/**
 * Exact replay as an `autonomous()` function. Motors are created inside it
 * with the recorded `reverse` flags so it runs whatever the rest of the
 * program defines.
 */
export function exactReplay(rec: Recording, functionName = "autonomous"): string {
  const lines = [
    `def ${functionName}():`,
    `    # Exact replay recorded in EVO: ${num((rec.samples.length * rec.period_ms) / 1000, 2)} s at ${num(1000 / rec.period_ms, 0)} Hz (${rec.period_ms} ms samples, identical runs merged).`,
    "    # Replayed motor commands drift on a real robot (battery, wheel slip, field differences).",
  ];
  for (const m of rec.motors) lines.push(`    ${motorVar(m.port)} = Motor(Ports.PORT${m.port}, GearSetting.RATIO_18_1, ${m.reverse ? "True" : "False"})`);
  let last: Readonly<Record<number, MotorCommand>> = {};
  let i = 0;
  while (i < rec.samples.length) {
    const s = rec.samples[i]!;
    let n = 1;
    while (i + n < rec.samples.length && rec.motors.every((m) => sameCommand(rec.samples[i + n]!.commands[m.port], s.commands[m.port]))) n += 1;
    for (const m of rec.motors) {
      const command = s.commands[m.port];
      if (command !== undefined && !sameCommand(command, last[m.port])) lines.push(`    ${commandLine(motorVar(m.port), command)}`);
    }
    last = s.commands;
    lines.push(`    wait(${n * rec.period_ms}, MSEC)`);
    i += n;
  }
  for (const m of rec.motors) lines.push(`    ${motorVar(m.port)}.stop(BRAKE)`);
  if (rec.motors.length === 0) lines.push("    pass");
  return lines.join("\n") + "\n";
}

export type Step =
  | { readonly kind: "drive"; readonly start_ms: number; readonly distance_mm: number }
  | { readonly kind: "turn"; readonly start_ms: number; readonly angle_deg: number }
  | { readonly kind: "wait"; readonly start_ms: number; readonly duration_ms: number }
  | { readonly kind: "spin"; readonly start_ms: number; readonly port: number; readonly angle_deg: number; readonly velocity_pct: number };

type Motion = "drive" | "turn" | "pause";

const wrapPi = (a: number) => datan2(dsin(a), dcos(a));

/**
 * Straight, turn and pause segments from the recorded poses, plus mechanism
 * moves. APPROXIMATION (docs/LIMITATIONS.md "Coding"): an arc becomes
 * whichever of driving or turning dominates; mechanism moves become
 * sequential `spin_for` steps even when they overlapped driving.
 */
export function segmentSteps(rec: Recording, trackWidth_mm: number): Step[] {
  const s = rec.samples;
  if (s.length < 2) return [];
  const dt = rec.period_ms / 1000;
  const halfTrack = trackWidth_mm / 2000;
  const turnThreshold = (REC.turnRate_deg_s * Math.PI) / 180;
  // Classify each interval between samples; keep its forward travel (m) and turn (rad, counter-clockwise).
  const kinds: Motion[] = [];
  const forward: number[] = [];
  const turn: number[] = [];
  for (let i = 0; i + 1 < s.length; i += 1) {
    const a = s[i]!.pose;
    const b = s[i + 1]!.pose;
    const d = (b.x_m - a.x_m) * dcos(a.heading_rad) + (b.y_m - a.y_m) * dsin(a.heading_rad);
    const h = wrapPi(b.heading_rad - a.heading_rad);
    forward.push(d);
    turn.push(h);
    const v = d / dt;
    const w = h / dt;
    kinds.push(Math.abs(w) > turnThreshold && Math.abs(w) * halfTrack > Math.abs(v) ? "turn" : Math.abs(v) > REC.straightSpeed_m_s ? "drive" : "pause");
  }
  // Runs of one kind: [kind, first interval, interval count].
  let runs: [Motion, number, number][] = [];
  for (let i = 0; i < kinds.length; i += 1) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kinds[i]) last[2] += 1;
    else runs.push([kinds[i]!, i, 1]);
  }
  // Short motions and short pauses join their neighbour (the previous one, or the next at the start).
  const minimum = (kind: Motion) => (kind === "pause" ? REC.minPause_ms : REC.minSegment_ms) / rec.period_ms;
  while (runs.length > 1) {
    const i = runs.findIndex((r) => r[2] < minimum(r[0]));
    if (i < 0) break;
    const target = i > 0 ? i - 1 : i + 1;
    const [a, b] = target < i ? [runs[target]!, runs[i]!] : [runs[i]!, runs[target]!];
    const keep = runs[target]![0];
    const merged: [Motion, number, number] = [keep, a[1], a[2] + b[2]];
    runs = [...runs.slice(0, Math.min(i, target)), merged, ...runs.slice(Math.max(i, target) + 1)];
    // Neighbours of the same kind become one run.
    runs = runs.reduce<[Motion, number, number][]>((out, r) => {
      const prev = out[out.length - 1];
      if (prev !== undefined && prev[0] === r[0]) prev[2] += r[2];
      else out.push([...r]);
      return out;
    }, []);
  }
  // Forward travel during a turn or pause (a drive still rolling to a stop) counts for the nearest
  // earlier drive, or the next one at the start, so drive distances add up.
  const sum = (values: readonly number[], first: number, count: number) => values.slice(first, first + count).reduce((t, v) => t + v, 0);
  const travel = runs.map(([kind, first, count]) => (kind === "drive" ? sum(forward, first, count) : 0));
  runs.forEach(([kind, first, count], i) => {
    if (kind === "drive") return;
    const before = runs.slice(0, i).map((r) => r[0]).lastIndexOf("drive");
    const after = runs.findIndex((r, j) => j > i && r[0] === "drive");
    const target = before >= 0 ? before : after;
    if (target >= 0) travel[target]! += sum(forward, first, count);
  });
  const steps: Step[] = [];
  runs.forEach(([kind, first, count], i) => {
    const a = s[first]!;
    if (kind === "pause") {
      if (first > 0 && first + count < kinds.length) steps.push({ kind: "wait", start_ms: a.t_ms, duration_ms: count * rec.period_ms });
    } else if (kind === "drive") {
      steps.push({ kind: "drive", start_ms: a.t_ms, distance_mm: travel[i]! * 1000 });
    } else {
      // Summed wrapped changes keep turns past 180°; clockwise is positive (VEX).
      steps.push({ kind: "turn", start_ms: a.t_ms, angle_deg: (-sum(turn, first, count) * 180) / Math.PI });
    }
  });
  // Tidy: a tiny drive between two turns is a controller settling (turn_for overshoots, then corrects); drop it
  // and join what is then back-to-back: turns add up to the net turn, drives to the total distance.
  const tidy: Step[] = [];
  for (const step of steps.filter((st) => st.kind !== "drive" || Math.abs(st.distance_mm) >= REC.minDrive_mm)) {
    const last = tidy[tidy.length - 1];
    if (last?.kind === "turn" && step.kind === "turn") tidy[tidy.length - 1] = { ...last, angle_deg: last.angle_deg + step.angle_deg };
    else if (last?.kind === "drive" && step.kind === "drive") tidy[tidy.length - 1] = { ...last, distance_mm: last.distance_mm + step.distance_mm };
    else tidy.push(step);
  }
  steps.splice(0, steps.length, ...tidy);
  // Mechanism motors: each run of a non-zero command becomes a spin_for by the measured angle.
  for (const m of rec.motors.filter((motor) => !motor.drive)) {
    let i = 0;
    while (i < s.length) {
      const c = s[i]!.commands[m.port];
      if (typeof c !== "number" || Math.abs(c) < 1e-9) { i += 1; continue; }
      let j = i;
      let sum = 0;
      while (j < s.length && typeof s[j]!.commands[m.port] === "number" && Math.abs(s[j]!.commands[m.port] as number) > 1e-9) { sum += Math.abs(s[j]!.commands[m.port] as number); j += 1; }
      const end = s[Math.min(j, s.length - 1)]!;
      const angle = (end.angles_deg[m.port] ?? 0) - (s[i]!.angles_deg[m.port] ?? 0);
      steps.push({ kind: "spin", start_ms: s[i]!.t_ms, port: m.port, angle_deg: angle, velocity_pct: sum / (j - i) });
      i = j;
    }
  }
  return steps.sort((x, y) => x.start_ms - y.start_ms);
}

export interface ReadableOptions {
  /** Track width the program's drivetrain uses, mm (to tell turns from arcs). */
  readonly trackWidth_mm: number;
  /** Name of the drivetrain variable in the program. */
  readonly drivetrain?: string;
  /** Program variable name per mechanism port (defaults to a Motor made in the function). */
  readonly motorNames?: Readonly<Record<number, string>>;
  readonly functionName?: string;
}

/** Readable steps as an `autonomous()` function using the program's drivetrain. */
export function readableSteps(rec: Recording, options: ReadableOptions): string {
  const dt = options.drivetrain ?? "drivetrain";
  const steps = segmentSteps(rec, options.trackWidth_mm);
  const lines = [
    `def ${options.functionName ?? "autonomous"}():`,
    "    # Readable steps from a recording in EVO (measured distance and heading in the simulator).",
    "    # Uses the drivetrain defined above. Steps drift less on a real robot with a SmartDrive (Inertial heading).",
  ];
  const names: Record<number, string> = {};
  for (const m of rec.motors.filter((motor) => !motor.drive)) {
    const given = options.motorNames?.[m.port];
    if (given !== undefined) names[m.port] = given;
    else {
      names[m.port] = motorVar(m.port);
      if (steps.some((st) => st.kind === "spin" && st.port === m.port)) lines.push(`    ${motorVar(m.port)} = Motor(Ports.PORT${m.port}, GearSetting.RATIO_18_1, ${m.reverse ? "True" : "False"})`);
    }
  }
  for (const st of steps) {
    if (st.kind === "drive") lines.push(`    ${dt}.drive_for(${st.distance_mm >= 0 ? "FORWARD" : "REVERSE"}, ${num(Math.abs(st.distance_mm), 0)}, MM)`);
    if (st.kind === "turn") lines.push(`    ${dt}.turn_for(${st.angle_deg >= 0 ? "RIGHT" : "LEFT"}, ${num(Math.abs(st.angle_deg), 0)}, DEGREES)`);
    if (st.kind === "wait") lines.push(`    wait(${Math.round(st.duration_ms)}, MSEC)`);
    if (st.kind === "spin") lines.push(`    ${names[st.port]}.spin_for(${st.angle_deg >= 0 ? "FORWARD" : "REVERSE"}, ${num(Math.abs(st.angle_deg), 0)}, DEGREES, ${num(st.velocity_pct, 0)}, PERCENT)`);
  }
  if (steps.length === 0) lines.push("    pass  # nothing moved while recording");
  return lines.join("\n") + "\n";
}

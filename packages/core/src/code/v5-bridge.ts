import sim from "../../data/games/override-sim.json";
import type { OverrideFieldSim, RobotInput } from "../game/field-sim.js";

/**
 * The simulation side of the V5 Python API (`vex` module). Python calls these
 * methods synchronously; every call is in simulated time, advanced only by
 * `waitMs` (and by `poll` for programs that never wait). Headless and
 * deterministic: the host supplies controller state and optional pacing.
 *
 * Written from the public V5 Python reference (https://api.vex.com/v5/home/python/);
 * no VEX code is used.
 */

/** Smart Port number (1–21) → device. */
export type PortMap = Readonly<Record<number, { readonly kind: "motor"; readonly instance: string; readonly reversed?: boolean }>>;

export interface ControllerState {
  /** Axis 1–4 in percent, −100…100 (VEX: axis3 = left stick Y, axis4 = left X, axis2 = right Y, axis1 = right X). */
  readonly axes: readonly [number, number, number, number];
  /** Pressed buttons by VEX name: L1 L2 R1 R2 A B X Y Up Down Left Right. */
  readonly buttons: ReadonlySet<string>;
}

export const CONTROLLER_BUTTONS = ["L1", "L2", "R1", "R2", "A", "B", "X", "Y", "Up", "Down", "Left", "Right"] as const;

export interface BridgeHost {
  /** Latest controller state (from the page, a gamepad or a recording). */
  controller(): ControllerState;
  /** Called after each simulated step so the host can pace to real time and draw. */
  afterStep?(time_s: number): void;
  /** Throws to interrupt the program (Stop, or the end of a match period). */
  checkInterrupt?(): void;
  /** Match phase for `Competition` getters: "free" outside a match. */
  phase?(): "free" | "pre-match" | "autonomous" | "driver" | "scoring" | "ended";
}

/** Controller screen: 3 rows (V5 Controller). */
export interface ControllerScreen {
  readonly rows: readonly [string, string, string];
  readonly rumble: string | null;
}

type MotorMode =
  | { readonly kind: "stopped"; readonly hold: boolean; readonly holdAngle_rad: number }
  | { readonly kind: "velocity"; readonly target_rad_s: number }
  | { readonly kind: "position"; readonly target_rad: number; readonly speed_rad_s: number };

/** One entry on the simulated Brain screen display list. */
export type ScreenOp =
  | { readonly op: "text"; readonly row: number; readonly column: number; readonly text: string }
  | { readonly op: "clear" }
  | { readonly op: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  | { readonly op: "circle"; readonly x: number; readonly y: number; readonly r: number }
  | { readonly op: "line"; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number };

const STEP_S = sim.simulation.fixedTimestep_s;
const FREE_SPEED = sim.motor.freeSpeed_rad_s;
/** Velocity loop gain, position tolerance and auto-step rate: stated tuning values (data), not VEX firmware. */
const VELOCITY_GAIN = sim.program.velocityGain_per_rad_s;
const POSITION_TOLERANCE_RAD = (sim.program.positionTolerance_deg * Math.PI) / 180;
const CALLS_PER_AUTO_STEP = sim.program.callsPerAutoStep;
const HOLD_GAIN = sim.program.holdGain_per_rad;

export class V5Bridge {
  private time_s = 0;
  private readonly modes = new Map<number, MotorMode>();
  private readonly velocitySetting = new Map<number, number>();
  private readonly screen: ScreenOp[] = [];
  private cursor = { row: 1, column: 1 };
  private readonly output: string[] = [];
  private callsSinceStep = 0;
  private readonly programReversed = new Map<number, boolean>();
  private controllerRows: [string, string, string] = ["", "", ""];
  private controllerCursor = { row: 1, column: 1 };
  private rumblePattern: string | null = null;
  /** True once the program created `Competition(driver_control, autonomous)`. */
  competition = false;

  constructor(
    private readonly field: OverrideFieldSim,
    private readonly robotId: string,
    private readonly ports: PortMap,
    private readonly host: BridgeHost,
  ) {}

  // ---------- time ----------

  timeMs(): number {
    return Math.round(this.time_s * 1000 * 1e6) / 1e6;
  }

  /** Advances the simulation by `ms` milliseconds (VEX `wait`). */
  waitMs(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError("wait time must be a non-negative number");
    const steps = Math.round(ms / 1000 / STEP_S);
    for (let i = 0; i < steps; i += 1) this.step();
  }

  /**
   * Counts an API call; every `CALLS_PER_AUTO_STEP` calls advances one step,
   * so a loop that never waits still lets the robot move.
   * APPROXIMATION: a real V5 Brain time-slices threads; here time only moves inside API calls.
   */
  poll(): void {
    this.host.checkInterrupt?.();
    this.callsSinceStep += 1;
    if (this.callsSinceStep >= CALLS_PER_AUTO_STEP) this.step();
  }

  private step(): void {
    this.host.checkInterrupt?.();
    this.callsSinceStep = 0;
    const motors: Record<string, number> = {};
    for (const [port, device] of Object.entries(this.ports)) {
      const p = Number(port);
      const sign = this.reversed(p) ? -1 : 1;
      const reading = this.field.motorReading(this.robotId, device.instance);
      const angle = sign * reading.angle_rad;
      const speed = sign * reading.speed_rad_s;
      const mode = this.modes.get(p) ?? { kind: "stopped", hold: false, holdAngle_rad: 0 };
      let command = 0;
      if (mode.kind === "velocity") {
        // Feed-forward (linear curve: command c gives c × free speed unloaded) plus proportional correction.
        command = mode.target_rad_s / FREE_SPEED + VELOCITY_GAIN * (mode.target_rad_s - speed);
      } else if (mode.kind === "position") {
        const error = mode.target_rad - angle;
        if (Math.abs(error) > POSITION_TOLERANCE_RAD) {
          const target = Math.sign(error) * Math.min(mode.speed_rad_s, Math.abs(error) / (4 * STEP_S));
          command = target / FREE_SPEED + VELOCITY_GAIN * (target - speed);
        }
      } else if (mode.hold) {
        command = HOLD_GAIN * (mode.holdAngle_rad - angle);
      }
      motors[device.instance] = Math.max(-1, Math.min(1, sign * command));
    }
    const input: RobotInput = { left: 0, right: 0, grab: false, release: false, motors };
    this.field.step({ [this.robotId]: input });
    this.time_s += STEP_S;
    this.host.afterStep?.(this.time_s);
  }

  // ---------- motors ----------

  private device(port: number) {
    const device = this.ports[port];
    if (device === undefined) throw new Error(`Nothing is plugged into port ${port}. Assign a motor to port ${port} in the Ports table.`);
    return device;
  }

  /** Table reversal (wiring) combined with the program's `reverse` flag. */
  private reversed(port: number): boolean {
    return (this.ports[port]?.reversed ?? false) !== (this.programReversed.get(port) ?? false);
  }

  /** `Motor(port, gears, reverse)`: checks the port has a motor and records `reverse`. */
  registerMotor(port: number, reverse: boolean): void {
    this.device(port);
    this.programReversed.set(port, reverse);
  }

  /** Free speed of the simulated cartridge, rpm. */
  freeSpeedRpm(): number {
    return (FREE_SPEED * 60) / (2 * Math.PI);
  }

  /** Motor angle in degrees, after reversal. */
  motorPositionDeg(port: number): number {
    this.poll();
    const device = this.device(port);
    return ((this.reversed(port) ? -1 : 1) * this.field.motorReading(this.robotId, device.instance).angle_rad * 180) / Math.PI;
  }

  motorVelocityRpm(port: number): number {
    this.poll();
    const device = this.device(port);
    return ((this.reversed(port) ? -1 : 1) * this.field.motorReading(this.robotId, device.instance).speed_rad_s * 60) / (2 * Math.PI);
  }

  setMotorPositionDeg(port: number, degrees: number): void {
    const device = this.device(port);
    this.field.setMotorAngle(this.robotId, device.instance, ((this.reversed(port) ? -1 : 1) * degrees * Math.PI) / 180);
  }

  /** Default spin velocity in percent (VEX `set_velocity`, 50 % unless set). */
  setVelocityPct(port: number, percent: number): void {
    this.device(port);
    this.velocitySetting.set(port, Math.max(-100, Math.min(100, percent)));
  }

  velocitySettingPct(port: number): number {
    return this.velocitySetting.get(port) ?? 50;
  }

  /** Spin at `percent` of free speed (signed) until told otherwise. */
  spin(port: number, percent: number): void {
    this.poll();
    this.device(port);
    this.modes.set(port, { kind: "velocity", target_rad_s: (Math.max(-100, Math.min(100, percent)) / 100) * FREE_SPEED });
  }

  /** Start a move to an absolute angle; returns immediately. */
  spinTo(port: number, degrees: number, percent: number): void {
    this.poll();
    this.device(port);
    this.modes.set(port, { kind: "position", target_rad: (degrees * Math.PI) / 180, speed_rad_s: (Math.abs(percent) / 100) * FREE_SPEED });
  }

  isDone(port: number): boolean {
    this.poll();
    const mode = this.modes.get(port);
    if (mode?.kind !== "position") return true;
    return Math.abs(mode.target_rad - (this.motorPositionDeg(port) * Math.PI) / 180) <= POSITION_TOLERANCE_RAD;
  }

  stop(port: number, mode: "coast" | "brake" | "hold" = "brake"): void {
    this.poll();
    this.device(port);
    this.modes.set(port, { kind: "stopped", hold: mode === "hold" || mode === "brake", holdAngle_rad: (this.motorPositionDeg(port) * Math.PI) / 180 });
  }

  // ---------- controller ----------

  controllerAxis(axis: number): number {
    this.poll();
    if (![1, 2, 3, 4].includes(axis)) throw new RangeError("Controller axes are 1–4");
    return this.host.controller().axes[axis - 1]!;
  }

  controllerButton(name: string): boolean {
    this.poll();
    if (!(CONTROLLER_BUTTONS as readonly string[]).includes(name)) throw new RangeError(`Unknown controller button ${name}`);
    return this.host.controller().buttons.has(name);
  }

  controllerPrint(text: string): void {
    const r = Math.min(3, Math.max(1, this.controllerCursor.row)) - 1;
    const row = this.controllerRows[r]!.padEnd(this.controllerCursor.column - 1);
    this.controllerRows[r] = (row.slice(0, this.controllerCursor.column - 1) + text).slice(0, 19);
    this.controllerCursor = { row: this.controllerCursor.row, column: this.controllerCursor.column + text.length };
  }

  controllerSetCursor(row: number, column: number): void {
    this.controllerCursor = { row, column };
  }

  controllerNextRow(): void {
    this.controllerCursor = { row: this.controllerCursor.row + 1, column: 1 };
  }

  controllerClear(): void {
    this.controllerRows = ["", "", ""];
    this.controllerCursor = { row: 1, column: 1 };
  }

  controllerRumble(pattern: string): void {
    this.rumblePattern = pattern;
  }

  /** Controller screen rows and the last rumble pattern (cleared once read). */
  takeControllerScreen(): ControllerScreen {
    const out = { rows: [...this.controllerRows] as [string, string, string], rumble: this.rumblePattern };
    this.rumblePattern = null;
    return out;
  }

  // ---------- competition ----------

  registerCompetition(): void {
    this.competition = true;
  }

  matchPhase(): string {
    return this.host.phase?.() ?? "free";
  }

  // ---------- Brain screen and console ----------

  screenRect(x: number, y: number, w: number, h: number): void {
    this.screen.push({ op: "rect", x, y, w, h });
  }

  screenCircle(x: number, y: number, r: number): void {
    this.screen.push({ op: "circle", x, y, r });
  }

  screenLine(x1: number, y1: number, x2: number, y2: number): void {
    this.screen.push({ op: "line", x1, y1, x2, y2 });
  }


  screenPrint(text: string): void {
    this.screen.push({ op: "text", row: this.cursor.row, column: this.cursor.column, text });
    this.cursor = { row: this.cursor.row, column: this.cursor.column + text.length };
  }

  screenNextRow(): void {
    this.cursor = { row: this.cursor.row + 1, column: 1 };
  }

  screenSetCursor(row: number, column: number): void {
    this.cursor = { row, column };
  }

  screenClear(): void {
    this.screen.length = 0;
    this.screen.push({ op: "clear" });
    this.cursor = { row: 1, column: 1 };
  }

  screenDraw(op: ScreenOp): void {
    this.screen.push(op);
  }

  /** Display list since the last clear (for the Brain panel). */
  screenOps(): readonly ScreenOp[] {
    const last = this.screen.map((o) => o.op).lastIndexOf("clear");
    return this.screen.slice(last + 1);
  }

  consoleWrite(text: string): void {
    this.output.push(text);
  }

  consoleLines(): readonly string[] {
    return this.output;
  }
}

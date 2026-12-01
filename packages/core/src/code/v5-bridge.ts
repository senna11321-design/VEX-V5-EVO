import sim from "../../data/games/override-sim.json";
import type { OverrideFieldSim, RobotInput } from "../game/field-sim.js";
import { readDistance, readGyroRate, type GyroState } from "../physics/sensors.js";
import { datan2, dcos, dsin } from "../physics/det-math.js";

/**
 * The simulation side of the V5 Python API (`vex` module). Python calls these
 * methods synchronously; every call is in simulated time, advanced only by
 * `waitMs` (and by `poll` for programs that never wait). Headless and
 * deterministic: the host supplies controller state and optional pacing.
 *
 * Written from the public V5 Python reference (https://api.vex.com/v5/home/python/);
 * no VEX code is used.
 */

/** A device in a Smart Port. */
export type SmartDevice =
  | { readonly kind: "motor"; readonly instance: string; readonly reversed?: boolean }
  | { readonly kind: "inertial" };

/** Smart Port number (1–21) → device. */
export type PortMap = Readonly<Record<number, SmartDevice>>;

export const THREE_WIRE_PORTS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
export type ThreeWirePort = (typeof THREE_WIRE_PORTS)[number];

/**
 * A device in a 3-wire port. A Potentiometer measures the shaft of the named
 * motor (APPROXIMATION: mounted on that motor's output).
 */
export type ThreeWireDevice =
  | { readonly kind: "bumper" }
  | { readonly kind: "potentiometer"; readonly motor: string }
  | { readonly kind: "sonar" };

/** 3-wire port letter (a–h) → device. */
export type ThreeWireMap = Readonly<Partial<Record<ThreeWirePort, ThreeWireDevice>>>;

export const THREE_WIRE_NAMES: Readonly<Record<ThreeWireDevice["kind"], string>> = { bumper: "Bumper Switch", potentiometer: "Potentiometer", sonar: "Range Finder" };

export interface BridgeOptions {
  readonly threeWire?: ThreeWireMap;
  /** Seed for sensor noise (unsigned 32-bit, not 0); defaults to the data file's seed. */
  readonly seed?: number;
  /** Port → multiplier on that motor's command (Monte Carlo strength variation); default 1. */
  readonly motorGain?: Readonly<Record<number, number>>;
}

/** Brain screen touch as the page reports it (pixels, 0–479 × 0–239). */
export interface TouchState {
  readonly pressing: boolean;
  readonly x: number;
  readonly y: number;
}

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
  /** Called before each simulated step with the number of steps done so far (for recording). */
  beforeStep?(steps: number): void;
  /** Called after each simulated step so the host can pace to real time and draw. */
  afterStep?(time_s: number): void;
  /** Throws to interrupt the program (Stop, or the end of a match period). */
  checkInterrupt?(): void;
  /** Match phase for `Competition` getters: "free" outside a match. */
  phase?(): "free" | "pre-match" | "autonomous" | "driver" | "scoring" | "ended";
  /** Brain screen touch (the Brain panel); not touched when omitted. */
  touch?(): TouchState;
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
// Read at use time, so expert-mode overrides (sim-params.ts) take effect.
const FREE_SPEED = () => sim.motor.freeSpeed_rad_s;
/** Velocity loop gain, position tolerance and auto-step rate: stated tuning values (data), not VEX firmware. */
const VELOCITY_GAIN = () => sim.program.velocityGain_per_rad_s;
const POSITION_TOLERANCE_RAD = () => (sim.program.positionTolerance_deg * Math.PI) / 180;
const CALLS_PER_AUTO_STEP = sim.program.callsPerAutoStep;
const HOLD_GAIN = () => sim.program.holdGain_per_rad;
const SENSORS = sim.sensors;
const DISPATCH_STEPS = Math.max(1, Math.round(sim.program.dispatchInterval_ms / 1000 / STEP_S));
/** Most events kept for a program that never reaches a wait() (older ones are dropped). */
const MAX_EVENTS = 256;
const RAD = 180 / Math.PI;

const wrapPi = (a: number) => datan2(dsin(a), dcos(a));

interface InertialState {
  gyro: GyroState;
  /** Integrated measured turn, radians, counter-clockwise positive. */
  angle_rad: number;
  lastHeading_rad: number;
  rate_rad_s: number;
  /** VEX rotation and heading offsets, degrees (set_rotation / set_heading). */
  rotationOffset_deg: number;
  headingOffset_deg: number;
}

export class V5Bridge {
  private time_s = 0;
  private stepCount = 0;
  /** Ideal end time of the last `wait`, seconds (see stepsFor). */
  private waitClock_s = 0;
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
  private readonly threeWire: ThreeWireMap;
  private inertial: InertialState | null = null;
  private sonarRandom: number;
  private readonly watched = new Set<string>();
  private readonly previous = new Map<string, number>();
  private readonly events: string[] = [];
  private lastTouch = { x: 0, y: 0 };
  /** True once the program created `Competition(driver_control, autonomous)`. */
  competition = false;

  constructor(
    private readonly field: OverrideFieldSim,
    private readonly robotId: string,
    private readonly ports: PortMap,
    private readonly host: BridgeHost,
    options: BridgeOptions = {},
  ) {
    this.threeWire = options.threeWire ?? {};
    const seed = (options.seed ?? SENSORS.seed) >>> 0;
    if (seed === 0) throw new RangeError("sensor seed must be a non-zero 32-bit integer");
    this.seed = seed;
    this.motorGain = options.motorGain ?? {};
    // A different (fixed) stream for the Range Finder so its noise does not depend on the gyro's.
    this.sonarRandom = (seed ^ 0x9e3779b9) >>> 0 || 1;
  }

  private readonly seed: number;
  private readonly motorGain: Readonly<Record<number, number>>;

  // ---------- time ----------

  timeMs(): number {
    return Math.round(this.time_s * 1000 * 1e6) / 1e6;
  }

  /** Advances the simulation by `ms` milliseconds (VEX `wait`). */
  waitMs(ms: number): void {
    this.waitSteps(this.stepsFor(ms));
  }

  /**
   * Whole simulation steps for a `wait` of `ms` milliseconds. Consecutive
   * waits keep an exact clock (the rounding of one wait is carried into the
   * next), so `wait(20, MSEC)` repeated 50 times is exactly 1 s, and a 50 Hz
   * recording replays on the same steps. The clock restarts at the current
   * time when other commands moved time on by more than half a step.
   */
  stepsFor(ms: number): number {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError("wait time must be a non-negative number");
    const start = this.time_s - this.waitClock_s > STEP_S / 2 ? this.time_s : this.waitClock_s;
    this.waitClock_s = start + ms / 1000;
    return Math.max(0, Math.round((this.waitClock_s - this.time_s) / STEP_S));
  }

  /** Simulation steps done so far. */
  steps(): number {
    return this.stepCount;
  }

  /**
   * Each motor's current command in the program's own terms: a percent for
   * velocity control (a position move reports its measured velocity), or a
   * stop. Used to record driving as code.
   */
  motorCommands(): Readonly<Record<number, { readonly reverse: boolean; readonly command: number | "brake" | "coast" }>> {
    const out: Record<number, { reverse: boolean; command: number | "brake" | "coast" }> = {};
    for (const [key, device] of Object.entries(this.ports)) {
      if (device.kind !== "motor") continue;
      const port = Number(key);
      const mode = this.modes.get(port) ?? { kind: "stopped", hold: false, holdAngle_rad: 0 };
      const reading = this.field.motorReading(this.robotId, device.instance);
      const command = mode.kind === "velocity" ? (mode.target_rad_s / FREE_SPEED()) * 100
        : mode.kind === "position" ? ((this.reversed(port) ? -1 : 1) * reading.speed_rad_s / FREE_SPEED()) * 100
        : mode.hold ? "brake" : "coast";
      out[port] = { reverse: this.programReversed.get(port) ?? false, command };
    }
    return out;
  }

  /** Advances `steps` fixed steps. */
  waitSteps(steps: number): void {
    for (let i = 0; i < steps; i += 1) this.step();
  }

  /** Steps between event-callback checks inside a long `wait()` (data: dispatchInterval_ms). */
  dispatchSteps(): number {
    return DISPATCH_STEPS;
  }

  /** Tuning values the `vex` module's control loops use (data, not VEX firmware). */
  programTuning(): { readonly gain_pct_per_deg: number; readonly minimumSpeed_pct: number; readonly settleRate_deg_s: number; readonly dispatchInterval_ms: number } {
    const t = sim.program.smartTurn;
    return { gain_pct_per_deg: t.gain_pct_per_deg, minimumSpeed_pct: t.minimumSpeed_pct, settleRate_deg_s: t.settleRate_deg_s, dispatchInterval_ms: sim.program.dispatchInterval_ms };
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
    this.host.beforeStep?.(this.stepCount);
    this.callsSinceStep = 0;
    const motors: Record<string, number> = {};
    for (const [port, device] of Object.entries(this.ports)) {
      if (device.kind !== "motor") continue;
      const p = Number(port);
      const sign = this.reversed(p) ? -1 : 1;
      const reading = this.field.motorReading(this.robotId, device.instance);
      const angle = sign * reading.angle_rad;
      const speed = sign * reading.speed_rad_s;
      const mode = this.modes.get(p) ?? { kind: "stopped", hold: false, holdAngle_rad: 0 };
      let command = 0;
      if (mode.kind === "velocity") {
        // Feed-forward (linear curve: command c gives c × free speed unloaded) plus proportional correction.
        command = mode.target_rad_s / FREE_SPEED() + VELOCITY_GAIN() * (mode.target_rad_s - speed);
      } else if (mode.kind === "position") {
        const error = mode.target_rad - angle;
        if (Math.abs(error) > POSITION_TOLERANCE_RAD()) {
          const target = Math.sign(error) * Math.min(mode.speed_rad_s, Math.abs(error) / (4 * STEP_S));
          command = target / FREE_SPEED() + VELOCITY_GAIN() * (target - speed);
        }
      } else if (mode.hold) {
        command = HOLD_GAIN() * (mode.holdAngle_rad - angle);
      }
      motors[device.instance] = Math.max(-1, Math.min(1, sign * command * (this.motorGain[p] ?? 1)));
    }
    const input: RobotInput = { left: 0, right: 0, grab: false, release: false, motors };
    this.field.step({ [this.robotId]: input });
    this.time_s += STEP_S;
    this.stepCount += 1;
    this.updateInertial();
    this.recordEvents();
    this.host.afterStep?.(this.time_s);
  }

  // ---------- events (callbacks) ----------

  /**
   * Watches an event source so edges are recorded every simulation step,
   * even between the program's `wait()` calls. Keys: `button:A`, `axis:3`,
   * `screen`, `bumper:a`, `pot:a`, `inertial`.
   */
  subscribe(source: string): void {
    if (this.watched.has(source)) return;
    this.watched.add(source);
    this.previous.set(source, this.sample(source));
  }

  private sample(source: string): number {
    const [kind, arg] = source.split(":");
    if (kind === "button") return this.host.controller().buttons.has(arg!) ? 1 : 0;
    if (kind === "axis") return this.host.controller().axes[Number(arg) - 1] ?? 0;
    if (kind === "screen") return this.host.touch?.().pressing === true ? 1 : 0;
    if (kind === "bumper") return this.bumperContact() ? 1 : 0;
    if (kind === "pot") return Math.round(this.potentiometerRaw(arg as ThreeWirePort) * 10) / 10;
    if (kind === "inertial") return Math.round(this.rotationDeg() * 100) / 100;
    throw new RangeError(`unknown event source ${source}`);
  }

  /** Records `source:pressed` / `source:released` (switches) and `source:changed` (values). */
  private recordEvents(): void {
    const touch = this.host.touch?.();
    if (touch?.pressing === true) this.lastTouch = { x: touch.x, y: touch.y };
    for (const source of this.watched) {
      const before = this.previous.get(source)!;
      const now = this.sample(source);
      if (now === before) continue;
      this.previous.set(source, now);
      const kind = source.split(":")[0];
      const switchLike = kind === "button" || kind === "screen" || kind === "bumper";
      this.events.push(`${source}:${switchLike ? (now === 1 ? "pressed" : "released") : "changed"}`);
      if (switchLike) this.events.push(`${source}:changed`);
      if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    }
  }

  /** Events since the last call, one per line ("" when none). */
  takeEvents(): string {
    const out = this.events.join("\n");
    this.events.length = 0;
    return out;
  }

  // ---------- Inertial Sensor ----------

  /** `Inertial(port)`: checks the port and starts integrating the gyro. */
  registerInertial(port: number): void {
    const device = this.ports[port];
    if (device === undefined) throw new Error(`Nothing is plugged into port ${port}. Assign the Inertial Sensor to port ${port} in the Ports table.`);
    if (device.kind !== "inertial") throw new Error(`Port ${port} has a motor, not an Inertial Sensor. Check the Ports table.`);
    this.inertial ??= { gyro: { drift_rad_s: 0, randomState: this.seed }, angle_rad: 0, lastHeading_rad: this.field.robotHeading(this.robotId), rate_rad_s: 0, rotationOffset_deg: 0, headingOffset_deg: 0 };
  }

  /**
   * Integrates the noisy gyro rate (physics/sensors.ts) once per step.
   * APPROXIMATION (docs/LIMITATIONS.md "Coding"): yaw only, placeholder noise,
   * bias and drift; Description/Reason/Impact are in LIMITATIONS.
   */
  private updateInertial(): void {
    const s = this.inertial;
    if (s === null) return;
    const heading = this.field.robotHeading(this.robotId);
    const trueRate = wrapPi(heading - s.lastHeading_rad) / STEP_S;
    s.lastHeading_rad = heading;
    const reading = readGyroRate(trueRate, SENSORS.inertial, s.gyro, STEP_S);
    s.gyro = reading.nextState;
    s.rate_rad_s = reading.rate_rad_s;
    s.angle_rad += reading.rate_rad_s * STEP_S;
  }

  private inertialState(): InertialState {
    if (this.inertial === null) throw new Error("Create the Inertial Sensor first: inertial = Inertial(Ports.PORTn).");
    return this.inertial;
  }

  /** VEX rotation, degrees: turning right (clockwise seen from above) increases it. */
  rotationDeg(): number {
    this.poll();
    const s = this.inertialState();
    return -s.angle_rad * RAD + s.rotationOffset_deg;
  }

  /** VEX heading, 0 to 359.99 degrees, clockwise. */
  headingDeg(): number {
    this.poll();
    const s = this.inertialState();
    const h = (-s.angle_rad * RAD + s.headingOffset_deg) % 360;
    return h < 0 ? h + 360 : h;
  }

  setRotationDeg(value: number): void {
    const s = this.inertialState();
    s.rotationOffset_deg = value + s.angle_rad * RAD;
  }

  setHeadingDeg(value: number): void {
    const s = this.inertialState();
    s.headingOffset_deg = value + s.angle_rad * RAD;
  }

  /** Measured turn rate about the vertical axis, degrees per second, clockwise positive (like rotation). */
  gyroRateDps(): number {
    this.poll();
    return -this.inertialState().rate_rad_s * RAD;
  }

  /** Calibration time, ms (data). */
  inertialCalibrationMs(): number {
    return SENSORS.inertial.calibration_s * 1000;
  }

  // ---------- 3-wire sensors ----------

  /** `Bumper(...)`, `Sonar(...)`, `Potentiometer(...)`: checks the Ports table has that device there. */
  registerThreeWire(port: string, kind: string): void {
    const device = this.threeWire[port as ThreeWirePort];
    const label = port.toUpperCase();
    const wanted = THREE_WIRE_NAMES[kind as ThreeWireDevice["kind"]] ?? kind;
    if (device === undefined) throw new Error(`Nothing is plugged into 3-wire port ${label}. Add a ${wanted} on port ${label} in the Ports table.`);
    if (device.kind !== kind) throw new Error(`3-wire port ${label} has a ${THREE_WIRE_NAMES[device.kind]}, not a ${wanted}. Check the Ports table.`);
  }

  /** True when the robot's front face touches something (APPROXIMATION: the bumper covers the front). */
  private bumperContact(): boolean {
    // Probes at the centre and just inside both front corners.
    const half = this.field.robotHalfWidth(this.robotId) * SENSORS.bumper.cornerProbeFraction;
    const contact = SENSORS.bumper.contactDistance_m;
    return [0, half, -half].some((lateral) => this.field.distanceAhead(this.robotId, lateral) <= contact);
  }

  bumperPressing(port: string): boolean {
    this.poll();
    this.registerThreeWire(port, "bumper");
    return this.bumperContact();
  }

  /** Range Finder reading in millimetres, or undefined (Python None) when nothing is in range. */
  sonarDistanceMm(port: string): number | undefined {
    this.poll();
    this.registerThreeWire(port, "sonar");
    const reading = readDistance(this.field.distanceAhead(this.robotId), SENSORS.rangeFinder, this.sonarRandom);
    this.sonarRandom = reading.randomState;
    return reading.distance_m === null ? undefined : reading.distance_m * 1000;
  }

  private potentiometerRaw(port: ThreeWirePort): number {
    const device = this.threeWire[port];
    if (device?.kind !== "potentiometer") return 0;
    return this.field.motorReading(this.robotId, device.motor).angle_rad * RAD;
  }

  /** Potentiometer angle in degrees, clamped to its range (250° or 330° for V2). */
  potentiometerDeg(port: string, range_deg: number): number {
    this.poll();
    this.registerThreeWire(port, "potentiometer");
    return Math.max(0, Math.min(range_deg, this.potentiometerRaw(port as ThreeWirePort)));
  }

  potentiometerRanges(): { readonly v1: number; readonly v2: number } {
    return { v1: SENSORS.potentiometer.range_deg, v2: SENSORS.potentiometer.v2Range_deg };
  }

  // ---------- Brain screen touch ----------

  screenPressing(): boolean {
    this.poll();
    return this.host.touch?.().pressing === true;
  }

  /** x of the last press, 0 (left) to 479. */
  screenX(): number {
    this.poll();
    const t = this.host.touch?.();
    return Math.round(t?.pressing === true ? t.x : this.lastTouch.x);
  }

  /** y of the last press, 0 (top) to 239. */
  screenY(): number {
    this.poll();
    const t = this.host.touch?.();
    return Math.round(t?.pressing === true ? t.y : this.lastTouch.y);
  }

  // ---------- motors ----------

  private device(port: number) {
    const device = this.ports[port];
    if (device === undefined) throw new Error(`Nothing is plugged into port ${port}. Assign a motor to port ${port} in the Ports table.`);
    if (device.kind !== "motor") throw new Error(`Port ${port} has an Inertial Sensor, not a motor. Check the Ports table.`);
    return device;
  }

  /** Table reversal (wiring) combined with the program's `reverse` flag. */
  private reversed(port: number): boolean {
    const device = this.ports[port];
    return (device?.kind === "motor" && device.reversed === true) !== (this.programReversed.get(port) ?? false);
  }

  /** `Motor(port, gears, reverse)`: checks the port has a motor and records `reverse`. */
  registerMotor(port: number, reverse: boolean): void {
    this.device(port);
    this.programReversed.set(port, reverse);
  }

  /** Free speed of the simulated cartridge, rpm. */
  freeSpeedRpm(): number {
    return (FREE_SPEED() * 60) / (2 * Math.PI);
  }

  /** Motor angle in degrees, after reversal. */
  motorPositionDeg(port: number): number {
    this.poll();
    const device = this.device(port);
    return ((this.reversed(port) ? -1 : 1) * this.field.motorReading(this.robotId, device.instance).angle_rad * 180) / Math.PI;
  }

  /** Motor angle in degrees in the program's terms, without advancing time (for recording). */
  motorAngleDeg(port: number): number {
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
    this.modes.set(port, { kind: "velocity", target_rad_s: (Math.max(-100, Math.min(100, percent)) / 100) * FREE_SPEED() });
  }

  /** Start a move to an absolute angle; returns immediately. */
  spinTo(port: number, degrees: number, percent: number): void {
    this.poll();
    this.device(port);
    this.modes.set(port, { kind: "position", target_rad: (degrees * Math.PI) / 180, speed_rad_s: (Math.abs(percent) / 100) * FREE_SPEED() });
  }

  isDone(port: number): boolean {
    this.poll();
    const mode = this.modes.get(port);
    if (mode?.kind !== "position") return true;
    return Math.abs(mode.target_rad - (this.motorPositionDeg(port) * Math.PI) / 180) <= POSITION_TOLERANCE_RAD();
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

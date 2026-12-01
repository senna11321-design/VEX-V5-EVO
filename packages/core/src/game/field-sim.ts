import sim from "../../data/games/override-sim.json";
import damagePresets from "../../data/damage-presets.json";
import { assemblyMass } from "../builder/outputs.js";
import { placeAssembly, type RobotAssembly } from "../builder/assembly.js";
import { boundsOf } from "../builder/library.js";
import { assessConnectionDamage, type ConnectionDamageResult, type DamagePreset } from "../physics/damage.js";
import type { MotorModel } from "../physics/motor.js";
import { RapierPhysicsWorld, type Quaternion } from "../physics/rapier-world.js";
import { hashPoses } from "../physics/state-hash.js";
import type { Vector3 } from "../physics/types.js";
import { computeWheelContact, type WheelModel } from "../physics/wheel.js";
import { inMidfield } from "./layout.js";
import { overrideGame, type Alliance, type CupState, type FieldState, type HalfColor, type Nesting, type PinState, type QuadrantId, type ToggleSetting } from "./override.js";
import { datan, datan2, dcos, dsin } from "../physics/det-math.js";

/**
 * Playable Override field (Step 4b). Rapier simulates the floor, walls,
 * Goals, Loaders, loose Pins and Cups, and each robot's chassis; wheel
 * traction comes from the Step 1 motor and wheel models.
 *
 * APPROXIMATION (docs/LIMITATIONS.md "Playable field"):
 * - Description: a robot is one rigid box (its assembly bounds) sliding
 *   without friction; each wheel adds motor-driven traction and sideways grip
 *   at its contact point. Pins and Cups that sit together move as one "unit".
 *   A robot holds one unit at a hold point in front of it; releasing it over a
 *   Goal adds it to that Goal's stack and records the nesting for scoring.
 *   Toggles flip to an Alliance when its robot runs its mechanism next to them.
 * - Reason: no measured intake geometry, hollow Goal/Cup colliders, or Toggle
 *   hinge data yet; this keeps the game playable and scoring exact.
 * - Impact: pushing, tipping and intake behaviour are simplified; scores use
 *   the full SC2–SC8 rules on the recorded nestings.
 */

export interface DriveWheel {
  readonly id: string;
  /** Contact point in the robot frame (origin under the chassis centre, +x forward, +y left). */
  readonly contact_m: Vector3;
  readonly radius_m: number;
  readonly side: "left" | "right";
  readonly powered: boolean;
  readonly omni: boolean;
  /** Instance id of the motor turning this wheel, if any. */
  readonly motor?: string;
  /**
   * +1 if spinning the motor FORWARD (counter-clockwise seen from its output
   * face) drives the robot forward, −1 if the motor is mounted mirrored.
   * Positive spin is a rotation vector along the output axis a; the wheel
   * pushes the robot along a × z, so the sign is that of a·ŷ (robot +x forward).
   */
  readonly forwardSign?: 1 | -1;
}

export interface RobotDriveSpec {
  /** Every motor instance; `drive` motors turn wheels, the rest run free (mechanisms). */
  readonly motors?: readonly { readonly id: string; readonly drive: boolean }[];
  readonly mass_kg: number;
  readonly halfExtents_m: Vector3;
  readonly wheels: readonly DriveWheel[];
  /** Where the assembly's own origin sits in the robot frame (for drawing). */
  readonly assemblyOffset_m: Vector3;
  /** Driven joints (arms, lifts, flippers, pneumatic arms) and what moves them. */
  readonly joints?: readonly FieldJoint[];
}

/** A driven mechanism joint on the field: a motor turns it (× ratio), or a cylinder slides it. */
export interface FieldJoint {
  readonly id: string;
  readonly kind: "revolute" | "linear";
  readonly limits: readonly [number, number];
  readonly motor?: string;
  readonly ratio?: number;
  readonly cylinder?: string;
}

/** Drive model from a builder assembly: chassis box, wheels, and which wheels a motor turns. */
export function driveSpecFromAssembly(assembly: RobotAssembly): RobotDriveSpec {
  const placed = placeAssembly(assembly);
  const bounds = boundsOf(placed.flatMap((item) => item.worldBoxes));
  const centre = { x: (bounds.min.x + bounds.max.x) / 2, y: (bounds.min.y + bounds.max.y) / 2 };
  const motorOutputs = new Set(placed.filter((item) => item.definition?.family === "motor").map((item) => `${item.instance.id}:out`));
  const wheels: DriveWheel[] = [];
  for (const item of placed) {
    if (item.definition?.family !== "wheel") continue;
    const box = boundsOf(item.worldBoxes);
    const link = assembly.shafts.find((shaft) => shaft.holes.some((ref) => ref.instance === item.instance.id));
    const motorRef = link?.holes.find((ref) => motorOutputs.has(`${ref.instance}:${ref.hole}`));
    const powered = motorRef !== undefined;
    const cy = (box.min.y + box.max.y) / 2;
    wheels.push({
      id: item.instance.id,
      contact_m: { x: (box.min.x + box.max.x) / 2 - centre.x, y: cy - centre.y, z: 0 },
      radius_m: item.definition.diameter_m!.value / 2,
      side: cy >= centre.y ? "left" : "right",
      powered,
      omni: item.definition.id.includes("omni"),
      ...(motorRef === undefined ? {} : { motor: motorRef.instance, forwardSign: (placed.find((p) => p.instance.id === motorRef.instance)?.worldHoles.get(motorRef.hole)?.axis.y ?? 1) >= 0 ? 1 : -1 }),
    });
  }
  const driveMotors = new Set(wheels.map((w) => w.motor).filter((m): m is string => m !== undefined));
  const motors = placed.filter((item) => item.definition?.family === "motor").map((item) => ({ id: item.instance.id, drive: driveMotors.has(item.instance.id) }));
  const joints: FieldJoint[] = assembly.joints.flatMap((joint) => joint.drive === undefined ? [] : [{
    id: joint.id,
    kind: joint.kind,
    limits: joint.limits,
    ...("motor" in joint.drive ? { motor: joint.drive.motor, ratio: joint.drive.ratio } : { cylinder: joint.drive.cylinder }),
  }]);
  return {
    motors,
    joints,
    mass_kg: assemblyMass(assembly).mass_kg,
    halfExtents_m: { x: (bounds.max.x - bounds.min.x) / 2, y: (bounds.max.y - bounds.min.y) / 2, z: (bounds.max.z - bounds.min.z) / 2 },
    wheels,
    assemblyOffset_m: { x: -centre.x, y: -centre.y, z: -bounds.min.z },
  };
}

export interface RobotInput {
  /** Left and right drive commands, −1…1 (tank drive). */
  readonly left: number;
  readonly right: number;
  /** Mechanism button: grab the nearest Pin/Cup in reach, or set a Toggle. */
  readonly grab: boolean;
  /** Release whatever the robot holds. */
  readonly release: boolean;
  /**
   * Per-motor commands, −1…1, by motor instance id. A drive motor listed here
   * overrides `left`/`right` for its wheels (used by programs).
   */
  readonly motors?: Readonly<Record<string, number>>;
  /** Pneumatic cylinders to extend (true) or retract (false), by cylinder instance id. Unlisted cylinders keep their state. */
  readonly pneumatics?: Readonly<Record<string, boolean>>;
}

/** A motor's shaft state as its encoder reports it. */
export interface MotorReading {
  readonly angle_rad: number;
  readonly speed_rad_s: number;
  readonly command: number;
}

export interface FieldRobot {
  readonly id: string;
  readonly alliance: Alliance;
  readonly spec: RobotDriveSpec;
  readonly start?: { readonly x_m: number; readonly y_m: number; readonly heading_rad: number };
}

type ObjectKind = "pin" | "cup";

interface FieldObject {
  readonly id: string;
  readonly kind: ObjectKind;
  readonly halves?: readonly [HalfColor, HalfColor];
  readonly opaqueHalf?: 0 | 1;
}

/** A Pin/Cup group that moves together, bottom first. */
interface Unit {
  readonly id: string;
  members: string[];
  internal: Nesting[];
  lying: "north" | "east" | "south" | "west" | null;
  heldBy: string | null;
  goal: string | null;
}

export interface ObjectPose {
  readonly id: string;
  readonly kind: ObjectKind;
  readonly halves?: readonly [HalfColor, HalfColor];
  readonly opaqueHalf?: 0 | 1;
  readonly position_m: Vector3;
  readonly rotation: Quaternion;
  readonly held: boolean;
  readonly goal: string | null;
}

export interface RobotPose {
  readonly id: string;
  readonly alliance: Alliance;
  readonly position_m: Vector3;
  readonly rotation: Quaternion;
  readonly heading_rad: number;
  readonly speed_m_s: number;
  readonly holding: string | null;
  /** Mechanism joint positions (rad or m from the stored pose), by joint id. */
  readonly joints: Readonly<Record<string, number>>;
}

/**
 * One mechanism action, logged by the field for run capture (Delta System).
 * `t_s` is the simulated time at the end of the step it happened in.
 * Targets: grab/release → the bottom object of the unit; stack → the Goal id;
 * toggle → the quadrant id.
 */
export interface FieldActionEvent {
  readonly tick: number;
  readonly t_s: number;
  readonly robotId: string;
  readonly action: "grab" | "release" | "stack" | "toggle";
  readonly target: string;
}

export interface FieldSnapshot {
  readonly objects: readonly ObjectPose[];
  readonly robots: readonly RobotPose[];
  readonly toggles: Readonly<Record<QuadrantId, ToggleSetting>>;
}

const game = overrideGame;
const el = game.elements;
const PIN_LENGTH = el.pin.length_m;
const PIN_RADIUS = el.pin.flangeDiameter_m / 2;
const CUP_HEIGHT = el.cup.height_m;
const CUP_RADIUS = el.cup.endDiameter_m / 2;
const UPRIGHT: Quaternion = { x: 0, y: 0, z: 0, w: 1 };
const FIELD = game.field.insideSize_m;
const WALL_T = 0.05;
/** Half-size of a Loader's collision box (as built in `build`). */
const LOADER_HALF = 0.05;
const LOADER_HALF_HEIGHT = 0.15;
const PIN_END_RADIUS = el.pin.endDiameter_m / 2;
/**
 * A Pin is two cones joined at the centre flange (Appendix A), so lying on the tiles it rests on the flange
 * and one end, tilted by this angle; that tilt is why a rolled Pin runs in a circle round its end.
 */
const PIN_REST_TILT = datan((PIN_RADIUS - PIN_END_RADIUS) / (PIN_LENGTH / 2));
/** Pin collision shape: the hull of the flange circle and the two end circles (axis +Z). */
const PIN_HULL: readonly Vector3[] = (() => {
  const points: Vector3[] = [];
  const segments = 16;
  for (let i = 0; i < segments; i++) {
    const a = (2 * Math.PI * i) / segments;
    const [c, s] = [dcos(a), dsin(a)];
    points.push({ x: PIN_RADIUS * c, y: PIN_RADIUS * s, z: 0 }, { x: PIN_END_RADIUS * c, y: PIN_END_RADIUS * s, z: PIN_LENGTH / 2 }, { x: PIN_END_RADIUS * c, y: PIN_END_RADIUS * s, z: -PIN_LENGTH / 2 });
  }
  return points;
})();

/** Distance along a unit ray (dx, dy) from (ox, oy) to an axis-aligned square; 0 inside it, Infinity on a miss. */
function rayBox(ox: number, oy: number, dx: number, dy: number, cx: number, cy: number, half: number): number {
  let near = -Infinity;
  let far = Infinity;
  for (const [o, d, c] of [[ox, dx, cx], [oy, dy, cy]] as const) {
    if (Math.abs(d) < 1e-12) {
      if (Math.abs(o - c) > half) return Infinity;
      continue;
    }
    const t1 = (c - half - o) / d;
    const t2 = (c + half - o) / d;
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
  }
  if (far < 0 || near > far) return Infinity;
  return Math.max(0, near);
}

/** Distance along a unit ray from (ox, oy) to a circle; 0 inside it, Infinity on a miss. */
function rayCircle(ox: number, oy: number, dx: number, dy: number, cx: number, cy: number, r: number): number {
  const fx = ox - cx;
  const fy = oy - cy;
  const b = fx * dx + fy * dy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0;
  const disc = b * b - c;
  if (disc < 0 || b > 0) return Infinity;
  return -b - Math.sqrt(disc);
}

// Getters read the data at use time, so expert-mode overrides (code/sim-params.ts) take effect.
const motor: MotorModel = {
  id: "sim.v5-11w-18to1",
  nominalVoltage_V: 12.8,
  get stallTorque_Nm() { return sim.motor.stallTorque_Nm; },
  stallCurrent_A: 2.5,
  get freeSpeed_rad_s() { return sim.motor.freeSpeed_rad_s; },
  currentLimit_A: 2.5,
  windingResistance_ohm: 5.12,
  get torqueSpeedCurve() { return [{ speed_rad_s: 0, torque_Nm: sim.motor.stallTorque_Nm }, { speed_rad_s: sim.motor.freeSpeed_rad_s, torque_Nm: 0 }]; },
  thermalParameters: { capacity_J_per_K: 12, resistance_K_per_W: 0.8 },
};

const yawQuaternion = (heading: number): Quaternion => ({ x: 0, y: 0, z: dsin(heading / 2), w: dcos(heading / 2) });
const headingOf = (q: Quaternion) => datan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
const lyingRotation: Record<NonNullable<Unit["lying"]>, Quaternion> = {
  // A Pin lying with its upper half (half 1) pointing that way: rotate +Z onto the direction.
  north: { x: -Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 },
  south: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 },
  east: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
  west: { x: 0, y: -Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
};
const lyingOffset: Record<NonNullable<Unit["lying"]>, [number, number]> = { north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0] };

const multiply = (a: Quaternion, b: Quaternion): Quaternion => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});

/** Forces one wheel put on the chassis in the last step (robot frame), N. */
export interface WheelForce {
  readonly wheelId: string;
  readonly side: "left" | "right";
  readonly powered: boolean;
  /** Along the robot's forward axis. */
  readonly traction_N: number;
  /** Across the robot (positive to its left). */
  readonly lateral_N: number;
  /** Motor torque at the wheel, N m (0 for an unpowered wheel). */
  readonly torque_Nm: number;
}

/** A wheel mount's load compared with its strength (`assessConnectionDamage`). */
export interface MountDamage {
  readonly connectionId: string;
  readonly damage: ConnectionDamageResult;
  /** Largest of the tension, shear and torque ratios (1 = breaks). */
  readonly worstRatio: number;
}

/** Debug overlay data for one robot after the last step. */
export interface RobotDebugInfo {
  readonly robotId: string;
  readonly speed_m_s: number;
  readonly wheels: readonly WheelForce[];
  /** Every wheel mount, most loaded first. */
  readonly mounts: readonly MountDamage[];
}

const wheelMountPreset = damagePresets.presets.find((p) => p.id === sim.wheelMount.damagePreset) as DamagePreset | undefined;

export class OverrideFieldSim {
  private readonly objects = new Map<string, FieldObject>();
  private readonly units = new Map<string, Unit>();
  private readonly goalStacks = new Map<string, string[]>();
  private readonly toggles: Record<QuadrantId, ToggleSetting> = { red1: "neutral", red2: "neutral", blue1: "neutral", blue2: "neutral" };
  private readonly holding = new Map<string, string>();
  private readonly prevGrab = new Map<string, boolean>();
  private tick = 0;
  private readonly actionLog: FieldActionEvent[] = [];
  /** Nestings recorded when objects join Goal stacks (including the starting Goal Pins). */
  private readonly stackNestings: Nesting[] = [];

  private constructor(private readonly world: RapierPhysicsWorld, private readonly robots: readonly FieldRobot[]) {}

  /**
   * `layout` "headToHead" places the starting objects (Appendix A); "empty"
   * starts with only Goal-free floor, for practice and tests.
   */
  static async create(robots: readonly FieldRobot[], options: { readonly layout?: "headToHead" | "skills" | "empty" } = {}): Promise<OverrideFieldSim> {
    const world = await RapierPhysicsWorld.create({ schemaVersion: 1, fixedTimestep_s: sim.simulation.fixedTimestep_s, gravity_m_s2: sim.simulation.gravity_m_s2, solverIterations: sim.simulation.solverIterations, maxCcdSubsteps: sim.simulation.maxCcdSubsteps });
    const field = new OverrideFieldSim(world, robots);
    field.build(options.layout ?? "headToHead");
    return field;
  }

  private build(layout: "headToHead" | "skills" | "empty"): void {
    const w = this.world;
    const fixed = (id: string, position_m: Vector3, halfExtents_m: Vector3) => w.createBody({ id, motion: "fixed", position_m, mass_kg: 0, shape: { type: "box", halfExtents_m }, frictionCoefficient: sim.friction.objectOnTile, restitutionCoefficient: 0 });
    // The floor is a flat surface at z = 0 (a heightfield). A thin, wide floor box (7 m × 7 m × 0.1 m) gave one
    // starting Cup a bogus 3.4 m-deep cylinder–box contact that launched it into its Pins.
    w.createBody({ id: "field.floor", motion: "fixed", position_m: { x: FIELD / 2, y: FIELD / 2, z: 0 }, mass_kg: 0, shape: { type: "ground", size_m: 2 * FIELD }, frictionCoefficient: sim.friction.objectOnTile, restitutionCoefficient: 0 });
    const h = game.field.wallHeight_m / 2;
    fixed("field.wall.left", { x: -WALL_T / 2, y: FIELD / 2, z: h }, { x: WALL_T / 2, y: FIELD / 2 + WALL_T, z: h });
    fixed("field.wall.right", { x: FIELD + WALL_T / 2, y: FIELD / 2, z: h }, { x: WALL_T / 2, y: FIELD / 2 + WALL_T, z: h });
    fixed("field.wall.bottom", { x: FIELD / 2, y: -WALL_T / 2, z: h }, { x: FIELD / 2, y: WALL_T / 2, z: h });
    fixed("field.wall.top", { x: FIELD / 2, y: FIELD + WALL_T / 2, z: h }, { x: FIELD / 2, y: WALL_T / 2, z: h });
    for (const goal of game.field.goals) {
      const height = el.goal.heights_m[goal.kind as keyof typeof el.goal.heights_m];
      fixed(goal.id, { x: goal.x_m, y: goal.y_m, z: height / 2 }, { x: el.goal.halfWidth_m, y: el.goal.halfWidth_m, z: height / 2 });
      this.goalStacks.set(goal.id, []);
    }
    for (const loader of game.field.loaders) fixed(loader.id, { x: loader.x_m, y: loader.y_m, z: LOADER_HALF_HEIGHT }, { x: LOADER_HALF, y: LOADER_HALF, z: LOADER_HALF_HEIGHT });

    // Objects and units from the starting layout.
    // RSC4: Skills Goals start empty (no Goal Pins); the floor objects are approximated by the Head-to-Head layout.
    const objects = layout === "empty" ? [] : game.startingLayout.objects.filter((o) => layout !== "skills" || !(o as { in?: string }).in?.startsWith("goal."));
    const pending = new Map<string, Unit>();
    for (const o of objects) {
      if (o.type === "cup") this.objects.set(o.id, { id: o.id, kind: "cup", opaqueHalf: o.up === "opaque" ? 1 : 0 });
      else {
        const pin = o as typeof o & { halves: string; orientation: string; in?: string };
        let halves = pin.halves.split("/") as [HalfColor, HalfColor];
        const up = /^upright-(red|blue)-up$/.exec(pin.orientation)?.[1];
        if (up !== undefined && halves[1] !== up) halves = [halves[1], halves[0]];
        // Lying cross Pins: the yellow half points at the Cup, so the alliance half (index 0 in "red/yellow") points out.
        const lying = /^lying-(north|east|south|west)$/.exec(pin.orientation)?.[1] as Unit["lying"] | undefined;
        if (lying !== undefined) halves = [halves[1], halves[0]];
        this.objects.set(o.id, { id: o.id, kind: "pin", halves });
        if (pin.in?.startsWith("goal.")) {
          this.goalStacks.get(pin.in)!.push(o.id);
          this.stackNestings.push({ pin: o.id, half: 0, container: { goal: pin.in } });
          continue;
        }
        if (pin.in !== undefined) {
          const unit = pending.get(pin.in) ?? { id: `unit.${pin.in}`, members: [pin.in], internal: [], lying: null, heldBy: null, goal: null };
          unit.members.push(o.id);
          unit.internal.push({ pin: o.id, half: 0, container: { cup: pin.in, half: 1 } });
          pending.set(pin.in, unit);
          continue;
        }
        this.addUnit({ id: `unit.${o.id}`, members: [o.id], internal: [], lying: lying ?? null, heldBy: null, goal: null }, o.x_m, o.y_m);
        continue;
      }
    }
    for (const o of objects) {
      if (o.type !== "cup") continue;
      this.addUnit(pending.get(o.id) ?? { id: `unit.${o.id}`, members: [o.id], internal: [], lying: null, heldBy: null, goal: null }, o.x_m, o.y_m);
    }

    for (const robot of this.robots) {
      const start = robot.start ?? sim.startPoses[robot.alliance];
      w.createBody({
        id: `robot.${robot.id}`,
        motion: "dynamic",
        position_m: { x: start.x_m, y: start.y_m, z: robot.spec.halfExtents_m.z + 0.002 },
        rotation: yawQuaternion(start.heading_rad),
        mass_kg: robot.spec.mass_kg,
        shape: { type: "box", halfExtents_m: robot.spec.halfExtents_m },
        // The wheels supply all grip; the chassis box itself slides freely.
        frictionCoefficient: 0,
        frictionCombine: "min",
        restitutionCoefficient: 0,
        // APPROXIMATION: damping stands in for rolling resistance and tile compliance (override-sim.json "damping").
        linearDamping_per_s: sim.damping.robot.linear_per_s,
        angularDamping_per_s: sim.damping.robot.angular_per_s,
        ccd: sim.damping.ccd.robots,
      });
    }
  }

  private unitHeight(unit: Unit): number {
    if (unit.lying !== null) return 2 * PIN_RADIUS;
    // A Pin in a Cup sits half inside it (SC2 caution: half breaks the opening plane).
    let top = 0;
    unit.members.forEach((id, i) => {
      const len = this.objects.get(id)!.kind === "pin" ? PIN_LENGTH : CUP_HEIGHT;
      top = i === 0 ? len : top - len / 2 + len;
    });
    return top;
  }

  private addUnit(unit: Unit, x: number, y: number): void {
    this.units.set(unit.id, unit);
    const height = this.unitHeight(unit);
    const lying = unit.lying;
    const mass = unit.members.reduce((sum, id) => sum + (this.objects.get(id)!.kind === "pin" ? sim.objects.pin.mass_kg : sim.objects.cup.mass_kg), 0);
    const loosePin = unit.members.length === 1 && this.objects.get(unit.members[0]!)!.kind === "pin";
    let position: Vector3;
    let rotation: Quaternion;
    if (lying !== null) {
      // Resting tilted on its flange and its outer end (the end the half-1 axis points to), so it starts
      // at rest instead of tipping over; it reaches toward the Cup with the raised inner end.
      const [dx, dy] = lyingOffset[lying];
      const reach = (PIN_LENGTH / 2) * dcos(PIN_REST_TILT) + PIN_END_RADIUS * dsin(PIN_REST_TILT);
      const offset = CUP_RADIUS + reach + sim.objects.startClearance_m;
      // Tilt the lying axis down about the horizontal axis z × d.
      const half = PIN_REST_TILT / 2;
      const tilt: Quaternion = { x: -dy * dsin(half), y: dx * dsin(half), z: 0, w: dcos(half) };
      position = { x: x + dx * offset, y: y + dy * offset, z: PIN_RADIUS * dcos(PIN_REST_TILT) };
      rotation = multiply(tilt, lyingRotation[lying]);
    } else {
      position = { x, y, z: height / 2 };
      rotation = UPRIGHT;
    }
    const radius = Math.max(...unit.members.map((id) => (this.objects.get(id)!.kind === "pin" ? PIN_RADIUS : CUP_RADIUS)));
    this.world.createBody({
      id: unit.id,
      motion: "dynamic",
      position_m: position,
      rotation,
      mass_kg: mass,
      // A loose Pin has its real double-cone shape; Cups and stacked units stay cylinders (a lying Cup is
      // symmetric about its waist, so it rolls straight like a cylinder).
      shape: loosePin ? { type: "convexHull", points_m: PIN_HULL } : { type: "cylinder", radius_m: radius, halfHeight_m: height / 2 },
      frictionCoefficient: sim.friction.objectOnTile,
      restitutionCoefficient: sim.objects.restitution,
      // APPROXIMATION: damping stands in for rolling resistance, tile compliance and air drag (override-sim.json "damping").
      linearDamping_per_s: sim.damping.object.linear_per_s,
      angularDamping_per_s: sim.damping.object.angular_per_s,
      ccd: sim.damping.ccd.objects,
    });
  }

  /**
   * Adds a Match Load or practice object standing upright at (x, y). A Pin's
   * `halves` lists its lower then upper colour.
   */
  addObject(id: string, kind: ObjectKind, x_m: number, y_m: number, options: { readonly halves?: readonly [HalfColor, HalfColor]; readonly opaqueHalf?: 0 | 1 } = {}): void {
    if (this.objects.has(id)) throw new Error(`object id already exists: ${id}`);
    this.objects.set(id, kind === "pin" ? { id, kind, halves: options.halves ?? ["yellow", "yellow"] } : { id, kind, opaqueHalf: options.opaqueHalf ?? 1 });
    this.addUnit({ id: `unit.${id}`, members: [id], internal: [], lying: null, heldBy: null, goal: null }, x_m, y_m);
  }

  /** The point in front of a robot where it holds a Pin or Cup (and grabs from). */
  holdPointOf(robotId: string): Vector3 {
    const robot = this.robots.find((r) => r.id === robotId);
    if (robot === undefined) throw new Error(`unknown robot: ${robotId}`);
    const state = this.world.bodyState(`robot.${robotId}`);
    return this.holdPoint(robot, state.position_m, headingOf(state.rotationQuaternion));
  }

  /** Advances one fixed step (1/240 s). */
  step(inputs: Readonly<Record<string, RobotInput>>): void {
    const dt = sim.simulation.fixedTimestep_s;
    const g = -sim.simulation.gravity_m_s2.z;
    for (const robot of this.robots) {
      const input = inputs[robot.id] ?? { left: 0, right: 0, grab: false, release: false };
      const bodyId = `robot.${robot.id}`;
      const state = this.world.bodyState(bodyId);
      const heading = headingOf(state.rotationQuaternion);
      const fwd = { x: dcos(heading), y: dsin(heading) };
      const left = { x: -fwd.y, y: fwd.x };
      const omega = state.angularVelocity_rad_s.z;
      const normal = (robot.spec.mass_kg * g) / Math.max(1, robot.spec.wheels.length);
      const shareMass = robot.spec.mass_kg / Math.max(1, robot.spec.wheels.length);
      const wheelForces: WheelForce[] = [];
      for (const wheel of robot.spec.wheels) {
        const rx = wheel.contact_m.x * fwd.x + wheel.contact_m.y * left.x;
        const ry = wheel.contact_m.x * fwd.y + wheel.contact_m.y * left.y;
        // Velocity of the contact point: v + ω × r.
        const vx = state.linearVelocity_m_s.x - omega * ry;
        const vy = state.linearVelocity_m_s.y + omega * rx;
        const vLong = vx * fwd.x + vy * fwd.y;
        const vLat = vx * left.x + vy * left.y;
        const point = { x: state.position_m.x + rx, y: state.position_m.y + ry, z: state.position_m.z };
        let traction = 0;
        let wheelTorque = 0;
        // Surface speed the wheel's tread would have with no load: command × free speed for a powered wheel,
        // the ground speed for a free-rolling one. Used for the slip direction once the tyre slides.
        let treadSpeed = vLong;
        if (wheel.powered) {
          // Program motor commands are in motor terms (mounting decides robot direction); tank input is robot-forward.
          const own = wheel.motor === undefined ? undefined : input.motors?.[wheel.motor];
          const sign = wheel.forwardSign ?? 1;
          const command = Math.max(-1, Math.min(1, own === undefined ? (wheel.side === "left" ? input.left : input.right) : own * sign));
          if (wheel.motor !== undefined) this.driveWheelSpeeds.set(`${robot.id}:${wheel.motor}`, (sign * vLong) / wheel.radius_m);
          // APPROXIMATION: the wheel rolls without slip for the motor-speed estimate. Linear DC motor:
          // τ = τ_stall × (command − ω/ω_free), so a command c settles at c × free speed unloaded
          // (the command acts like a voltage fraction).
          const omegaWheel = vLong / wheel.radius_m;
          const torque = motor.stallTorque_Nm * (command - omegaWheel / motor.freeSpeed_rad_s);
          wheelTorque = torque;
          const model: WheelModel = { id: wheel.id, type: wheel.omni ? "omni" : "standard", radius_m: wheel.radius_m, tractionDirection: { x: 1, y: 0, z: 0 }, lateralFrictionScale: 1 };
          traction = computeWheelContact(model, { wheelAngularSpeed_rad_s: omegaWheel, groundSpeedAlongTraction_m_s: vLong, normalLoad_N: normal, requestedTraction_N: torque / wheel.radius_m, friction: sim.friction.wheelOnTile }).traction_N;
          treadSpeed = command * motor.freeSpeed_rad_s * wheel.radius_m;
        }
        // Unpowered wheels roll freely (no traction force).
        // Sideways grip: stop the contact's sideways slip within one step, within the friction limit.
        const limit = sim.friction.wheelOnTile.kineticCoefficient * normal;
        let lateral = (-shareMass * vLat) / dt;
        if (wheel.omni) {
          // Omni rollers turn to let the wheel move sideways, so sideways resistance is a separate small drag,
          // not a share of the tyre's grip (APPROXIMATION: a fixed fraction of the friction limit).
          const rollerLimit = limit * sim.friction.omniLateralScale;
          lateral = Math.max(-rollerLimit, Math.min(rollerLimit, lateral));
        } else {
          // A solid tyre has one friction budget (friction circle): drive and sideways grip share μ·N. Past it
          // the tyre slides, and kinetic friction points against the contact's slip (tread speed minus ground
          // speed along the wheel, ground speed across it). This is what lets a skid-steer robot on traction
          // wheels turn in place: the spinning tyres scrub sideways instead of locking the chassis.
          const usage = Math.hypot(traction, lateral) / limit;
          if (usage > 1) {
            const slipLong = treadSpeed - vLong;
            const slip = Math.hypot(slipLong, vLat);
            if (slip > 1e-6) {
              traction = Math.sign(slipLong) * Math.min(Math.abs(traction), (limit * Math.abs(slipLong)) / slip);
              lateral = (-limit * vLat) / slip;
            } else {
              traction /= usage;
              lateral /= usage;
            }
          }
        }
        this.world.applyBodyForceAtPoint(bodyId, { x: fwd.x * traction + left.x * lateral, y: fwd.y * traction + left.y * lateral, z: 0 }, point);
        wheelForces.push({ wheelId: wheel.id, side: wheel.side, powered: wheel.powered, traction_N: traction, lateral_N: lateral, torque_Nm: wheelTorque });
      }
      this.wheelForces.set(robot.id, wheelForces);
      this.updateMotors(robot, input, dt);
      this.manipulate(robot, input, state.position_m, heading);
    }
    this.world.step();
    this.tick += 1;
  }

  private logAction(robotId: string, action: FieldActionEvent["action"], target: string): void {
    this.actionLog.push({ tick: this.tick, t_s: (this.tick + 1) * sim.simulation.fixedTimestep_s, robotId, action, target });
  }

  /** Every mechanism action so far, in order (grab, release, stack, toggle). */
  get actions(): readonly FieldActionEvent[] {
    return this.actionLog;
  }

  private readonly wheelForces = new Map<string, readonly WheelForce[]>();

  /**
   * Debug overlay data: each wheel's force on the chassis in the last step,
   * the robot's ground speed, and each wheel mount's load against its
   * strength from `assessConnectionDamage`.
   *
   * APPROXIMATION (docs/LIMITATIONS.md "Playable field"):
   * - Description: the robot is one rigid box, so it has no real fastener joints. Each wheel's mount is treated as
   *   one connection whose shear load is that wheel's contact force and whose torque load is its motor torque;
   *   wall and object impacts on the chassis are not included. The strength is a synthetic placeholder
   *   (override-sim.json "wheelMount").
   * - Reason: Rapier's JS API gives no joint reaction forces, and the field robot is not built from jointed parts.
   * - Impact: the overlay shows how hard each wheel is working relative to a placeholder limit; it does not
   *   predict real fastener failure, and nothing breaks on the field.
   */
  debugInfo(robotId: string): RobotDebugInfo {
    const robot = this.robots.find((r) => r.id === robotId);
    if (robot === undefined) throw new Error(`unknown robot: ${robotId}`);
    if (wheelMountPreset === undefined) throw new Error(`unknown damage preset: ${sim.wheelMount.damagePreset}`);
    const state = this.world.bodyState(`robot.${robotId}`);
    const wheels = this.wheelForces.get(robotId) ?? [];
    const mounts = wheels
      .map((wheel) => {
        const damage = assessConnectionDamage(sim.wheelMount.strength, { shear_N: Math.hypot(wheel.traction_N, wheel.lateral_N), torque_Nm: Math.abs(wheel.torque_Nm) }, sim.simulation.fixedTimestep_s, wheelMountPreset);
        return { connectionId: `${robotId}.${wheel.wheelId}.mount`, damage, worstRatio: Math.max(damage.tensionRatio, damage.shearRatio, damage.torqueRatio) };
      })
      .sort((a, b) => b.worstRatio - a.worstRatio);
    return { robotId, speed_m_s: Math.hypot(state.linearVelocity_m_s.x, state.linearVelocity_m_s.y), wheels, mounts };
  }

  /**
   * Hash of every robot's and every Pin and Cup's pose, quantised (see
   * `hashPoses`). Two runs from the same start with the same inputs must give
   * the same hash on every OS (the cross-OS determinism check).
   */
  stateHash(): string {
    const snapshot = this.snapshot();
    return hashPoses([...snapshot.robots.map((r) => ({ id: `robot.${r.id}`, position_m: r.position_m, rotation: r.rotation })), ...snapshot.objects]);
  }

  private readonly driveWheelSpeeds = new Map<string, number>();
  private readonly motorReadings = new Map<string, { angle_rad: number; speed_rad_s: number; command: number }>();
  private readonly jointPositions = new Map<string, Record<string, number>>();
  private readonly cylinderExtended = new Map<string, boolean>();

  /**
   * Encoders: a drive motor turns with its wheel (rolling without slip);
   * a mechanism motor with no simulated load approaches command × free speed
   * with a first-order lag.
   */
  private updateMotors(robot: FieldRobot, input: RobotInput, dt: number): void {
    for (const motorInfo of robot.spec.motors ?? []) {
      const key = `${robot.id}:${motorInfo.id}`;
      const reading = this.motorReadings.get(key) ?? { angle_rad: 0, speed_rad_s: 0, command: 0 };
      const command = Math.max(-1, Math.min(1, input.motors?.[motorInfo.id] ?? 0));
      if (motorInfo.drive) {
        reading.speed_rad_s = this.driveWheelSpeeds.get(key) ?? 0;
      } else {
        // APPROXIMATION: unloaded mechanism motor; time constant from data (no arm inertia simulated yet).
        const target = command * motor.freeSpeed_rad_s;
        reading.speed_rad_s += (target - reading.speed_rad_s) * Math.min(1, dt / sim.motor.unloadedTimeConstant_s);
      }
      reading.command = motorInfo.drive ? (input.motors?.[motorInfo.id] ?? reading.command) : command;
      reading.angle_rad += reading.speed_rad_s * dt;
      this.motorReadings.set(key, reading);
    }
    this.updateJoints(robot, input, dt);
  }

  /**
   * Mechanism joints follow their drive: a motor-driven joint turns at ratio × motor speed and stops hard at its
   * limits (the motor stops with it); a cylinder slides its joint to the end of its stroke at constant speed.
   * APPROXIMATION: arms have no load or inertia, and moving parts do not collide with field objects yet.
   */
  private updateJoints(robot: FieldRobot, input: RobotInput, dt: number): void {
    const joints = robot.spec.joints ?? [];
    if (joints.length === 0) return;
    const positions = this.jointPositions.get(robot.id) ?? {};
    for (const joint of joints) {
      const [lower, upper] = joint.limits;
      let q = positions[joint.id] ?? 0;
      if (joint.motor !== undefined) {
        const reading = this.motorReadings.get(`${robot.id}:${joint.motor}`);
        if (reading === undefined) continue;
        const ratio = joint.ratio ?? 1;
        const next = q + ratio * reading.speed_rad_s * dt;
        q = Math.max(lower, Math.min(upper, next));
        if (q !== next) {
          // Hard stop: the motor cannot turn further, and its encoder matches the joint.
          reading.angle_rad -= (next - q) / ratio;
          reading.speed_rad_s = 0;
        }
      } else if (joint.cylinder !== undefined) {
        const key = `${robot.id}:${joint.cylinder}`;
        const wanted = input.pneumatics?.[joint.cylinder];
        if (wanted !== undefined) this.cylinderExtended.set(key, wanted);
        const target = this.cylinderExtended.get(key) ?? false ? upper : lower;
        const step = ((upper - lower) / sim.pneumatics.extendTime_s) * dt;
        q = target > q ? Math.min(target, q + step) : Math.max(target, q - step);
      }
      positions[joint.id] = q;
    }
    this.jointPositions.set(robot.id, positions);
  }

  /** Object ids a robot is holding (the members of its held unit), for possession checks (SG6). */
  heldObjects(robotId: string): readonly string[] {
    const held = this.holding.get(robotId);
    return held === undefined ? [] : [...(this.units.get(held)?.members ?? [])];
  }

  /** Mechanism joint positions for a robot (rad or m from the stored pose). */
  jointState(robotId: string): Readonly<Record<string, number>> {
    return { ...(this.jointPositions.get(robotId) ?? {}) };
  }

  /** Encoder reading for a motor instance (radians of the motor output shaft). */
  motorReading(robotId: string, motorId: string): MotorReading {
    const reading = this.motorReadings.get(`${robotId}:${motorId}`);
    return reading === undefined ? { angle_rad: 0, speed_rad_s: 0, command: 0 } : { ...reading };
  }

  /** Resets a motor's encoder angle (Motor.set_position). */
  setMotorAngle(robotId: string, motorId: string, angle_rad: number): void {
    const key = `${robotId}:${motorId}`;
    const reading = this.motorReadings.get(key) ?? { angle_rad: 0, speed_rad_s: 0, command: 0 };
    reading.angle_rad = angle_rad;
    this.motorReadings.set(key, reading);
  }

  /** Robot heading in radians, counter-clockwise from +x (for the Inertial sensor). */
  robotHeading(robotId: string): number {
    return headingOf(this.world.bodyState(`robot.${robotId}`).rotationQuaternion);
  }

  /** Half the robot's width (its chassis box), metres. */
  robotHalfWidth(robotId: string): number {
    const robot = this.robots.find((r) => r.id === robotId);
    if (robot === undefined) throw new Error(`unknown robot: ${robotId}`);
    return robot.spec.halfExtents_m.y;
  }

  /**
   * Distance in metres from a point on the robot's front face, straight
   * ahead, to the nearest wall, Goal, Loader or loose Pin/Cup (Sonar and
   * Bumper). `lateral_m` shifts the start point to the robot's left (+) or
   * right (−). Returns Infinity when nothing is hit.
   *
   * APPROXIMATION (docs/LIMITATIONS.md "Coding"): a flat 2D ray; every field
   * element counts as tall enough to be seen, Goals and Loaders are their
   * square collision boxes, and other robots are not seen.
   */
  distanceAhead(robotId: string, lateral_m = 0): number {
    const robot = this.robots.find((r) => r.id === robotId);
    if (robot === undefined) throw new Error(`unknown robot: ${robotId}`);
    const state = this.world.bodyState(`robot.${robotId}`);
    const heading = headingOf(state.rotationQuaternion);
    const dx = dcos(heading);
    const dy = dsin(heading);
    const ox = state.position_m.x + dx * robot.spec.halfExtents_m.x - dy * lateral_m;
    const oy = state.position_m.y + dy * robot.spec.halfExtents_m.x + dx * lateral_m;
    let best = Infinity;
    // Inner faces of the perimeter walls.
    if (dx > 0) best = Math.min(best, (FIELD - ox) / dx);
    if (dx < 0) best = Math.min(best, -ox / dx);
    if (dy > 0) best = Math.min(best, (FIELD - oy) / dy);
    if (dy < 0) best = Math.min(best, -oy / dy);
    for (const goal of game.field.goals) best = Math.min(best, rayBox(ox, oy, dx, dy, goal.x_m, goal.y_m, el.goal.halfWidth_m));
    for (const loader of game.field.loaders) best = Math.min(best, rayBox(ox, oy, dx, dy, loader.x_m, loader.y_m, LOADER_HALF));
    for (const unit of this.units.values()) {
      if (unit.heldBy !== null) continue;
      const p = this.world.bodyState(unit.id).position_m;
      const radius = Math.max(...unit.members.map((id) => (this.objects.get(id)!.kind === "pin" ? PIN_RADIUS : CUP_RADIUS)));
      best = Math.min(best, rayCircle(ox, oy, dx, dy, p.x, p.y, radius));
    }
    return Math.max(0, best);
  }

  private holdPoint(robot: FieldRobot, position: Vector3, heading: number): Vector3 {
    // Far enough ahead to reach over a Goal (half-width 2.81 in) without the chassis touching it.
    const ahead = robot.spec.halfExtents_m.x + sim.manipulator.reach_m;
    return { x: position.x + dcos(heading) * ahead, y: position.y + dsin(heading) * ahead, z: sim.manipulator.holdHeight_m };
  }

  private manipulate(robot: FieldRobot, input: RobotInput, position: Vector3, heading: number): void {
    const held = this.holding.get(robot.id);
    const hold = this.holdPoint(robot, position, heading);
    const grabEdge = input.grab && !this.prevGrab.get(robot.id);
    this.prevGrab.set(robot.id, input.grab);
    if (held !== undefined) {
      const unit = this.units.get(held)!;
      if (input.release) this.release(robot, unit, hold);
      else this.world.setKinematicPose(unit.id, { x: hold.x, y: hold.y, z: hold.z + this.unitHeight(unit) / 2 }, UPRIGHT);
      return;
    }
    if (!grabEdge) return;
    // Toggles: running the mechanism beside one sets it to this Alliance.
    for (const toggle of game.field.toggles) {
      const along = toggle.x_m === 0 || toggle.x_m === FIELD ? Math.abs(position.y - toggle.y_m) : Math.abs(position.x - toggle.x_m);
      const away = toggle.x_m === 0 ? position.x : toggle.x_m === FIELD ? FIELD - position.x : toggle.y_m === 0 ? position.y : FIELD - position.y;
      const reach = Math.max(robot.spec.halfExtents_m.x, robot.spec.halfExtents_m.y) + sim.toggle.activationDistance_m;
      if (along <= el.toggle.length_m / 2 && away <= reach) {
        this.toggles[toggle.quadrant as QuadrantId] = robot.alliance;
        this.logAction(robot.id, "toggle", toggle.quadrant);
        return;
      }
    }
    // Grab the nearest free unit within reach of the hold point.
    let best: { unit: Unit; d: number } | null = null;
    for (const unit of this.units.values()) {
      if (unit.heldBy !== null || unit.goal !== null) continue;
      const p = this.world.bodyState(unit.id).position_m;
      const d = Math.hypot(p.x - hold.x, p.y - hold.y);
      if (d <= sim.manipulator.reach_m && (best === null || d < best.d)) best = { unit, d };
    }
    if (best === null) return;
    best.unit.heldBy = robot.id;
    best.unit.lying = null;
    this.holding.set(robot.id, best.unit.id);
    this.world.setBodyMotion(best.unit.id, "kinematic");
    this.logAction(robot.id, "grab", best.unit.members[0]!);
  }

  private release(robot: FieldRobot, unit: Unit, hold: Vector3): void {
    unit.heldBy = null;
    this.holding.delete(robot.id);
    const goal = game.field.goals.find((g) => Math.hypot(g.x_m - hold.x, g.y_m - hold.y) <= el.goal.openingDiameter_m / 2 + sim.manipulator.stackSnapRadius_m);
    if (goal !== undefined && this.canStack(goal.id, unit)) {
      this.goalStacks.get(goal.id)!.push(...unit.members);
      for (const n of unit.internal) this.stackNestings.push(n);
      unit.goal = goal.id;
      this.units.delete(unit.id);
      this.world.setBodyMotion(unit.id, "fixed");
      this.world.setBodyPose(unit.id, { x: goal.x_m, y: goal.y_m, z: -1 }, UPRIGHT);
      this.logAction(robot.id, "stack", goal.id);
      return;
    }
    this.world.setBodyMotion(unit.id, "dynamic");
    this.world.setBodyPose(unit.id, { x: hold.x, y: hold.y, z: this.unitHeight(unit) / 2 + 0.001 }, UPRIGHT);
    this.logAction(robot.id, "release", unit.members[0]!);
  }

  /** Whether the unit's bottom can nest onto the Goal stack's top (Pins nest into Goals and Cups; Cups onto Pins). */
  private canStack(goal: string, unit: Unit): boolean {
    const stack = this.goalStacks.get(goal)!;
    const bottom = this.objects.get(unit.members[0]!)!;
    const top = stack.length === 0 ? null : this.objects.get(stack[stack.length - 1]!)!;
    if (top === null) {
      if (bottom.kind === "pin") this.stackNestings.push({ pin: bottom.id, half: 0, container: { goal } });
      return true;
    }
    if (top.kind === "pin" && bottom.kind === "cup") {
      this.stackNestings.push({ pin: top.id, half: 1, container: { cup: bottom.id, half: 0 } });
      return true;
    }
    if (top.kind === "cup" && bottom.kind === "pin") {
      this.stackNestings.push({ pin: bottom.id, half: 0, container: { cup: top.id, half: 1 } });
      return true;
    }
    return false;
  }

  /** Scoring state (nesting relations, Toggles, robots) for the game engine. */
  fieldState(): FieldState {
    const pins: PinState[] = [];
    const cups: CupState[] = [];
    for (const o of this.objects.values()) {
      if (o.kind === "pin") pins.push({ id: o.id, halves: o.halves! });
      else cups.push({ id: o.id, opaqueHalf: o.opaqueHalf! });
    }
    const nestings: Nesting[] = [...this.stackNestings];
    for (const unit of this.units.values()) nestings.push(...unit.internal);
    const robots = this.robots.map((robot) => {
      const state = this.world.bodyState(`robot.${robot.id}`);
      const corners = this.footprint(robot, state.position_m, headingOf(state.rotationQuaternion));
      const touching = corners.some((c) => c.x < 0.005 || c.y < 0.005 || c.x > FIELD - 0.005 || c.y > FIELD - 0.005);
      return { id: robot.id, alliance: robot.alliance, inMidfield: corners.some((c) => inMidfield(c.x, c.y)) || inMidfield(state.position_m.x, state.position_m.y), contactingPerimeter: touching };
    });
    return { pins, cups, nestings, toggles: { ...this.toggles }, robots };
  }

  private footprint(robot: FieldRobot, p: Vector3, heading: number) {
    const { x: hx, y: hy } = robot.spec.halfExtents_m;
    const c = dcos(heading);
    const s = dsin(heading);
    return [[hx, hy], [hx, -hy], [-hx, hy], [-hx, -hy]].map(([a, b]) => ({ x: p.x + a! * c - b! * s, y: p.y + a! * s + b! * c }));
  }

  /** Poses for drawing: every Pin and Cup, every robot, and Toggle settings. */
  snapshot(): FieldSnapshot {
    const objects: ObjectPose[] = [];
    const place = (id: string, position_m: Vector3, rotation: Quaternion, held: boolean, goal: string | null) => {
      const o = this.objects.get(id)!;
      objects.push({ id, kind: o.kind, halves: o.halves, opaqueHalf: o.opaqueHalf, position_m, rotation, held, goal });
    };
    for (const unit of this.units.values()) {
      const state = this.world.bodyState(unit.id);
      const q = state.rotationQuaternion;
      if (unit.lying !== null && unit.members.length === 1) {
        place(unit.members[0]!, state.position_m, q, unit.heldBy !== null, null);
        continue;
      }
      // Members stack along the unit's (upright) axis.
      let z = state.position_m.z - this.unitHeight(unit) / 2;
      unit.members.forEach((id, i) => {
        const len = this.objects.get(id)!.kind === "pin" ? PIN_LENGTH : CUP_HEIGHT;
        if (i > 0) z -= len / 2;
        place(id, { x: state.position_m.x, y: state.position_m.y, z: z + len / 2 }, q, unit.heldBy !== null, null);
        z += len;
      });
    }
    for (const goal of game.field.goals) {
      const height = el.goal.heights_m[goal.kind as keyof typeof el.goal.heights_m];
      let z = height;
      this.goalStacks.get(goal.id)!.forEach((id, i) => {
        const len = this.objects.get(id)!.kind === "pin" ? PIN_LENGTH : CUP_HEIGHT;
        // The first Pin sits half inside the Goal; each next object overlaps half of the one below.
        const bottom = i === 0 && this.objects.get(id)!.kind === "pin" ? z - len / 2 : i === 0 ? z : z - len / 2;
        place(id, { x: goal.x_m, y: goal.y_m, z: bottom + len / 2 }, UPRIGHT, false, goal.id);
        z = bottom + len;
      });
    }
    const robots = this.robots.map((robot) => {
      const state = this.world.bodyState(`robot.${robot.id}`);
      return {
        id: robot.id,
        alliance: robot.alliance,
        position_m: state.position_m,
        rotation: state.rotationQuaternion,
        heading_rad: headingOf(state.rotationQuaternion),
        speed_m_s: Math.hypot(state.linearVelocity_m_s.x, state.linearVelocity_m_s.y),
        holding: this.holding.get(robot.id) ?? null,
        joints: this.jointState(robot.id),
      };
    });
    return { objects, robots, toggles: { ...this.toggles } };
  }

  /** True when nothing moves faster than `speed_m_s` (SC1 "at rest"). */
  atRest(speed_m_s = 0.01): boolean {
    const ids = [...this.robots.map((r) => `robot.${r.id}`), ...[...this.units.values()].filter((u) => u.heldBy === null).map((u) => u.id)];
    return ids.every((id) => {
      const v = this.world.bodyState(id).linearVelocity_m_s;
      return Math.hypot(v.x, v.y, v.z) < speed_m_s;
    });
  }

  /** Fixed step length, s (1/240). */
  get step_s(): number {
    return sim.simulation.fixedTimestep_s;
  }

  get ticks(): number {
    return this.tick;
  }

  dispose(): void {
    this.world.dispose();
  }
}

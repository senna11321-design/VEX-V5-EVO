import sim from "../../data/games/override-sim.json";
import type { Vector3 } from "../physics/types.js";
import { overrideGame, type Alliance } from "./override.js";
import type { OverrideFieldSim, RobotInput } from "./field-sim.js";
import { datan2, dcos, dsin } from "../physics/det-math.js";

const tuning = sim.opponent;

/** Example start poses (override-sim.json "startPoses"): red, blue, red2, blue2 (2 v 2) and lesson. */
export const SIM_START_POSES = sim.startPoses;
const reach = sim.manipulator.reach_m;
const snap = overrideGame.elements.goal.openingDiameter_m / 2 + sim.manipulator.stackSnapRadius_m;

/** Fixed obstacles to route around: Goals and Loaders, as circles (centre, radius). */
const obstacles = [
  ...overrideGame.field.goals.map((g) => ({ id: g.id, x: g.x_m, y: g.y_m, r: overrideGame.elements.goal.cornerRadius_m })),
  ...overrideGame.field.loaders.map((l) => ({ id: l.id, x: l.x_m, y: l.y_m, r: 0.07 })),
];

const wrap = (a: number) => datan2(dsin(a), dcos(a));
const clamp = (v: number) => Math.max(-1, Math.min(1, v));

/** Goals where `alliance` can score its own-colour halves: its own Quadrants' Goals and the Midfield Goal. */
export function scoringGoals(alliance: Alliance): readonly { readonly id: string; readonly x_m: number; readonly y_m: number }[] {
  return overrideGame.field.goals.filter((goal) => goal.quadrant === null || goal.quadrant === undefined || (overrideGame.field.quadrants as Record<string, { alliance: string }>)[goal.quadrant]!.alliance === alliance);
}

type Phase = "seek" | "carry" | "back-up";

/**
 * A scripted opponent (Audit P5): fetches the nearest loose Pin, carries it to
 * the nearest Goal where its Alliance scores, and releases it there. It uses
 * the same controls a driver has (tank drive, grab, release), so it plays by
 * the field's rules. If it makes no progress for `stuckTime_s` it backs up and
 * gives up on that target. Deterministic: the same field gives the same inputs.
 */
export class ScriptedOpponent {
  private phase: Phase = "seek";
  private target: string | null = null;
  private readonly abandoned = new Set<string>();
  private progressAt: { readonly t: number; readonly p: Vector3 } | null = null;
  private backUpUntil = 0;
  private grabbed = false;
  /** Grab presses on the current target that picked nothing up (e.g. a Toggle beside it took the press). */
  private misses = 0;
  /** Goal it just released over; if nothing stacked there, that Goal is skipped from then on. */
  private releasedAt: { readonly goal: string; readonly stacks: number } | null = null;

  /** `halfWidth` is the robot's half-diagonal (m), used to keep clear of Goals and Loaders. */
  constructor(private readonly robotId: string, private readonly alliance: Alliance, private readonly halfWidthOverride?: number) {}

  /** The input for this robot for the next step. */
  input(field: OverrideFieldSim): RobotInput {
    const t = field.ticks * field.step_s;
    const snapshot = field.snapshot();
    const me = snapshot.robots.find((robot) => robot.id === this.robotId);
    if (me === undefined) throw new Error(`no robot ${this.robotId} on the field`);
    const idle: RobotInput = { left: 0, right: 0, grab: false, release: false };
    if (this.phase === "back-up") {
      if (t < this.backUpUntil) return { ...idle, left: -1, right: -1 };
      this.phase = me.holding === null ? "seek" : "carry";
      this.progressAt = null;
    }
    // Stuck: no progress for a while → back up and drop this target.
    if (this.progressAt === null || Math.hypot(me.position_m.x - this.progressAt.p.x, me.position_m.y - this.progressAt.p.y) > tuning.stuckDistance_m) {
      this.progressAt = { t, p: me.position_m };
    } else if (t - this.progressAt.t > tuning.stuckTime_s) {
      if (this.target !== null) this.abandoned.add(this.target);
      this.target = null;
      this.phase = "back-up";
      this.backUpUntil = t + tuning.backUpTime_s;
      return { ...idle, left: -1, right: -1 };
    }

    const hold = field.holdPointOf(this.robotId);
    // Half the robot's diagonal: the farthest its body reaches from its centre while turning.
    const ahead = Math.hypot(hold.x - me.position_m.x, hold.y - me.position_m.y) - reach;
    const halfWidth = this.halfWidthOverride ?? Math.hypot(ahead, ahead * 0.85);
    if (this.releasedAt !== null) {
      // The field logs a "stack" action when a release lands in a Goal.
      const stacks = field.actions.filter((a) => a.robotId === this.robotId && a.action === "stack").length;
      if (stacks === this.releasedAt.stacks) this.abandoned.add(this.releasedAt.goal);
      this.releasedAt = null;
    }
    // What each scoring Goal can take next (the field's stacking rule): empty → a Pin, Pin on top → a Cup, Cup on top → a Pin.
    const next = (goalId: string): "pin" | "cup" => {
      const stacked = snapshot.objects.filter((o) => o.goal === goalId);
      if (stacked.length === 0) return "pin";
      return stacked.reduce((top, o) => (o.position_m.z > top.position_m.z ? o : top)).kind === "pin" ? "cup" : "pin";
    };
    const open = scoringGoals(this.alliance).filter((g) => !this.abandoned.has(g.id));
    if (open.length === 0) for (const g of scoringGoals(this.alliance)) this.abandoned.delete(g.id);
    const goalsFor = (kind: "pin" | "cup") => (open.length === 0 ? scoringGoals(this.alliance) : open).filter((g) => next(g.id) === kind);

    if (me.holding !== null) this.misses = 0;
    if (me.holding === null) {
      this.phase = "seek";
      // Loose single objects only: a Pin inside a Cup (or a Cup holding a Pin) would stack in the wrong order.
      const loose = snapshot.objects.filter((o) => !o.held && o.goal === null && !this.abandoned.has(o.id));
      const together = (o: (typeof loose)[number]) => loose.some((other) => other !== o && Math.hypot(other.position_m.x - o.position_m.x, other.position_m.y - o.position_m.y) < 0.02);
      const wanted = new Set<string>([...(goalsFor("pin").length > 0 ? ["pin"] : []), ...(goalsFor("cup").length > 0 ? ["cup"] : [])]);
      const candidates = loose.filter((o) => wanted.has(o.kind) && !together(o) && !((o.halves ?? []) as readonly string[]).includes(this.alliance === "red" ? "blue" : "red"));
      if (this.target === null || !candidates.some((o) => o.id === this.target)) {
        const nearest = candidates.reduce<{ id: string; d: number } | null>((best, o) => {
          const d = Math.hypot(o.position_m.x - hold.x, o.position_m.y - hold.y);
          return best === null || d < best.d ? { id: o.id, d } : best;
        }, null);
        this.target = nearest?.id ?? null;
      }
      if (this.target === null) return idle;
      const goal = candidates.find((o) => o.id === this.target)!.position_m;
      const d = Math.hypot(goal.x - hold.x, goal.y - hold.y);
      // Grab is an edge: press it once when the hold point is in reach.
      if (d <= reach * 0.8 && !this.grabbed) {
        this.misses += 1;
        if (this.misses > 3) {
          this.abandoned.add(this.target);
          this.target = null;
          this.misses = 0;
          return idle;
        }
        this.grabbed = true;
        return { ...idle, grab: true };
      }
      this.grabbed = false;
      return { ...this.steer(me.position_m, me.heading_rad, hold, goal, halfWidth), grab: false, release: false };
    }

    this.phase = "carry";
    const held = snapshot.objects.filter((o) => o.held && me.holding !== null && Math.hypot(o.position_m.x - hold.x, o.position_m.y - hold.y) < 0.05);
    const carrying = snapshot.objects.find((o) => o.held && me.holding === `unit.${o.id}`)?.kind ?? "pin";
    // The grab takes the nearest item, which may not be the one aimed for: put down anything that scores for the other side.
    const other = this.alliance === "red" ? "blue" : "red";
    if (held.some((o) => ((o.halves ?? []) as readonly string[]).includes(other))) {
      for (const o of held) this.abandoned.add(o.id);
      // Also give up the item it was reaching for: a grab there takes this wrong item again (it is nearer the hold
      // point), and holding it resets the miss count, so it would grab and drop it every few ticks.
      if (this.target !== null) this.abandoned.add(this.target);
      this.target = null;
      // Then back away before reaching again, so the next grab is not made over the item just put down.
      this.phase = "back-up";
      this.backUpUntil = t + tuning.backUpTime_s;
      return { ...idle, release: true };
    }
    const goal = goalsFor(carrying).reduce<{ id: string; x_m: number; y_m: number; d: number } | null>((best, g) => {
      const d = Math.hypot(g.x_m - hold.x, g.y_m - hold.y);
      return best === null || d < best.d ? { ...g, d } : best;
    }, null);
    if (goal === null) return { ...idle, release: true };
    this.target = goal.id;
    const at = { x: goal.x_m, y: goal.y_m, z: 0 };
    if (Math.hypot(at.x - hold.x, at.y - hold.y) <= Math.min(snap, tuning.arriveTolerance_m * 2)) {
      this.releasedAt = { goal: goal.id, stacks: field.actions.filter((a) => a.robotId === this.robotId && a.action === "stack").length };
      return { ...idle, release: true };
    }
    return { ...this.steer(me.position_m, me.heading_rad, hold, at, halfWidth), grab: false, release: false };
  }

  /**
   * The point to head for now: `goal`, or a waypoint beside the first Goal or Loader that the straight path
   * from `position` would hit (the destination's own obstacle excluded).
   */
  private waypoint(position: Vector3, goal: Vector3, halfWidth: number): { readonly point: Vector3; readonly detour: boolean } {
    const dx = goal.x - position.x;
    const dy = goal.y - position.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) return { point: goal, detour: false };
    const [ux, uy] = [dx / length, dy / length];
    let first: { readonly o: (typeof obstacles)[number]; readonly along: number; readonly side: number } | null = null;
    for (const o of obstacles) {
      if (Math.hypot(o.x - goal.x, o.y - goal.y) < o.r + 0.2) continue;
      const along = (o.x - position.x) * ux + (o.y - position.y) * uy;
      if (along <= 0 || along >= length) continue;
      const side = (o.x - position.x) * -uy + (o.y - position.y) * ux;
      const clearance = o.r + halfWidth + tuning.obstacleClearance_m;
      if (Math.abs(side) < clearance && (first === null || along < first.along)) first = { o, along, side };
    }
    if (first === null) return { point: goal, detour: false };
    // Pass on the side the obstacle is not: offset the obstacle centre perpendicular to the path.
    const clearance = first.o.r + halfWidth + tuning.obstacleClearance_m;
    const sign = first.side >= 0 ? -1 : 1;
    return { point: { x: first.o.x + sign * -uy * clearance, y: first.o.y + sign * ux * clearance, z: 0 }, detour: true };
  }

  /** Tank commands that bring the hold point onto `target`: route around Goals, turn toward the point, drive when roughly facing it. */
  private steer(position: Vector3, heading: number, hold: Vector3, target: Vector3, halfWidth: number): Pick<RobotInput, "left" | "right"> {
    const { point: goal, detour } = this.waypoint(position, target, halfWidth);
    if (detour) hold = position;
    const error = wrap(datan2(goal.y - position.y, goal.x - position.x) - heading);
    const distance = Math.hypot(goal.x - hold.x, goal.y - hold.y);
    const turn = clamp(tuning.turnGain_per_rad * error);
    const forward = Math.abs(error) > tuning.maxTurnForDrive_rad ? 0 : clamp(tuning.driveGain_per_m * distance) * dcos(error);
    // Tank: left − right turns clockwise; a positive error (goal to the left) needs right > left.
    return { left: clamp(forward - turn), right: clamp(forward + turn) };
  }
}

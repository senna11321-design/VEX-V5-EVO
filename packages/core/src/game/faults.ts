import rulesData from "../../data/rules/v5rc-override-v2.1.json";
import sim from "../../data/games/override-sim.json";
import { placeAssembly, type RobotAssembly } from "../builder/assembly.js";
import { boundsOf } from "../builder/library.js";
import { dcos, dsin } from "../physics/det-math.js";
import type { OverrideFieldSim, RobotDriveSpec, RobotPose } from "./field-sim.js";
import { autonomousSide } from "./layout.js";
import type { MatchPhase } from "./match.js";
import { overrideGame, type Alliance, type Violation } from "./override.js";

const ref = sim.referee;
const field = overrideGame.field;
const F = field.insideSize_m;
const GOAL_HALF = overrideGame.elements.goal.halfWidth_m;

export type FaultRule = "SG2" | "SG3" | "SG6" | "SG7" | "SG9" | "SG13" | "GG17";

export interface Fault {
  readonly id: string;
  /** Match time, s. */
  readonly t_s: number;
  readonly period: "autonomous" | "driver";
  readonly robotId: string;
  readonly alliance: Alliance;
  readonly ruleId: FaultRule;
  readonly severity: "minor" | "major";
  /** "applied": certain from the simulation and counted at once; "flagged": a referee judgement to confirm or dismiss. */
  readonly status: "applied" | "flagged" | "confirmed" | "dismissed";
  readonly note: string;
  readonly url: string;
}

export interface RefereeRobot {
  readonly id: string;
  readonly alliance: Alliance;
  readonly spec: RobotDriveSpec;
  /** The robot's assembly, for size checks with its mechanisms moved (SG2, SG3). */
  readonly assembly?: RobotAssembly;
}

type Pt = { readonly x: number; readonly y: number };

/** The robot's body box corners on the floor. */
function corners(spec: RobotDriveSpec, pose: RobotPose): Pt[] {
  const { x: hx, y: hy } = spec.halfExtents_m;
  const c = dcos(pose.heading_rad);
  const s = dsin(pose.heading_rad);
  return [[hx, hy], [hx, -hy], [-hx, -hy], [-hx, hy]].map(([a, b]) => ({ x: pose.position_m.x + a! * c - b! * s, y: pose.position_m.y + a! * s + b! * c }));
}

const inside = (p: Pt, poly: readonly Pt[]) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i]!, poly[j]!];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
};
const segDist = (p: Pt, a: Pt, b: Pt) => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
/** Gap between two convex polygons (0 when they overlap). */
function gap(a: readonly Pt[], b: readonly Pt[]): number {
  if (a.some((p) => inside(p, b)) || b.some((p) => inside(p, a))) return 0;
  let best = Infinity;
  for (const [p, poly] of [[a, b], [b, a]] as const) for (const q of p) for (let i = 0; i < poly.length; i += 1) best = Math.min(best, segDist(q, poly[i]!, poly[(i + 1) % poly.length]!));
  return best;
}
const square = (x: number, y: number, h: number): Pt[] => [{ x: x - h, y: y - h }, { x: x + h, y: y - h }, { x: x + h, y: y + h }, { x: x - h, y: y + h }];

/** Load Zones (field.loadZone): a rectangle against the side wall at each Loader. */
const loadZones = field.loaders.map((loader) => {
  const left = loader.x_m < F / 2;
  const near = loader.y_m < F / 2;
  const x0 = left ? 0 : F - field.loadZone.fromSideWall_m;
  const y0 = near ? 0 : F - field.loadZone.fromEndWall_m;
  return { alliance: loader.alliance as Alliance, poly: [{ x: x0, y: y0 }, { x: x0 + field.loadZone.fromSideWall_m, y: y0 }, { x: x0 + field.loadZone.fromSideWall_m, y: y0 + field.loadZone.fromEndWall_m }, { x: x0, y: y0 + field.loadZone.fromEndWall_m }] };
});

const allianceGoals = field.goals.filter((goal) => goal.kind === "alliance-red" || goal.kind === "alliance-blue").map((goal) => ({ id: goal.id, alliance: (goal.kind === "alliance-red" ? "red" : "blue") as Alliance, poly: square(goal.x_m, goal.y_m, GOAL_HALF) }));

const rules = rulesData.rules as Record<string, { readonly url: string; readonly maxFootprint_m?: number[]; readonly maxHeight_m?: number }>;
const ruleUrl = (id: string) => rules[id]?.url ?? `https://manuals.vex.com/v5/override/v2.1/game/#${id.toLowerCase()}`;

/**
 * Automatic referee (Step 4 penalties / audit fault system). Watches the field
 * every step and raises faults for the rules the simulation can see:
 * - applied at once (certain): SG7 crossing the Autonomous Line in Autonomous
 *   (Major, feeds SC7/SC8), SG9 stacking in an opposing Alliance Goal (Major);
 * - flagged for the referee to confirm or dismiss (judgement): SG2/SG3 size,
 *   SG6 Possession, SG9 contact with an opposing Alliance Goal, SG13 Load Zones,
 *   GG17 Holding.
 * SG10 (removing Placed objects) and SG11 (Match Loads) cannot happen in the
 * simulation yet. Thresholds are in override-sim.json "referee".
 */
export class FaultDetector {
  private readonly list: Fault[] = [];
  private readonly lastRaised = new Map<string, number>();
  private readonly active = new Set<string>();
  private readonly zoneSince = new Map<string, number>();
  private readonly holding = new Map<string, { since: number; a: Pt; b: Pt }>();
  private readonly sizeCache = new Map<string, { key: string; width: number; length: number; height: number }>();
  private lastSizeCheck = -Infinity;
  private seenActions: number;
  private readonly startTick: number;

  constructor(private readonly robots: readonly RefereeRobot[], start: OverrideFieldSim) {
    this.seenActions = start.actions.length;
    this.startTick = start.ticks;
  }

  get faults(): readonly Fault[] {
    return this.list;
  }

  /** Check the field after a step. Returns the faults raised in this step. */
  step(sim_: OverrideFieldSim, phase: MatchPhase): readonly Fault[] {
    if (phase !== "autonomous" && phase !== "driver") return [];
    const t = (sim_.ticks - this.startTick) * sim_.step_s;
    const raised: Fault[] = [];
    const raise = (robot: RefereeRobot, ruleId: FaultRule, severity: Fault["severity"], applied: boolean, note: string, key = `${robot.id}:${ruleId}`) => {
      const last = this.lastRaised.get(key);
      if (this.active.has(key) || (last !== undefined && t - last < ref.repeatGap_s)) { this.active.add(key); return; }
      this.active.add(key);
      this.lastRaised.set(key, t);
      const fault: Fault = { id: `fault-${this.list.length + 1}`, t_s: Math.round(t * 100) / 100, period: phase, robotId: robot.id, alliance: robot.alliance, ruleId, severity, status: applied ? "applied" : "flagged", note, url: ruleUrl(ruleId) };
      this.list.push(fault);
      raised.push(fault);
    };
    const clear = (key: string) => this.active.delete(key);
    const poses = new Map(sim_.snapshot().robots.map((pose) => [pose.id, pose]));
    const boxes = new Map(this.robots.flatMap((robot) => (poses.has(robot.id) ? [[robot.id, corners(robot.spec, poses.get(robot.id)!)] as const] : [])));

    for (const robot of this.robots) {
      const pose = poses.get(robot.id);
      const box = boxes.get(robot.id);
      if (pose === undefined || box === undefined) continue;
      const opponent: Alliance = robot.alliance === "red" ? "blue" : "red";

      // SG7: no contact with the opposing side of the Autonomous Line during Autonomous.
      const crossed = phase === "autonomous" && box.some((p) => autonomousSide(p.x, p.y) === opponent);
      if (crossed) raise(robot, "SG7", "major", true, `Robot ${robot.id} touched the ${opponent} side of the Autonomous Line during the Autonomous Period.`);
      else clear(`${robot.id}:SG7`);

      // SG9: contact with an opposing Alliance-coloured Goal (flag); stacking in one is applied below from the action log.
      const touching = allianceGoals.filter((goal) => goal.alliance === opponent && gap(box, goal.poly) <= ref.contact_m);
      if (touching.length > 0) raise(robot, "SG9", "minor", false, `Robot ${robot.id} is touching the opposing Alliance Goal ${touching[0]!.id}.`, `${robot.id}:SG9:contact`);
      else clear(`${robot.id}:SG9:contact`);

      // SG6: Possession of at most one Pin and one Cup.
      const held = sim_.heldObjects(robot.id);
      const pins = held.filter((id) => id.startsWith("pin.")).length;
      const cups = held.filter((id) => id.startsWith("cup.")).length;
      if (pins > 1 || cups > 1) raise(robot, "SG6", "minor", false, `Robot ${robot.id} holds ${pins} Pins and ${cups} Cups (at most one of each).`);
      else clear(`${robot.id}:SG6`);

      // SG13 (Driver Control): may not remain in an opposing Load Zone.
      const inZone = phase === "driver" && loadZones.some((zone) => zone.alliance === opponent && inside({ x: pose.position_m.x, y: pose.position_m.y }, zone.poly));
      const zoneKey = `${robot.id}:SG13`;
      if (inZone) {
        const since = this.zoneSince.get(zoneKey) ?? t;
        this.zoneSince.set(zoneKey, since);
        if (t - since > ref.momentary_s) raise(robot, "SG13", "minor", false, `Robot ${robot.id} has stayed in an opposing Load Zone for more than ${ref.momentary_s} s.`);
      } else {
        this.zoneSince.delete(zoneKey);
        clear(zoneKey);
      }
    }

    // GG17 (Driver Control): Holding an opposing robot past a 3-count.
    if (phase === "driver") {
      for (const a of this.robots) for (const b of this.robots) {
        if (a.alliance === b.alliance || a.id >= b.id) continue;
        const [pa, pb] = [poses.get(a.id), poses.get(b.id)];
        const [ba, bb] = [boxes.get(a.id), boxes.get(b.id)];
        if (pa === undefined || pb === undefined || ba === undefined || bb === undefined) continue;
        const key = `${a.id}|${b.id}`;
        const count = this.holding.get(key);
        const at = (p: RobotPose): Pt => ({ x: p.position_m.x, y: p.position_m.y });
        const moved = count !== undefined && (Math.hypot(at(pa).x - count.a.x, at(pa).y - count.a.y) >= ref.holdingMove_m || Math.hypot(at(pb).x - count.b.x, at(pb).y - count.b.y) >= ref.holdingMove_m);
        const touching = gap(ba, bb) <= ref.contact_m;
        if (!touching || moved) {
          if (count !== undefined && (gap(ba, bb) >= ref.holdingSeparation_m || moved)) this.holding.delete(key);
          if (!touching) { clear(`${a.id}:GG17:${b.id}`); clear(`${b.id}:GG17:${a.id}`); }
          continue;
        }
        const current = count ?? { since: t, a: at(pa), b: at(pb) };
        this.holding.set(key, current);
        if (t - current.since > ref.holdingCount_s) {
          // The slower robot is the one being held; the faster one is Holding it.
          const holder = pa.speed_m_s >= pb.speed_m_s ? a : b;
          const held = holder === a ? b : a;
          raise(holder, "GG17", "minor", false, `Robot ${holder.id} has been in contact with ${held.id} for more than a ${ref.holdingCount_s}-count without either moving 2 ft.`, `${holder.id}:GG17:${held.id}`);
        }
      }
    }

    // SG2 / SG3: size with the mechanisms as they are now (checked every sizeCheckInterval_s).
    if (t - this.lastSizeCheck >= ref.sizeCheckInterval_s) {
      this.lastSizeCheck = t;
      const [maxW, maxL] = rules.SG2!.maxFootprint_m as [number, number];
      const maxH = rules.SG3!.maxHeight_m!;
      for (const robot of this.robots) {
        if (robot.assembly === undefined) continue;
        const pose = poses.get(robot.id);
        if (pose === undefined) continue;
        const key = JSON.stringify(pose.joints);
        let size = this.sizeCache.get(robot.id);
        if (size?.key !== key) {
          const b = boundsOf(placeAssembly(robot.assembly, undefined, undefined, pose.joints).flatMap((item) => item.worldBoxes));
          size = { key, width: b.max.y - b.min.y, length: b.max.x - b.min.x, height: b.max.z - b.min.z };
          this.sizeCache.set(robot.id, size);
        }
        const tol = 1e-6;
        if (Math.max(size.width, size.length) > Math.max(maxW, maxL) + tol || Math.min(size.width, size.length) > Math.min(maxW, maxL) + tol) {
          raise(robot, "SG2", "minor", false, `Robot ${robot.id} is ${(size.length / 0.0254).toFixed(1)} × ${(size.width / 0.0254).toFixed(1)} in with its mechanisms as they are; the limit is 24 × 24 in.`);
        } else clear(`${robot.id}:SG2`);
        if (size.height > maxH + tol) raise(robot, "SG3", "minor", false, `Robot ${robot.id} is ${(size.height / 0.0254).toFixed(1)} in tall; the limit is 50 in.`);
        else clear(`${robot.id}:SG3`);
      }
    }

    // SG9: stacking in an opposing Alliance Goal (from the field's action log): certain, Major.
    for (const action of sim_.actions.slice(this.seenActions)) {
      if (action.action !== "stack") continue;
      const robot = this.robots.find((r) => r.id === action.robotId);
      const goal = allianceGoals.find((g) => g.id === action.target);
      if (robot === undefined || goal === undefined || goal.alliance === robot.alliance) continue;
      // Each stack is its own interaction: not subject to the repeat gap.
      const fault: Fault = { id: `fault-${this.list.length + 1}`, t_s: Math.round(t * 100) / 100, period: phase, robotId: robot.id, alliance: robot.alliance, ruleId: "SG9", severity: "major", status: "applied", note: `Robot ${robot.id} placed a Scoring Object in the opposing Alliance Goal ${goal.id}.`, url: ruleUrl("SG9") };
      this.list.push(fault);
      raised.push(fault);
    }
    this.seenActions = sim_.actions.length;
    return raised;
  }

  /** The referee confirms a flagged fault (it then counts like an applied one). */
  confirm(id: string): void {
    this.setStatus(id, "confirmed");
  }

  /** The referee dismisses a flagged fault (it no longer counts). */
  dismiss(id: string): void {
    this.setStatus(id, "dismissed");
  }

  private setStatus(id: string, status: "confirmed" | "dismissed"): void {
    const i = this.list.findIndex((fault) => fault.id === id);
    if (i < 0) throw new RangeError(`no fault ${id}`);
    if (this.list[i]!.status === "applied") throw new RangeError(`fault ${id} is applied automatically and cannot be ${status}`);
    this.list[i] = { ...this.list[i]!, status };
  }

  /** Faults that count (applied or confirmed), as Violations for SC7, SC8 and scoring (`scoreMatch`). */
  violations(): readonly Violation[] {
    return this.list.filter((fault) => fault.status === "applied" || fault.status === "confirmed").map((fault) => ({ alliance: fault.alliance, period: fault.period, severity: fault.severity, ruleId: fault.ruleId, note: fault.note }));
  }

  /** Counted Major faults for an Alliance (for the result screen; Disqualification stays the Head Referee's call). */
  majorViolations(alliance: Alliance): readonly Fault[] {
    return this.list.filter((fault) => fault.alliance === alliance && fault.severity === "major" && (fault.status === "applied" || fault.status === "confirmed"));
  }
}

import type { FieldSnapshot, ObjectPose, RobotPose } from "./field-sim.js";
import type { QuadrantId, ToggleSetting } from "./override.js";

const TOGGLE: readonly ToggleSetting[] = ["neutral", "red", "blue"];

interface Layout {
  readonly objects: readonly Pick<ObjectPose, "id" | "kind" | "halves" | "opaqueHalf">[];
  readonly robots: readonly Pick<RobotPose, "id" | "alliance">[];
  readonly joints: readonly (readonly string[])[];
  readonly goals: readonly string[];
  readonly quadrants: readonly QuadrantId[];
  readonly objectIndex: ReadonlyMap<string, number>;
}

/**
 * A Match recording for replay (Step 4): the field snapshot every `interval_s`
 * of Match time, packed into one Float32Array per frame (8 numbers per object,
 * 10 + joints per robot, 4 Toggles), so a 2:00 Match at 30 Hz with 4 robots and
 * 73 objects is about 8 MB. Frames are taken from the simulation as it runs
 * (no re-simulation), so seeking is instant.
 */
export class MatchReplay {
  private layout: Layout | null = null;
  private readonly frames: { readonly t_s: number; readonly data: Float32Array }[] = [];

  constructor(readonly interval_s = 1 / 30) {
    if (!(interval_s > 0)) throw new RangeError("interval_s must be positive");
  }

  get duration_s(): number {
    return this.frames.at(-1)?.t_s ?? 0;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  /** Offer a snapshot at Match time `t_s`; it is kept if at least `interval_s` has passed since the last kept frame. */
  record(t_s: number, snapshot: FieldSnapshot): void {
    const last = this.frames.at(-1);
    if (last !== undefined && t_s - last.t_s < this.interval_s - 1e-9) return;
    if (this.layout === null) {
      const goals = [...new Set(snapshot.objects.flatMap((o) => (o.goal === null ? [] : [o.goal])))];
      this.layout = {
        objects: snapshot.objects.map((o) => ({ id: o.id, kind: o.kind, halves: o.halves, opaqueHalf: o.opaqueHalf })),
        robots: snapshot.robots.map((r) => ({ id: r.id, alliance: r.alliance })),
        joints: snapshot.robots.map((r) => Object.keys(r.joints).sort()),
        goals,
        quadrants: Object.keys(snapshot.toggles) as QuadrantId[],
        objectIndex: new Map(snapshot.objects.map((o, i) => [o.id, i])),
      };
    }
    const layout = this.layout;
    if (snapshot.objects.length !== layout.objects.length || snapshot.robots.length !== layout.robots.length) {
      throw new RangeError("the field's objects or robots changed during the recording");
    }
    const size = layout.objects.length * 8 + layout.robots.reduce((n, _r, i) => n + 10 + layout.joints[i]!.length, 0) + layout.quadrants.length;
    const data = new Float32Array(size);
    let k = 0;
    const goalIndex = (goal: string | null) => {
      if (goal === null) return -1;
      let i = layout.goals.indexOf(goal);
      if (i < 0) { (layout.goals as string[]).push(goal); i = layout.goals.length - 1; }
      return i;
    };
    // Objects by id: the snapshot lists loose objects first and Goal stacks after, so order changes when one scores.
    for (const o of snapshot.objects) {
      const i = layout.objectIndex.get(o.id);
      if (i === undefined) throw new RangeError(`the field's objects or robots changed during the recording (new ${o.id})`);
      data.set([o.position_m.x, o.position_m.y, o.position_m.z, o.rotation.x, o.rotation.y, o.rotation.z, o.rotation.w, (o.held ? 1 : 0) + 2 * (goalIndex(o.goal) + 1)], i * 8);
    }
    k = layout.objects.length * 8;
    snapshot.robots.forEach((r, i) => {
      const holding = r.holding === null ? -1 : layout.objects.findIndex((o) => `unit.${o.id}` === r.holding);
      data.set([r.position_m.x, r.position_m.y, r.position_m.z, r.rotation.x, r.rotation.y, r.rotation.z, r.rotation.w, r.heading_rad, r.speed_m_s, holding], k);
      k += 10;
      for (const joint of layout.joints[i]!) data[k++] = r.joints[joint] ?? 0;
    });
    for (const q of layout.quadrants) data[k++] = TOGGLE.indexOf(snapshot.toggles[q]);
    this.frames.push({ t_s, data });
  }

  /** The snapshot at Match time `t_s` (the latest frame at or before it). */
  at(t_s: number): FieldSnapshot {
    const layout = this.layout;
    if (layout === null || this.frames.length === 0) throw new RangeError("nothing has been recorded");
    let lo = 0;
    let hi = this.frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.frames[mid]!.t_s <= t_s) lo = mid;
      else hi = mid - 1;
    }
    const data = this.frames[lo]!.data;
    let k = 0;
    const objects: ObjectPose[] = layout.objects.map((o) => {
      const flags = data[k + 7]!;
      const goal = Math.floor(flags / 2) - 1;
      const pose: ObjectPose = { ...o, position_m: { x: data[k]!, y: data[k + 1]!, z: data[k + 2]! }, rotation: { x: data[k + 3]!, y: data[k + 4]!, z: data[k + 5]!, w: data[k + 6]! }, held: flags % 2 === 1, goal: goal < 0 ? null : layout.goals[goal]! };
      k += 8;
      return pose;
    });
    const robots: RobotPose[] = layout.robots.map((r, i) => {
      const holding = data[k + 9]!;
      const pose = { ...r, position_m: { x: data[k]!, y: data[k + 1]!, z: data[k + 2]! }, rotation: { x: data[k + 3]!, y: data[k + 4]!, z: data[k + 5]!, w: data[k + 6]! }, heading_rad: data[k + 7]!, speed_m_s: data[k + 8]!, holding: holding < 0 ? null : `unit.${layout.objects[holding]!.id}` };
      k += 10;
      const joints: Record<string, number> = {};
      for (const joint of layout.joints[i]!) joints[joint] = data[k++]!;
      return { ...pose, joints };
    });
    const toggles = Object.fromEntries(layout.quadrants.map((q) => [q, TOGGLE[data[k++]!]!])) as Record<QuadrantId, ToggleSetting>;
    return { objects, robots, toggles };
  }
}

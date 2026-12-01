import mechanismData from "../../data/mechanisms/mechanisms.json";
import type { Vector3 } from "../physics/types.js";
import {
  placeAssembly,
  positionToMate,
  rotate,
  rotationMatrix,
  type AssemblyInstance,
  type Fastener,
  type HoleRef,
  type Joint,
  type MechanismInstance,
  type MechanismKind,
  type QuarterTurns,
  type RobotAssembly,
  type ShaftLink,
} from "./assembly.js";
import { builderDefaults, findPart, holePitch_m, partGeometry, type Hole } from "./library.js";

export type ParamValue = number | string | boolean;

export interface MechanismParam {
  readonly name: string;
  readonly label: string;
  readonly type: "integer" | "number" | "enum";
  /** SI unit, or "holes"/"count". */
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly options?: readonly ParamValue[];
  readonly default: ParamValue;
  readonly note?: string;
}

export interface MechanismDefinition {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly version: number;
  readonly kind: MechanismKind;
  readonly name: string;
  readonly kitLegality: "base-kit" | "pneumatics-addon" | "custom";
  readonly available: boolean;
  readonly unavailableReason?: string;
  readonly description: string;
  readonly params: readonly MechanismParam[];
  readonly requires: {
    readonly mount: "plate-holes";
    readonly holesInRow?: number;
    readonly motors?: number;
    readonly pneumatics?: { readonly cylinders: number; readonly tanks: number };
  };
}

export const mechanismDefinitions = mechanismData.definitions as readonly MechanismDefinition[];

export function findMechanismDefinition(kind: MechanismKind): MechanismDefinition {
  const definition = mechanismDefinitions.find((entry) => entry.kind === kind);
  if (definition === undefined) throw new RangeError(`no mechanism definition for ${kind}`);
  return definition;
}

/** Parameter defaults merged with `params`; every value is checked against the definition. */
export function resolveMechanismParams(definition: MechanismDefinition, params: Readonly<Record<string, ParamValue>> = {}): Readonly<Record<string, ParamValue>> {
  for (const name of Object.keys(params)) {
    if (!definition.params.some((param) => param.name === name)) throw new RangeError(`${definition.name} has no parameter "${name}"`);
  }
  const resolved: Record<string, ParamValue> = {};
  for (const param of definition.params) {
    const value = params[param.name] ?? param.default;
    if (param.type === "enum") {
      if (!param.options!.includes(value)) throw new RangeError(`${definition.name}: ${param.label} must be one of ${param.options!.join(", ")}`);
    } else {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new RangeError(`${definition.name}: ${param.label} must be a number`);
      if (param.type === "integer" && !Number.isInteger(value)) throw new RangeError(`${definition.name}: ${param.label} must be a whole number`);
      if ((param.min !== undefined && value < param.min - 1e-12) || (param.max !== undefined && value > param.max + 1e-12)) {
        throw new RangeError(`${definition.name}: ${param.label} must be between ${param.min} and ${param.max}${param.unit === undefined ? "" : ` ${param.unit}`}`);
      }
    }
    resolved[param.name] = value;
  }
  const lower = resolved.lower_rad;
  const upper = resolved.upper_rad;
  if (typeof lower === "number" && typeof upper === "number" && lower > upper) throw new RangeError(`${definition.name}: the lowest angle must be below the highest`);
  if (resolved.start === "vertical" && typeof upper === "number" && upper < Math.PI / 2 - 1e-12) {
    throw new RangeError(`${definition.name}: a vertical start needs a highest angle of at least 90° (π/2 rad), so the arm can stand up`);
  }
  return resolved;
}

export interface MechanismRequest {
  /** Immutable id; generated part ids are prefixed with it. */
  readonly id: string;
  readonly kind: MechanismKind;
  readonly params?: Readonly<Record<string, ParamValue>>;
  /** First hole of the row on a plate (hole axis vertical). */
  readonly mount: HoleRef;
  readonly label?: string;
}

const SHORT_SCREW = "kit.no8-32-x-1-4in-star-drive-screws";
const LONG_SCREW = "kit.no8-32-x-3-8in-star-drive-screws";
const NUT = "kit.no8-32-keps-nuts";
const BAR = "kit.1x25-bars";
const MOTOR = "kit.v5-smart-motors";
const ARM = "kit.1x2x1x25-steel-c-channels";
const CLAW = "kit.v5-claw-assembly";
const ROLLER = "kit.intake-rollers";
const SHAFTS = ["kit.2in-shafts", "kit.3in-shafts", "kit.3-5in-shaft", "kit.4in-shafts"] as const;

const add = (a: Vector3, b: Vector3): Vector3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a: Vector3, k: number): Vector3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const near = (a: Vector3, b: Vector3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-6;

/**
 * Adds a mechanism to a robot: its parts (ids `<id>.<part>`, tagged with the
 * mechanism), screws, shaft links and joint. Pure and deterministic: the same
 * robot and request always give the same file. Throws a RangeError that says
 * how to fix a bad parameter or mount; buildability and rules are then
 * reported by `checkAssembly`.
 *
 * APPROXIMATION: Arms are direct drive (motor shaft through the arm), and
 * shafts are carried by the motor alone (Description): gear trains need
 * measured gear pitch diameters and bearings need the flat-bearing geometry,
 * neither in the library yet (Reason). Real arms usually add a gear
 * reduction and a bearing on the far side; the built robot is valid but
 * weaker than a typical design (Impact).
 */
export function instantiateMechanism(assembly: RobotAssembly, request: MechanismRequest): RobotAssembly {
  const definition = findMechanismDefinition(request.kind);
  if (!definition.available) throw new RangeError(`${definition.name} is not available: ${definition.unavailableReason ?? "not modelled yet"}`);
  const params = resolveMechanismParams(definition, request.params);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(request.id)) throw new RangeError("a mechanism id uses lower-case letters, digits and dashes");
  const taken = new Set([...assembly.instances, ...assembly.fasteners, ...assembly.shafts, ...assembly.joints, ...assembly.mechanisms, ...assembly.customParts, ...assembly.poses].map((item) => item.id));
  if (taken.has(request.id) || [...taken].some((id) => id.startsWith(`${request.id}.`))) throw new RangeError(`the id ${request.id} is already used; pick another`);

  const p = holePitch_m;
  const id = (part: string) => `${request.id}.${part}`;
  const instances: AssemblyInstance[] = [];
  const fasteners: Fastener[] = [];
  const shafts: ShaftLink[] = [];
  const joints: Joint[] = [];
  const draft = (): RobotAssembly => ({ ...assembly, instances: [...assembly.instances, ...instances], fasteners: [...assembly.fasteners, ...fasteners], shafts: [...assembly.shafts, ...shafts] });
  const holeOf = (ref: HoleRef): Hole => {
    const found = placeAssembly(draft()).find((item) => item.instance.id === ref.instance)?.worldHoles.get(ref.hole);
    if (found === undefined) throw new RangeError(`hole ${ref.instance}:${ref.hole} does not exist`);
    return found;
  };
  const geometry = (partId: string, cut?: number) => partGeometry(findPart(partId)!, cut);
  const place = (instance: Omit<AssemblyInstance, "mechanism">) => instances.push({ ...instance, mechanism: request.id });
  const mate = (part: string, partId: string, partHole: string, rotation: QuarterTurns, target: HoleRef, side: 1 | -1, extra: Partial<AssemblyInstance> = {}) =>
    place({ id: id(part), partId, rotation, position_m: positionToMate(geometry(partId, extra.cutToHoles), partHole, rotation, holeOf(target), side), ...extra });
  const screw = (name: string, screwPartId: string, holes: readonly HoleRef[], nut?: string) => fasteners.push({ id: id(name), screwPartId, holes, ...(nut === undefined ? {} : { nutPartId: nut }) });

  // ---- Mount: a vertical hole on a plate, and a partner hole along the row ----
  const mountItem = placeAssembly(assembly).find((item) => item.instance.id === request.mount.instance);
  if (mountItem === undefined) throw new RangeError(`mount part ${request.mount.instance} does not exist`);
  if (!["plate", "channel", "angle"].includes(mountItem.definition?.family ?? "")) throw new RangeError(`${definition.name} mounts on a plate, channel or angle; ${mountItem.name} is not one`);
  const mount = mountItem.worldHoles.get(request.mount.hole);
  if (mount === undefined) throw new RangeError(`hole ${request.mount.hole} does not exist on ${request.mount.instance}`);
  if (Math.abs(Math.abs(mount.axis.z) - 1) > 1e-9) throw new RangeError(`mount hole ${request.mount.instance}:${request.mount.hole} must point up; pick a hole on a flat plate`);
  const up = mount.axis.z > 0 ? 1 : -1;
  // Face the mechanism builds on: top for an up-pointing hole.
  const partner = (offset: Vector3): HoleRef => {
    const target = add(mount.center, offset);
    const hit = [...mountItem.worldHoles].find(([, hole]) => near(hole.center, target) && Math.abs(Math.abs(hole.axis.z) - 1) < 1e-9);
    if (hit === undefined) throw new RangeError(`${definition.name} needs a row of holes from ${request.mount.instance}:${request.mount.hole}; the hole ${(Math.hypot(offset.x, offset.y) / p).toFixed(0)} pitches away is missing. Pick a mount further from the edge.`);
    return { instance: request.mount.instance, hole: hit[0] };
  };

  if (request.kind === "pneumatic-actuator") {
    // Cylinder lying on the plate along s·x and a paddle (bar cut to 5 holes, standing up) screwed to the rod
    // end; the Air Tank, Pressure Gauge and solenoid wherever they fit. APPROXIMATION: tubing and the solenoid
    // cable are not modelled.
    const s = params.direction === "-x" ? -1 : 1;
    const turn: QuarterTurns = [0, 0, s > 0 ? 0 : 2];
    const cylinderId = params.cylinder as string;
    const onPlate = (part: string, partId: string, target: HoleRef, label?: string) => {
      mate(part, partId, "m0", turn, target, up as 1 | -1, label === undefined ? {} : { label });
      screw(`screw-${part}`, SHORT_SCREW, [target, { instance: id(part), hole: "m0" }]);
    };
    onPlate("cylinder", cylinderId, request.mount, `${definition.name} cylinder`);
    // Stands the bar up (local +x onto +z) at the rod end; z is applied first, so −x arms need the opposite y turn.
    const paddleTurn: QuarterTurns = s > 0 ? [0, 3, 0] : [0, 1, 2];
    mate("paddle", BAR, "p0-0", paddleTurn, { instance: id("cylinder"), hole: "rod" }, 1, { cutToHoles: 5 });
    screw("screw-paddle", SHORT_SCREW, [{ instance: id("paddle"), hole: "p0-0" }, { instance: id("cylinder"), hole: "rod" }]);
    const stroke = { "pneu.cylinder-25mm": 0.025, "pneu.cylinder-50mm": 0.05, "pneu.cylinder-75mm": 0.075 }[cylinderId]!;
    // Supply parts go wherever they fit: the first upward hole (nearest the cylinder) on any plate, channel or
    // angle of the robot where the part's box overlaps nothing.
    const tolerance = builderDefaults.interferenceTolerance_m;
    const supply = (part: string, partId: string) => {
      const placed = placeAssembly(draft());
      const boxes = placed.flatMap((item) => item.worldBoxes);
      // Keep the paddle's whole stroke clear.
      for (const b of placed.find((item) => item.instance.id === id("paddle"))!.worldBoxes) {
        boxes.push(s > 0 ? { min: b.min, max: { ...b.max, x: b.max.x + stroke } } : { min: { ...b.min, x: b.min.x - stroke }, max: b.max });
      }
      const local = geometry(partId);
      const m = rotationMatrix(turn);
      const candidates = placed
        .filter((item) => ["plate", "channel", "angle"].includes(item.definition?.family ?? "") && item.instance.mechanism === undefined)
        .flatMap((item) => [...item.worldHoles].filter(([, hole]) => hole.axis.z > 0.5).map(([hole, data]) => ({ ref: { instance: item.instance.id, hole }, at: data })))
        .sort((a, b) => Math.hypot(a.at.center.x - mount.center.x, a.at.center.y - mount.center.y) - Math.hypot(b.at.center.x - mount.center.x, b.at.center.y - mount.center.y) || a.at.center.z - b.at.center.z || a.ref.instance.localeCompare(b.ref.instance) || a.ref.hole.localeCompare(b.ref.hole));
      for (const candidate of candidates) {
        const position = positionToMate(local, "m0", turn, candidate.at, 1);
        const box = local.boxes.map((b) => {
          const corners = [b.min.x, b.max.x].flatMap((x) => [b.min.y, b.max.y].flatMap((y) => [b.min.z, b.max.z].map((z) => add(rotate(m, { x, y, z }), position))));
          return { min: { x: Math.min(...corners.map((c) => c.x)), y: Math.min(...corners.map((c) => c.y)), z: Math.min(...corners.map((c) => c.z)) }, max: { x: Math.max(...corners.map((c) => c.x)), y: Math.max(...corners.map((c) => c.y)), z: Math.max(...corners.map((c) => c.z)) } };
        });
        const clash = box.some((p) => boxes.some((q) =>
          Math.min(p.max.x, q.max.x) - Math.max(p.min.x, q.min.x) > tolerance &&
          Math.min(p.max.y, q.max.y) - Math.max(p.min.y, q.min.y) > tolerance &&
          Math.min(p.max.z, q.max.z) - Math.max(p.min.z, q.min.z) > tolerance));
        if (clash) continue;
        onPlate(part, partId, candidate.ref);
        return;
      }
      throw new RangeError(`${definition.name}: no free spot on the robot's plates for the ${findPart(partId)!.name}; make room or use a bigger base`);
    };
    supply("tank", "pneu.air-tank-200ml");
    supply("gauge", "pneu.pressure-gauge");
    supply("solenoid", "pneu.double-acting-solenoid");
    joints.push({
      id: id("rod"),
      kind: "linear",
      moving: [id("paddle")],
      axis: { x: s, y: 0, z: 0 },
      on: { track: id("cylinder") },
      origin_m: holeOf({ instance: id("cylinder"), hole: "rod" }).center,
      limits: [0, stroke],
      drive: { cylinder: id("cylinder") },
    });
  } else if (request.kind === "bumper-brace") {
    // Channel lying web-down on the plate, along +y (a quarter turn) or +x.
    const n = params.lengthHoles as number;
    const alongX = params.along === "+x";
    const end = partner(alongX ? { x: (n - 1) * p, y: 0, z: 0 } : { x: 0, y: (n - 1) * p, z: 0 });
    mate("channel", "kit.1x2x1x15-steel-c-channels", "w0-0", [0, 0, alongX ? 0 : 1], request.mount, up as 1 | -1, { cutToHoles: n });
    screw("screw-1", LONG_SCREW, [{ instance: id("channel"), hole: "w0-0" }, request.mount], NUT);
    screw("screw-2", LONG_SCREW, [{ instance: id("channel"), hole: `w${n - 1}-0` }, end], NUT);
  } else {
    const s = params.direction === "-x" ? -1 : 1;
    const turn: QuarterTurns = [0, 0, s > 0 ? 0 : 2];
    // Tower: two standoffs 4 pitches apart, a 5-hole bar on top, the motor on the bar's middle hole.
    const far = partner({ x: 4 * p * s, y: 0, z: 0 });
    const standoff = params.tower as string;
    mate("standoff-1", standoff, "bottom", [0, 0, 0], request.mount, up as 1 | -1);
    mate("standoff-2", standoff, "bottom", [0, 0, 0], far, up as 1 | -1);
    screw("screw-standoff-1", SHORT_SCREW, [request.mount, { instance: id("standoff-1"), hole: "bottom" }]);
    screw("screw-standoff-2", SHORT_SCREW, [far, { instance: id("standoff-2"), hole: "bottom" }]);
    mate("bar", BAR, "p0-0", turn, { instance: id("standoff-1"), hole: "top" }, 1, { cutToHoles: 5 });
    screw("screw-bar-1", SHORT_SCREW, [{ instance: id("bar"), hole: "p0-0" }, { instance: id("standoff-1"), hole: "top" }]);
    screw("screw-bar-2", SHORT_SCREW, [{ instance: id("bar"), hole: "p4-0" }, { instance: id("standoff-2"), hole: "top" }]);
    mate("motor", MOTOR, "m0", turn, { instance: id("bar"), hole: "p2-0" }, 1, { subsystem: 3, label: `${definition.name} motor` });
    screw("screw-motor", SHORT_SCREW, [{ instance: id("bar"), hole: "p2-0" }, { instance: id("motor"), hole: "m0" }]);

    // Shaft from the motor output, outward along s·y.
    const out = holeOf({ instance: id("motor"), hole: "out" });
    const outward: Vector3 = { x: 0, y: s, z: 0 };
    const insert = p / 2; // reaches half a pitch into the motor socket
    const gap = p / 4; // clearance between the motor face and the first part on the shaft
    const shaftFor = (reach_m: number): string => {
      const fit = SHAFTS.find((shaftId) => findPart(shaftId)!.length_m!.value - insert >= reach_m);
      if (fit === undefined) throw new RangeError(`${definition.name} needs a shaft longer than the longest kit shaft modelled`);
      return fit;
    };
    const shaftRotation: QuarterTurns = [s > 0 ? 3 : 1, 0, 0];
    /** Part position so that its local hole `hole` lands at world point `at`. */
    const positionFor = (partId: string, hole: string, rotation: QuarterTurns, at: Vector3, cut?: number): Vector3 => {
      const local = geometry(partId, cut).holes.find((candidate) => candidate.id === hole)!;
      const r = rotate(rotationMatrix(rotation), local.center);
      return { x: at.x - r.x, y: at.y - r.y, z: at.z - r.z };
    };

    if (request.kind === "intake") {
      const rollers = params.rollers as number;
      const width = findPart(ROLLER)!.width_m!.value;
      const holes: HoleRef[] = [{ instance: id("motor"), hole: "out" }];
      for (let i = 0; i < rollers; i += 1) {
        const centre = add(out.center, scale(outward, gap + width / 2 + i * (width + gap)));
        place({ id: id(`roller-${i + 1}`), partId: ROLLER, rotation: [0, 0, 0], position_m: centre });
        holes.push({ instance: id(`roller-${i + 1}`), hole: "hub" });
      }
      const shaftId = shaftFor(rollers * (width + gap));
      place({ id: id("shaft"), partId: shaftId, rotation: shaftRotation, position_m: add(out.center, scale(outward, -insert)) });
      shafts.push({ id: id("axle"), shaftInstance: id("shaft"), holes });
    } else {
      // Arm-like: a C-channel on the shaft through both flanges, extending along s·x.
      const n = params.lengthHoles as number;
      const armGeometry = geometry(ARM, n);
      const t = armGeometry.holes.find((hole) => hole.id === "a0-0")!.depth_m;
      const width = (findPart(ARM)!.profileHoles![1] ?? 2) * p;
      const firstFlange = add(out.center, scale(outward, gap + t / 2));
      // Stored upright: a further quarter turn about y lifts local +x to +z (3 turns for +x arms, 1 for −x arms).
      const vertical = params.start === "vertical";
      const armTurn: QuarterTurns = vertical ? [0, s > 0 ? 3 : 1, turn[2]] : turn;
      const startAngle = vertical ? Math.PI / 2 : 0;
      place({ id: id("arm"), partId: ARM, rotation: armTurn, cutToHoles: n, position_m: positionFor(ARM, "a0-0", armTurn, firstFlange, n) });
      const shaftId = shaftFor(gap + width);
      place({ id: id("shaft"), partId: shaftId, rotation: shaftRotation, position_m: add(out.center, scale(outward, -insert)) });
      shafts.push({ id: id("axle"), shaftInstance: id("shaft"), holes: [{ instance: id("motor"), hole: "out" }, { instance: id("arm"), hole: "a0-0" }, { instance: id("arm"), hole: "b0-0" }] });
      const moving = [id("arm")];
      if (params.endEffector === "claw") {
        // Claw hangs under the arm tip, screwed up through the web into its threaded mount.
        mate("claw", CLAW, "m0", armTurn, { instance: id("arm"), hole: `w${n - 1}-0` }, -1);
        screw("screw-claw", SHORT_SCREW, [{ instance: id("arm"), hole: `w${n - 1}-0` }, { instance: id("claw"), hole: "m0" }]);
        moving.push(id("claw"));
      }
      // Positive angle raises the tip: rotation about −s·y. Joint positions are relative to the stored (start) angle.
      joints.push({
        id: id("pivot"),
        kind: "revolute",
        moving,
        on: { shaft: id("axle") },
        axis: { x: 0, y: -s, z: 0 },
        origin_m: out.center,
        limits: [(typeof params.lower_rad === "number" ? params.lower_rad : 0) - startAngle, (params.upper_rad as number) - startAngle],
        drive: { motor: id("motor"), ratio: 1 },
      });
    }
  }

  const mechanism: MechanismInstance = {
    id: request.id,
    kind: request.kind,
    definition: `${definition.id}@${definition.version}`,
    params,
    mount: { holes: [request.mount] },
    ...(request.label === undefined ? {} : { label: request.label }),
  };
  return { ...draft(), joints: [...assembly.joints, ...joints], mechanisms: [...assembly.mechanisms, mechanism] };
}

/** Removes a mechanism, its parts, and every screw, shaft link and joint that touches them. */
export function removeMechanism(assembly: RobotAssembly, mechanismId: string): RobotAssembly {
  if (!assembly.mechanisms.some((mechanism) => mechanism.id === mechanismId)) throw new RangeError(`mechanism ${mechanismId} does not exist`);
  const gone = new Set(assembly.instances.filter((instance) => instance.mechanism === mechanismId).map((instance) => instance.id));
  const touches = (refs: readonly HoleRef[]) => refs.some((ref) => gone.has(ref.instance));
  return {
    ...assembly,
    instances: assembly.instances.filter((instance) => !gone.has(instance.id)),
    fasteners: assembly.fasteners.filter((fastener) => !touches(fastener.holes)),
    shafts: assembly.shafts.filter((shaft) => !gone.has(shaft.shaftInstance) && !touches(shaft.holes)),
    joints: assembly.joints.filter((joint) => !joint.moving.some((id) => gone.has(id))),
    mechanisms: assembly.mechanisms.filter((mechanism) => mechanism.id !== mechanismId),
    poses: assembly.poses.map((pose) => ({ ...pose, overrides: pose.overrides.filter((entry) => !gone.has(entry.instance)) })),
  };
}

/** Rubber bands the robot's mechanisms use (elastic actuators). */
export function rubberBandsUsed(assembly: RobotAssembly): number {
  return assembly.mechanisms.reduce((sum, mechanism) => sum + (mechanism.kind === "elastic-actuator" && typeof mechanism.params.rubberBands === "number" ? mechanism.params.rubberBands : 0), 0);
}

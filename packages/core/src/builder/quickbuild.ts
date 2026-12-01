import presetData from "../../data/quickbuild-presets.json";
import type { Vector3 } from "../physics/types.js";
import { placeAssembly, positionToMate, type AssemblyInstance, type Fastener, type HoleRef, type QuarterTurns, type RobotAssembly, type RobotKit, type ShaftLink } from "./assembly.js";
import { checkAssembly, type CheckReport } from "./checks.js";
import { builderDefaults, findPart, holePitch_m, partGeometry, type PartGeometry } from "./library.js";
import { findMechanismDefinition, instantiateMechanism, type MechanismRequest, type ParamValue } from "./mechanisms.js";

export const quickBuildWheels = {
  "4in-omni": "kit.4in-omni-directional-wheels",
  "4in-traction": "kit.4in-wheels",
  "3.25in-omni": "kit.3-25in-omni-directional-wheels",
  "3.25in-traction": "kit.3-25in-traction-wheels",
  "2.75in": "kit.2-75in-wheels",
} as const;

export interface QuickBuildConfig {
  readonly schemaVersion: 1;
  readonly kit: RobotKit;
  readonly drive: {
    readonly wheels: 4 | 6 | 8;
    readonly wheel: keyof typeof quickBuildWheels;
    /** Drive motor cartridge; wheels are direct drive. */
    readonly cartridge_rpm: 200 | 600;
  };
  /** rectangular: full 15×30 base plate; compact: plate cut to 22 holes; braced: rectangular plus a C-channel brace. */
  readonly base: "rectangular" | "compact" | "braced";
  readonly arm: "none" | "basic-arm-claw" | "intake" | "lift" | "elastic-arm" | "pneumatic-arm";
  readonly flipper: "none" | "front" | "rear" | "dual";
}

export interface QuickBuildAdjustment {
  readonly what: string;
  readonly why: string;
  readonly ruleId?: string;
}

export type QuickBuildResult =
  | { readonly status: "built"; readonly assembly: RobotAssembly; readonly report: CheckReport; readonly adjustments: readonly QuickBuildAdjustment[] }
  | { readonly status: "unsupported"; readonly reasons: readonly string[] };

export interface QuickBuildPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly config: QuickBuildConfig;
  /** Kit-legal alternative preset for one that needs an add-on. */
  readonly alternative?: string;
}

export const quickBuildPresets = presetData.presets as readonly QuickBuildPreset[];

const SHORT_SCREW = "kit.no8-32-x-1-4in-star-drive-screws";
const LONG_SCREW = "kit.no8-32-x-3-8in-star-drive-screws";
const NUT = "kit.no8-32-keps-nuts";
const BASE = "kit.15x30-base-plates";
const MOTOR = "kit.v5-smart-motors";
const SHAFT = "kit.3in-shafts";
/** Tower standoffs that clear the drive motors under a mechanism motor. */
const TOWERS = ["kit.2in-standoffs", "kit.3in-standoffs"] as const;

/** Reasons a config cannot be built yet, or none. */
export function quickBuildProblems(config: QuickBuildConfig): readonly string[] {
  const reasons: string[] = [];
  if (config.schemaVersion !== 1) reasons.push(`Quick Build config version ${String(config.schemaVersion)} is not supported.`);
  if (config.drive.wheels !== 4) {
    reasons.push(`A ${config.drive.wheels}-wheel drive links the extra wheels with sprockets and chain (R11 allows at most 55 W of drive motors, so 4 motors), and sprockets and chain are not in the part library yet. Choose 4 wheels.`);
  }
  if (!(config.drive.wheel in quickBuildWheels)) reasons.push(`Unknown wheel ${String(config.drive.wheel)}.`);
  if (config.kit !== "276-7120") {
    reasons.push(`Quick Build's chassis is built on the 15x30 base plate and steel parts of the 276-7120 kit; the ${config.kit} kit has neither, and an aluminum C-channel chassis is not built yet. Choose the 276-7120 kit for Quick Build, or build by hand.`);
  }
  return reasons;
}

/**
 * Builds a whole robot from a Quick Build config. Pure and deterministic:
 * the same config always gives the same file. The robot faces +x.
 *
 * 1. Chassis: a base plate with four direct-drive wheel motors (Subsystem 2)
 *    at fixed holes, an electronics deck on 2 in standoffs over the rear
 *    half (Brain, radio, battery underneath), license plates on both ends.
 * 2. Mechanisms: each one is tried at mount holes in a fixed order (front
 *    zone first for front mechanisms) and the first spot with no physical
 *    problem is kept. A mechanism that fits nowhere is left out, and the
 *    result says so.
 * 3. Checks: only listed adjustments are made (shorter lift arm for SG3).
 *    Rule failures that remain are returned in the report, never hidden.
 */
export function quickBuild(config: QuickBuildConfig): QuickBuildResult {
  const reasons = quickBuildProblems(config);
  if (reasons.length > 0) return { status: "unsupported", reasons };
  const adjustments: QuickBuildAdjustment[] = [];
  let robot = buildChassis(config);

  const front: { kind: MechanismRequest["kind"]; params: Record<string, ParamValue>; label: string }[] = [];
  const rear: typeof front = [];
  switch (config.arm) {
    case "basic-arm-claw": front.push({ kind: "basic-arm", params: { endEffector: "claw", start: "vertical", tower: "kit.2in-standoffs", lengthHoles: 12 }, label: "Arm" }); break;
    case "intake": front.push({ kind: "intake", params: { rollers: 2, tower: "kit.2in-standoffs" }, label: "Intake" }); break;
    case "lift": front.push({ kind: "lift", params: { start: "vertical", upper_rad: 1.9, tower: "kit.2in-standoffs", lengthHoles: 20 }, label: "Lift" }); break;
    case "pneumatic-arm": front.push({ kind: "pneumatic-actuator", params: {}, label: "Pneumatic arm" }); break;
    case "elastic-arm": front.push({ kind: "elastic-actuator", params: { start: "vertical", upper_rad: Math.PI / 2, tower: "kit.2in-standoffs", rubberBands: 4 }, label: "Elastic striker" }); break;
    default: break;
  }
  const flipper = { kind: "flipper" as const, params: { start: "vertical", lengthHoles: 6, tower: "kit.2in-standoffs" } as Record<string, ParamValue>, label: "Flipper" };
  if (config.flipper === "front" || config.flipper === "dual") front.push({ ...flipper, label: "Front flipper" });
  if (config.flipper === "rear" || config.flipper === "dual") rear.push({ ...flipper, label: "Rear flipper" });
  if (config.base === "braced") front.push({ kind: "bumper-brace", params: { lengthHoles: 13, along: "+y" }, label: "Front brace" });

  const place = (entry: (typeof front)[number], direction: "+x" | "-x") => {
    const next = autoPlaceMechanism(robot, entry, direction);
    if (next !== null) {
      robot = next;
      return;
    }
    adjustments.push({ what: `Left out the ${entry.label.toLowerCase()}.`, why: "No mount spot on the chassis gives it room without overlapping other parts, breaking the 18 in starting size (R3), or using more parts than the kit has.", ruleId: "R3" });
  };
  front.forEach((entry) => place(entry, "+x"));
  rear.forEach((entry) => place(entry, "-x"));

  // Listed adjustment: shorten a lift that breaks SG3 at full travel, two holes at a time.
  let report = checkAssembly(robot);
  const lift = robot.mechanisms.find((mechanism) => mechanism.kind === "lift");
  while (lift !== undefined && report.issues.some((issue) => issue.source === "SG3" && issue.severity === "error")) {
    const current = robot.mechanisms.find((mechanism) => mechanism.id === lift.id)!;
    const length = (current.params.lengthHoles as number) - 2;
    if (length < 10) break;
    const without = { ...robot, ...stripMechanism(robot, lift.id) };
    robot = instantiateMechanism(without, { id: lift.id, kind: "lift", params: { ...current.params, lengthHoles: length }, mount: (current.mount as { holes: readonly HoleRef[] }).holes[0]!, label: current.label });
    adjustments.push({ what: `Shortened the lift arm to ${length} holes.`, why: "At full travel the robot was taller than the SG3 limit.", ruleId: "SG3" });
    report = checkAssembly(robot);
  }
  return { status: "built", assembly: robot, report, adjustments };
}

/** A mechanism to add automatically: its kind, parameters and label (the id is made from the label). */
export interface AutoMechanism {
  readonly kind: MechanismRequest["kind"];
  readonly params: Readonly<Record<string, ParamValue>>;
  readonly label: string;
}

/**
 * Adds a mechanism at the first mount spot that works, or returns null. Spots are tried in a fixed order
 * (see mountCandidates); towers fall back to the other kit standoff lengths. A spot is rejected if a new part
 * overlaps anything, or the check reports a physical problem, an R3 starting-size error or a kit shortage.
 */
export function autoPlaceMechanism(robot: RobotAssembly, entry: AutoMechanism, direction: "+x" | "-x"): RobotAssembly | null {
  const base = entry.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || entry.kind;
  const used = new Set(robot.mechanisms.map((mechanism) => mechanism.id));
  let id = base;
  for (let n = 2; used.has(id) || robot.instances.some((instance) => instance.id.startsWith(`${id}.`)); n += 1) id = `${base}-${n}`;
  const definition = findMechanismDefinition(entry.kind);
  const hasTower = definition.params.some((param) => param.name === "tower");
  const hasDirection = definition.params.some((param) => param.name === "direction");
  const towers = hasTower ? [entry.params.tower as string | undefined ?? definition.params.find((param) => param.name === "tower")!.default as string, ...TOWERS.filter((tower) => tower !== entry.params.tower)] : [undefined];
  for (const tower of [...new Set(towers)]) {
    const params = { ...entry.params, ...(hasDirection ? { direction } : {}), ...(tower === undefined ? {} : { tower }) };
    for (const mount of mountCandidates(robot, entry.kind, direction)) {
      let next: RobotAssembly;
      try {
        next = instantiateMechanism(robot, { id, kind: entry.kind, params, mount, label: entry.label });
      } catch {
        continue;
      }
      // Cheap first: any new part overlapping an existing one rules the spot out before the full check.
      if (newPartsOverlap(next, id)) continue;
      const report = checkAssembly(next);
      if (report.issues.some((issue) => issue.source === "physical" || issue.source === "R3" || (issue.source === "kit" && issue.severity === "error"))) continue;
      return next;
    }
  }
  return null;
}

/** True if a part of mechanism `id` overlaps any other part it is not shaft-linked to (same tolerance as checkAssembly). */
function newPartsOverlap(robot: RobotAssembly, id: string): boolean {
  const placed = placeAssembly(robot);
  const shaftPairs = new Set(robot.shafts.flatMap((link) => link.holes.map((ref) => [link.shaftInstance, ref.instance].sort().join("|"))));
  const tolerance = builderDefaults.interferenceTolerance_m;
  const fresh = placed.filter((item) => item.instance.mechanism === id);
  return fresh.some((a) => placed.some((b) => {
    if (a === b || (b.instance.mechanism === id && a.instance.id > b.instance.id)) return false;
    if (shaftPairs.has([a.instance.id, b.instance.id].sort().join("|"))) return false;
    return a.worldBoxes.some((p) => b.worldBoxes.some((q) =>
      Math.min(p.max.x, q.max.x) - Math.max(p.min.x, q.min.x) > tolerance &&
      Math.min(p.max.y, q.max.y) - Math.max(p.min.y, q.min.y) > tolerance &&
      Math.min(p.max.z, q.max.z) - Math.max(p.min.z, q.min.z) > tolerance));
  }));
}

function stripMechanism(robot: RobotAssembly, id: string): RobotAssembly {
  const gone = new Set(robot.instances.filter((instance) => instance.mechanism === id).map((instance) => instance.id));
  const touches = (refs: readonly HoleRef[]) => refs.some((ref) => gone.has(ref.instance));
  return {
    ...robot,
    instances: robot.instances.filter((instance) => !gone.has(instance.id)),
    fasteners: robot.fasteners.filter((fastener) => !touches(fastener.holes)),
    shafts: robot.shafts.filter((shaft) => !gone.has(shaft.shaftInstance) && !touches(shaft.holes)),
    joints: robot.joints.filter((joint) => !joint.moving.some((part) => gone.has(part))),
    mechanisms: robot.mechanisms.filter((mechanism) => mechanism.id !== id),
  };
}

/**
 * Mount holes to try, in a fixed order: on the base plate and the deck, holes
 * pointing up, nearest the end the mechanism faces first, then nearest the
 * centre line.
 */
function mountCandidates(robot: RobotAssembly, kind: MechanismRequest["kind"], direction: "+x" | "-x"): readonly HoleRef[] {
  const placed = placeAssembly(robot);
  // Quick Build chassis: the base plate and deck. Any other robot: every plate not part of a mechanism.
  const chassis = placed.filter((item) => item.instance.id === "base" || item.instance.id === "deck");
  const plates = chassis.length > 0 ? chassis : placed.filter((item) => item.definition?.family === "plate" && item.instance.mechanism === undefined);
  if (plates.length === 0) return [];
  const bounds = { minX: Math.min(...placed.map((item) => item.worldBoxes[0]!.min.x)), maxX: Math.max(...placed.map((item) => item.worldBoxes[0]!.max.x)) };
  const centreY = (Math.min(...plates.map((item) => item.worldBoxes[0]!.min.y)) + Math.max(...plates.map((item) => item.worldBoxes[0]!.max.y))) / 2;
  const candidates: { ref: HoleRef; at: Vector3 }[] = [];
  for (const item of plates) {
    for (const [hole, data] of item.worldHoles) {
      if (data.axis.z < 0.5) continue;
      candidates.push({ ref: { instance: item.instance.id, hole }, at: data.center });
    }
  }
  const endDistance = (at: Vector3) => (kind === "bumper-brace" || direction === "+x" ? bounds.maxX - at.x : at.x - bounds.minX);
  return candidates
    .sort((a, b) => endDistance(a.at) - endDistance(b.at) || Math.abs(a.at.y - centreY) - Math.abs(b.at.y - centreY) || a.at.z - b.at.z || a.ref.instance.localeCompare(b.ref.instance) || a.ref.hole.localeCompare(b.ref.hole))
    .map((candidate) => candidate.ref);
}

/** Chassis, drive and electronics for a config (no mechanisms). */
function buildChassis(config: QuickBuildConfig): RobotAssembly {
  const p = holePitch_m;
  const L = config.base === "compact" ? 22 : 30;
  const wheelPart = quickBuildWheels[config.drive.wheel];
  const geometry = (partId: string, cut?: number): PartGeometry => partGeometry(findPart(partId)!, cut);
  const instances: AssemblyInstance[] = [];
  const fasteners: Fastener[] = [];
  const shafts: ShaftLink[] = [];
  const draft = (): RobotAssembly => ({
    schemaVersion: 3,
    documentType: "evo-robot-assembly",
    id: `quickbuild.${config.drive.wheel}.${config.base}.${config.arm}.${config.flipper}`,
    name: "Quick Build robot",
    kit: config.kit,
    ruleset: "v5rc.override.v2.1",
    mode: "competition",
    instances: [...instances],
    fasteners: [...fasteners],
    shafts: [...shafts],
    joints: [],
    mechanisms: [],
    customParts: [],
    poses: [],
    extensions: { "evo.quickbuild": config },
  });
  const hole = (instance: string, id: string) => {
    const found = placeAssembly(draft()).find((item) => item.instance.id === instance)?.worldHoles.get(id);
    if (found === undefined) throw new Error(`quick build: ${instance}:${id} missing`);
    return found;
  };
  const mate = (id: string, partId: string, partHole: string, rotation: QuarterTurns, target: HoleRef, side: 1 | -1, extra: Partial<AssemblyInstance> = {}) =>
    instances.push({ id, partId, rotation, position_m: positionToMate(geometry(partId, extra.cutToHoles), partHole, rotation, hole(target.instance, target.hole), side), ...extra });
  const screw = (id: string, screwPartId: string, holes: Fastener["holes"], nut?: string) => fasteners.push({ id, screwPartId, holes, ...(nut === undefined ? {} : { nutPartId: nut }) });

  // Base height puts the motor output axle at the wheel radius above the ground (z = 0).
  const wheel = geometry(wheelPart);
  const radius = (wheel.boxes[0]!.max.z - wheel.boxes[0]!.min.z) / 2;
  const motorHeight = geometry(MOTOR).boxes[0]!.max.z;
  const t = geometry(BASE).holes[0]!.depth_m;
  instances.push({ id: "base", partId: BASE, rotation: [0, 0, 0], position_m: { x: 0, y: 0, z: radius - t - motorHeight / 2 }, ...(L < 30 ? { cutToHoles: L } : {}) });

  // Drive motors: +y side unturned (output +y), −y side half-turned (output −y).
  const drive: [string, number, number, QuarterTurns][] = [
    ["motor-rear-left", 2, 10, [0, 0, 0]], ["motor-front-left", L - 9, 10, [0, 0, 0]],
    ["motor-rear-right", 7, 4, [0, 0, 2]], ["motor-front-right", L - 4, 4, [0, 0, 2]],
  ];
  for (const [id, i, j, rotation] of drive) {
    mate(id, MOTOR, "m0", rotation, { instance: "base", hole: `p${i}-${j}` }, 1, { subsystem: 2 });
    screw(`screw-${id}`, SHORT_SCREW, [{ instance: "base", hole: `p${i}-${j}` }, { instance: id, hole: "m0" }]);
  }
  const insert = p / 2;
  const W = 15 * p;
  for (const [motorId, side] of [["motor-rear-left", 1], ["motor-front-left", 1], ["motor-rear-right", -1], ["motor-front-right", -1]] as const) {
    const out = hole(motorId, "out").center;
    const halfWidth = (wheel.boxes[0]!.max.y - wheel.boxes[0]!.min.y) / 2;
    const edge = side === 1 ? W - out.y : out.y;
    const wheelId = `wheel-${motorId.slice(6)}`;
    instances.push({ id: wheelId, partId: wheelPart, rotation: [0, 0, 0], position_m: { x: out.x, y: out.y + side * (edge + p / 4 + halfWidth), z: out.z } });
    instances.push({ id: `shaft-${wheelId}`, partId: SHAFT, rotation: [side === 1 ? 3 : 1, 0, 0], position_m: { x: out.x, y: out.y - side * insert, z: out.z } });
    shafts.push({ id: `axle-${wheelId}`, shaftInstance: `shaft-${wheelId}`, holes: [{ instance: motorId, hole: "out" }, { instance: wheelId, hole: "hub" }] });
  }

  // Electronics: battery on the base under a 5×15 deck on 2 in standoffs over the rear half.
  mate("battery", "kit.v5-robot-battery-li-ion-1100mah", "m0", [0, 0, 0], { instance: "base", hole: "p3-5" }, 1);
  screw("screw-battery", SHORT_SCREW, [{ instance: "base", hole: "p3-5" }, { instance: "battery", hole: "m0" }]);
  for (const [id, i, j] of [["standoff-deck-1", 2, 5], ["standoff-deck-2", 16, 9]] as const) {
    mate(id, "kit.2in-standoffs", "bottom", [0, 0, 0], { instance: "base", hole: `p${i}-${j}` }, 1);
    screw(`screw-${id}`, SHORT_SCREW, [{ instance: "base", hole: `p${i}-${j}` }, { instance: id, hole: "bottom" }]);
  }
  mate("deck", "kit.5x15-plate", "p0-0", [0, 0, 0], { instance: "standoff-deck-1", hole: "top" }, 1);
  screw("screw-deck-1", SHORT_SCREW, [{ instance: "deck", hole: "p0-0" }, { instance: "standoff-deck-1", hole: "top" }]);
  screw("screw-deck-2", SHORT_SCREW, [{ instance: "deck", hole: "p14-4" }, { instance: "standoff-deck-2", hole: "top" }]);
  mate("brain", "kit.v5-robot-brain", "m0", [0, 0, 1], { instance: "deck", hole: "p11-0" }, 1);
  screw("screw-brain", SHORT_SCREW, [{ instance: "deck", hole: "p11-0" }, { instance: "brain", hole: "m0" }]);
  mate("radio", "kit.v5-robot-radio", "m0", [0, 0, 1], { instance: "deck", hole: "p13-0" }, 1);
  screw("screw-radio", SHORT_SCREW, [{ instance: "deck", hole: "p13-0" }, { instance: "radio", hole: "m0" }]);

  // License plates on angles cut to 13 holes at both ends (R4).
  const ANGLE = "kit.2x2x20-steel-angles";
  mate("angle-rear", ANGLE, "w12-0", [0, 0, 3], { instance: "base", hole: "p0-1" }, 1, { cutToHoles: 13 });
  screw("screw-angle-rear-1", LONG_SCREW, [{ instance: "base", hole: "p0-1" }, { instance: "angle-rear", hole: "w12-0" }], NUT);
  screw("screw-angle-rear-2", LONG_SCREW, [{ instance: "base", hole: "p0-13" }, { instance: "angle-rear", hole: "w0-0" }], NUT);
  mate("angle-front", ANGLE, "w0-0", [0, 0, 1], { instance: "base", hole: `p${L - 1}-1` }, 1, { cutToHoles: 13 });
  screw("screw-angle-front-1", LONG_SCREW, [{ instance: "base", hole: `p${L - 1}-1` }, { instance: "angle-front", hole: "w0-0" }], NUT);
  screw("screw-angle-front-2", LONG_SCREW, [{ instance: "base", hole: `p${L - 1}-13` }, { instance: "angle-front", hole: "w12-0" }], NUT);
  const PLATE = "extra.license-plate";
  mate("plate-rear", PLATE, "m0", [0, 0, 1], { instance: "angle-rear", hole: "a11-0" }, -1);
  screw("screw-plate-rear-1", LONG_SCREW, [{ instance: "plate-rear", hole: "m0" }, { instance: "angle-rear", hole: "a11-0" }], NUT);
  screw("screw-plate-rear-2", LONG_SCREW, [{ instance: "plate-rear", hole: "m1" }, { instance: "angle-rear", hole: "a4-0" }], NUT);
  mate("plate-front", PLATE, "m0", [0, 0, 1], { instance: "angle-front", hole: "a4-0" }, -1);
  screw("screw-plate-front-1", LONG_SCREW, [{ instance: "plate-front", hole: "m0" }, { instance: "angle-front", hole: "a4-0" }], NUT);
  screw("screw-plate-front-2", LONG_SCREW, [{ instance: "plate-front", hole: "m1" }, { instance: "angle-front", hole: "a11-0" }], NUT);
  return draft();
}

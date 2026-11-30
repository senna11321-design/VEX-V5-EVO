import { migrateDocument, type MigrationTable, type VersionedDocument } from "../migrations.js";
import { loadPartDocument } from "../modeler/migrate.js";
import { PolygonExtrusionBackend } from "../modeler/mesh.js";
import { meshBounds, meshMassProperties } from "../modeler/mass.js";
import { illustrativeMaterials, resolveMaterial } from "../modeler/part.js";
import { activeFeatures, holeCentersOf } from "../modeler/features.js";
import type { PartDesign, PartGeometryBackend } from "../modeler/types.js";
import type { BatteryModel } from "../physics/motor.js";
import type { Vector3 } from "../physics/types.js";
import { applyJointState, type JointState, type RigidTransform } from "./joints.js";
import { findPart, partGeometry, type Box, type Hole, type PartDefinition, type PartGeometry } from "./library.js";

export const currentAssemblySchemaVersion = 3;

/** Kits a robot can be built from (product numbers). v2 robots were Classroom Super Kit robots. */
export const robotKits = ["276-7120", "276-7130", "276-7140"] as const;
export type RobotKit = (typeof robotKits)[number];

export const mechanismKinds = ["basic-arm", "flipper", "lift", "pneumatic-actuator", "elastic-actuator", "intake", "bumper-brace"] as const;
export type MechanismKind = (typeof mechanismKinds)[number];

/** Quarter turns about X, then Y, then Z (intrinsic, right-hand rule), each 0–3. */
export type QuarterTurns = readonly [number, number, number];

export interface AssemblyInstance {
  readonly id: string;
  /** Library part id, or `custom:<customPartId>` for a Part Lab part. */
  readonly partId: string;
  readonly position_m: Vector3;
  readonly rotation: QuarterTurns;
  readonly cutToHoles?: number;
  /** V5RC R1 subsystem, required for motors (R11). */
  readonly subsystem?: 1 | 2 | 3;
  readonly label?: string;
  /** Id of the mechanism that generated this instance, if any. */
  readonly mechanism?: string;
}

export interface HoleRef {
  readonly instance: string;
  readonly hole: string;
}

/** A screw through holes listed from the head side; ends in a nut or a threaded socket. */
export interface Fastener {
  readonly id: string;
  readonly screwPartId: string;
  readonly holes: readonly HoleRef[];
  readonly nutPartId?: string;
}

/** A shaft instance passing through holes and sockets on other parts. */
export interface ShaftLink {
  readonly id: string;
  readonly shaftInstance: string;
  readonly holes: readonly HoleRef[];
}

export interface Pose {
  readonly id: string;
  readonly name: string;
  readonly overrides: readonly { readonly instance: string; readonly position_m: Vector3; readonly rotation: QuarterTurns }[];
}

/**
 * A movable connection. `moving` instances turn about (revolute) or slide
 * along (linear) `axis` through `origin_m`, between `limits` (rad or m).
 * Position 0 is the instance positions as stored.
 */
export interface Joint {
  readonly id: string;
  readonly kind: "revolute" | "linear";
  readonly moving: readonly string[];
  /** Shaft link a revolute joint turns on, or the instance a linear joint slides along. */
  readonly on: { readonly shaft: string } | { readonly track: string };
  /** Unit axis in the assembly frame. */
  readonly axis: Vector3;
  readonly origin_m: Vector3;
  readonly limits: readonly [number, number];
  /** Motor instance and output-to-joint ratio (joint turns per motor turn), or a pneumatic cylinder instance. */
  readonly drive?: { readonly motor: string; readonly ratio: number } | { readonly cylinder: string };
}

/** A sub-assembly generated from `data/mechanisms/<kind>.json`. Its parts carry `mechanism: id`. */
export interface MechanismInstance {
  readonly id: string;
  readonly kind: MechanismKind;
  /** Definition id and version, e.g. `evo.mech.basic-arm@1`. */
  readonly definition: string;
  readonly params: Readonly<Record<string, number | string | boolean>>;
  readonly mount: { readonly holes: readonly HoleRef[] } | { readonly shaft: string };
  readonly label?: string;
}

/** Editable team details. Never used as an id. */
export interface TeamInfo {
  readonly number?: string;
  readonly name?: string;
  readonly plateText?: string;
}

export interface RobotAssembly {
  readonly schemaVersion: 3;
  readonly documentType: "evo-robot-assembly";
  /** Immutable. */
  readonly id: string;
  /** Editable robot name. */
  readonly name: string;
  readonly team?: TeamInfo;
  readonly kit: RobotKit;
  readonly ruleset: "v5rc.override.v2.1";
  /** competition: rule failures are errors; practice: rule failures are warnings. */
  readonly mode: "competition" | "practice";
  readonly instances: readonly AssemblyInstance[];
  readonly fasteners: readonly Fastener[];
  readonly shafts: readonly ShaftLink[];
  readonly joints: readonly Joint[];
  readonly mechanisms: readonly MechanismInstance[];
  readonly customParts: readonly { readonly id: string; readonly design: PartDesign }[];
  readonly poses: readonly Pose[];
  readonly battery?: BatteryModel;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

/** Version 2 robot document (Step 4 builder format). */
export type RobotAssemblyV2 = Omit<RobotAssembly, "schemaVersion" | "kit" | "team" | "joints" | "mechanisms"> & { readonly schemaVersion: 2 };

/** Version 1 robot document (Step 0 format). */
export interface RobotDocumentV1 {
  readonly schemaVersion: 1;
  readonly id: string;
  /** v1 vectors are `[x, y, z]` arrays (docs/schemas/formats.schema.json `vector3`). */
  readonly partInstances: readonly { readonly instanceId: string; readonly partDefinitionId: string; readonly transform: { readonly position_m: readonly [number, number, number]; readonly rotation_xyz_rad: readonly [number, number, number] } }[];
  readonly connections: readonly unknown[];
  readonly motors: readonly unknown[];
  readonly battery: BatteryModel;
}

const QUARTER = Math.PI / 2;

/**
 * v1 → v2: part instances keep their transforms (rotations must be multiples
 * of 90°). v1 connections did not reference holes, so they are kept under
 * `extensions["evo.v1"]` and the checker reports the parts as unfastened.
 */
export function migrateRobotV1ToV2(document: RobotDocumentV1): RobotAssemblyV2 {
  const toTurns = (radians: number, label: string): number => {
    const turns = radians / QUARTER;
    if (Math.abs(turns - Math.round(turns)) > 1e-9) throw new RangeError(`${label} is not a multiple of 90°; the builder places parts on a 90° grid`);
    return ((Math.round(turns) % 4) + 4) % 4;
  };
  return {
    schemaVersion: 2,
    documentType: "evo-robot-assembly",
    id: document.id,
    name: document.id,
    ruleset: "v5rc.override.v2.1",
    mode: "competition",
    instances: document.partInstances.map((instance) => ({
      id: instance.instanceId,
      partId: instance.partDefinitionId,
      position_m: { x: instance.transform.position_m[0], y: instance.transform.position_m[1], z: instance.transform.position_m[2] },
      rotation: [
        toTurns(instance.transform.rotation_xyz_rad[0], `${instance.instanceId} rotation x`),
        toTurns(instance.transform.rotation_xyz_rad[1], `${instance.instanceId} rotation y`),
        toTurns(instance.transform.rotation_xyz_rad[2], `${instance.instanceId} rotation z`),
      ],
    })),
    fasteners: [],
    shafts: [],
    customParts: [],
    poses: [],
    battery: document.battery,
    extensions: { "evo.v1": { connections: document.connections, motors: document.motors } },
  };
}

/** v2 → v3: Classroom Super Kit (276-7120), no joints or mechanisms; everything else unchanged. */
export function migrateRobotV2ToV3(document: RobotAssemblyV2): RobotAssembly {
  return { ...document, schemaVersion: 3, kit: "276-7120", joints: [], mechanisms: [] };
}

const robotMigrations: MigrationTable = {
  1: (document) => migrateRobotV1ToV2(document as unknown as RobotDocumentV1) as unknown as VersionedDocument,
  2: (document) => migrateRobotV2ToV3(document as unknown as RobotAssemblyV2) as unknown as VersionedDocument,
};

/** Upgrades and validates a robot document from any supported version. */
export function loadRobotAssembly(input: unknown): RobotAssembly {
  const assembly = migrateDocument(input, currentAssemblySchemaVersion, robotMigrations) as unknown as RobotAssembly;
  validateRobotAssembly(assembly);
  return assembly;
}

/** Structural validation (ids, references, turns). Buildability is in `checkAssembly`. */
export function validateRobotAssembly(assembly: RobotAssembly): void {
  if (assembly.schemaVersion !== currentAssemblySchemaVersion || assembly.documentType !== "evo-robot-assembly") {
    throw new RangeError("unsupported robot document; open it with loadRobotAssembly to upgrade older files");
  }
  const ids = new Set<string>();
  if (!(robotKits as readonly string[]).includes(assembly.kit)) throw new RangeError(`unknown kit ${String(assembly.kit)}; choose one of ${robotKits.join(", ")}`);
  for (const item of [...assembly.instances, ...assembly.fasteners, ...assembly.shafts, ...assembly.joints, ...assembly.mechanisms, ...assembly.customParts, ...assembly.poses]) {
    if (!item.id.trim()) throw new RangeError("every instance, fastener, shaft, joint, mechanism, custom part, and pose needs an id");
    if (ids.has(item.id)) throw new RangeError(`the id ${item.id} is used twice; rename one`);
    ids.add(item.id);
  }
  const instanceIds = new Set(assembly.instances.map((instance) => instance.id));
  for (const instance of assembly.instances) {
    if (instance.rotation.length !== 3 || instance.rotation.some((turn) => !Number.isInteger(turn) || turn < 0 || turn > 3)) {
      throw new RangeError(`${instance.id} rotation must be three quarter-turn counts from 0 to 3`);
    }
    for (const component of [instance.position_m.x, instance.position_m.y, instance.position_m.z]) {
      if (!Number.isFinite(component)) throw new RangeError(`${instance.id} needs a finite position`);
    }
  }
  for (const ref of [...assembly.fasteners.flatMap((fastener) => fastener.holes), ...assembly.shafts.flatMap((shaft) => shaft.holes)]) {
    if (!instanceIds.has(ref.instance)) throw new RangeError(`a fastener or shaft refers to missing part ${ref.instance}`);
  }
  for (const shaft of assembly.shafts) {
    if (!instanceIds.has(shaft.shaftInstance)) throw new RangeError(`shaft link ${shaft.id} refers to missing shaft ${shaft.shaftInstance}`);
  }
  validateJointsAndMechanisms(assembly, instanceIds);
  for (const custom of assembly.customParts) loadPartDocument(custom.design);
}

function validateJointsAndMechanisms(assembly: RobotAssembly, instanceIds: ReadonlySet<string>): void {
  const shaftIds = new Set(assembly.shafts.map((shaft) => shaft.id));
  const mechanismIds = new Set(assembly.mechanisms.map((mechanism) => mechanism.id));
  const movedBy = new Map<string, string>();
  for (const joint of assembly.joints) {
    if (joint.moving.length === 0) throw new RangeError(`joint ${joint.id} moves no parts; add at least one`);
    for (const id of joint.moving) {
      if (!instanceIds.has(id)) throw new RangeError(`joint ${joint.id} moves missing part ${id}`);
      const other = movedBy.get(id);
      if (other !== undefined) throw new RangeError(`${id} is moved directly by joints ${other} and ${joint.id}; a part belongs to one joint (nest joints through their parts instead)`);
      movedBy.set(id, joint.id);
    }
    if ("shaft" in joint.on && !shaftIds.has(joint.on.shaft)) throw new RangeError(`joint ${joint.id} turns on missing shaft link ${joint.on.shaft}`);
    if ("track" in joint.on && !instanceIds.has(joint.on.track)) throw new RangeError(`joint ${joint.id} slides on missing part ${joint.on.track}`);
    if ("track" in joint.on && joint.moving.includes(joint.on.track)) throw new RangeError(`joint ${joint.id} cannot slide on a part it moves`);
    const length = Math.hypot(joint.axis.x, joint.axis.y, joint.axis.z);
    if (!Number.isFinite(length) || Math.abs(length - 1) > 1e-6) throw new RangeError(`joint ${joint.id} axis must be a unit vector`);
    const [low, high] = joint.limits;
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) throw new RangeError(`joint ${joint.id} limits must be [lower, upper] with lower ≤ upper`);
    if (!(low <= 0 && high >= 0)) throw new RangeError(`joint ${joint.id} limits must include 0 (the stored position)`);
    if (joint.drive !== undefined) {
      const driver = "motor" in joint.drive ? joint.drive.motor : joint.drive.cylinder;
      if (!instanceIds.has(driver)) throw new RangeError(`joint ${joint.id} is driven by missing part ${driver}`);
      if ("ratio" in joint.drive && (!Number.isFinite(joint.drive.ratio) || joint.drive.ratio === 0)) throw new RangeError(`joint ${joint.id} drive ratio must be a non-zero number`);
    }
  }
  for (const instance of assembly.instances) {
    if (instance.mechanism !== undefined && !mechanismIds.has(instance.mechanism)) throw new RangeError(`${instance.id} belongs to missing mechanism ${instance.mechanism}`);
  }
  for (const mechanism of assembly.mechanisms) {
    if (!(mechanismKinds as readonly string[]).includes(mechanism.kind)) throw new RangeError(`mechanism ${mechanism.id} has unknown kind ${mechanism.kind}`);
    if ("shaft" in mechanism.mount && !shaftIds.has(mechanism.mount.shaft)) throw new RangeError(`mechanism ${mechanism.id} mounts on missing shaft link ${mechanism.mount.shaft}`);
    if ("holes" in mechanism.mount) {
      for (const ref of mechanism.mount.holes) if (!instanceIds.has(ref.instance)) throw new RangeError(`mechanism ${mechanism.id} mounts on missing part ${ref.instance}`);
    }
  }
  // A joint's moving parts must not include a part that (through another joint) moves its own pivot: no cycles.
  const jointOfPart = movedBy;
  for (const joint of assembly.joints) {
    const seen = new Set<string>([joint.id]);
    let pivot: string | undefined = "track" in joint.on ? joint.on.track : assembly.shafts.find((shaft) => shaft.id === (joint.on as { shaft: string }).shaft)?.shaftInstance;
    while (pivot !== undefined) {
      const parent = jointOfPart.get(pivot);
      if (parent === undefined) break;
      if (seen.has(parent)) throw new RangeError(`joints ${[...seen].join(", ")} form a loop; each joint must hang off a part that does not move with it`);
      seen.add(parent);
      const parentJoint = assembly.joints.find((candidate) => candidate.id === parent)!;
      pivot = "track" in parentJoint.on ? parentJoint.on.track : assembly.shafts.find((shaft) => shaft.id === (parentJoint.on as { shaft: string }).shaft)?.shaftInstance;
    }
  }
}

export function emptyAssembly(id = "user.robot", name = "New robot"): RobotAssembly {
  return { schemaVersion: 3, documentType: "evo-robot-assembly", id, name, kit: "276-7120", ruleset: "v5rc.override.v2.1", mode: "competition", instances: [], fasteners: [], shafts: [], joints: [], mechanisms: [], customParts: [], poses: [] };
}

// ---------- Transforms ----------

type Matrix = readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];

const multiply = (a: Matrix, b: Matrix): Matrix => [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[i]![0]! * b[0]![j]! + a[i]![1]! * b[1]![j]! + a[i]![2]! * b[2]![j]!)) as unknown as Matrix;

/** Exact integer rotation matrices for quarter turns (cos/sin ∈ {−1, 0, 1}). */
function quarter(axis: 0 | 1 | 2, turns: number): Matrix {
  const c = [1, 0, -1, 0][turns]!;
  const s = [0, 1, 0, -1][turns]!;
  if (axis === 0) return [[1, 0, 0], [0, c, -s], [0, s, c]];
  if (axis === 1) return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

/** Intrinsic X-then-Y-then-Z (docs/CONVENTIONS.md): R = Rx · Ry · Rz. */
export function rotationMatrix(turns: QuarterTurns): Matrix {
  return multiply(multiply(quarter(0, turns[0]), quarter(1, turns[1])), quarter(2, turns[2]));
}

export function rotate(m: Matrix, p: Vector3): Vector3 {
  return { x: m[0][0] * p.x + m[0][1] * p.y + m[0][2] * p.z, y: m[1][0] * p.x + m[1][1] * p.y + m[1][2] * p.z, z: m[2][0] * p.x + m[2][1] * p.y + m[2][2] * p.z };
}

const add = (a: Vector3, b: Vector3): Vector3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

/** Geometry of one placed instance, in world coordinates. */
export interface PlacedInstance {
  readonly instance: AssemblyInstance;
  readonly definition: PartDefinition | null;
  readonly custom: PartDesign | null;
  readonly name: string;
  readonly geometry: PartGeometry;
  readonly worldBoxes: readonly Box[];
  readonly worldHoles: ReadonlyMap<string, Hole>;
  /** Centre of mass in world coordinates (volume-weighted box centroid for library parts). */
  readonly centerOfMass_m: Vector3;
  /** Rigid motion applied on top of position and rotation by joints (absent at the stored position). */
  readonly jointMotion?: RigidTransform;
}

export function placeBox(box: Box, m: Matrix, position: Vector3): Box {
  const a = add(rotate(m, box.min), position);
  const b = add(rotate(m, box.max), position);
  return { min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) }, max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) } };
}

/**
 * Geometry for a Part Lab part: its mesh bounding box, and round holes from
 * hole and hole-pattern features (axis +Z).
 *
 * APPROXIMATION: A custom part is represented by its bounding box for size
 * and interference checks (Description); Part Lab parts are prismatic, so the
 * box is exact in thickness and conservative in plan (Reason). Interference
 * with material inside cut-outs may be over-reported (Impact).
 */
export function customPartGeometry(design: PartDesign, backend: PartGeometryBackend): PartGeometry {
  const mesh = backend.buildMesh(design);
  const material = resolveMaterial(design, illustrativeMaterials.find((entry) => entry.id === design.materialId) ?? illustrativeMaterials[0]!);
  const properties = meshMassProperties(mesh, material.density_kg_m3);
  const bounds = meshBounds(mesh);
  const holes: Hole[] = [];
  for (const feature of activeFeatures(design)) {
    const depth = bounds.max.z - bounds.min.z;
    if (feature.type === "hole") holes.push({ id: feature.id, center: { x: feature.x_m, y: feature.y_m, z: depth / 2 }, axis: { x: 0, y: 0, z: 1 }, depth_m: depth, kind: "round" });
    if (feature.type === "holePattern") {
      holeCentersOf(feature).forEach((center, index) => holes.push({ id: `${feature.id}.${index}`, center: { x: center.x, y: center.y, z: depth / 2 }, axis: { x: 0, y: 0, z: 1 }, depth_m: depth, kind: "round" }));
    }
  }
  return {
    boxes: [{ min: bounds.min, max: bounds.max }],
    holes,
    mass_kg: properties.mass_kg,
    unverified: material.calibrationStatus === "illustrative" ? ["material density"] : [],
    massStatus: "derived",
  };
}

/**
 * Places every instance of an assembly, optionally in a declared pose and at
 * a joint state (positions by joint id; missing joints at 0). Pose overrides
 * apply first, then joints.
 */
export function placeAssembly(assembly: RobotAssembly, poseId?: string, backend: PartGeometryBackend = new PolygonExtrusionBackend(), jointState: JointState = {}): readonly PlacedInstance[] {
  return applyJointState(assembly, placeStored(assembly, poseId, backend), jointState);
}

function placeStored(assembly: RobotAssembly, poseId: string | undefined, backend: PartGeometryBackend): readonly PlacedInstance[] {
  const pose = poseId === undefined ? undefined : assembly.poses.find((candidate) => candidate.id === poseId);
  if (poseId !== undefined && pose === undefined) throw new RangeError(`pose ${poseId} does not exist`);
  const customs = new Map(assembly.customParts.map((custom) => [custom.id, custom.design]));
  return assembly.instances.map((base) => {
    const override = pose?.overrides.find((entry) => entry.instance === base.id);
    const instance = override === undefined ? base : { ...base, position_m: override.position_m, rotation: override.rotation };
    let definition: PartDefinition | null = null;
    let custom: PartDesign | null = null;
    let geometry: PartGeometry;
    if (instance.partId.startsWith("custom:")) {
      custom = customs.get(instance.partId.slice("custom:".length)) ?? null;
      if (custom === null) throw new RangeError(`${instance.id} uses missing custom part ${instance.partId}`);
      geometry = customPartGeometry(custom, backend);
    } else {
      definition = findPart(instance.partId) ?? null;
      if (definition === null) throw new RangeError(`${instance.id} uses unknown part ${instance.partId}; pick a part from the library`);
      geometry = partGeometry(definition, instance.cutToHoles);
    }
    const m = rotationMatrix(instance.rotation);
    const worldBoxes = geometry.boxes.map((box) => placeBox(box, m, instance.position_m));
    const worldHoles = new Map(geometry.holes.map((hole) => [hole.id, { ...hole, center: add(rotate(m, hole.center), instance.position_m), axis: rotate(m, hole.axis) }]));
    let volume = 0;
    let cx = 0, cy = 0, cz = 0;
    for (const box of worldBoxes) {
      const boxVolume = (box.max.x - box.min.x) * (box.max.y - box.min.y) * (box.max.z - box.min.z);
      volume += boxVolume;
      cx += boxVolume * (box.min.x + box.max.x) / 2;
      cy += boxVolume * (box.min.y + box.max.y) / 2;
      cz += boxVolume * (box.min.z + box.max.z) / 2;
    }
    return {
      instance,
      definition,
      custom,
      name: definition?.name ?? custom?.name ?? instance.partId,
      geometry,
      worldBoxes,
      worldHoles,
      centerOfMass_m: volume > 0 ? { x: cx / volume, y: cy / volume, z: cz / volume } : instance.position_m,
    };
  });
}

/**
 * Position for `child` (with `rotation`) so that its hole `childHole` sits on
 * the axis of the world hole `target`, stacked on the side given by `side`
 * (+1 along the target axis, −1 against it). Faces touch: the centre offset is
 * half of each hole's depth.
 */
export function positionToMate(child: PartGeometry, childHole: string, rotation: QuarterTurns, target: Hole, side: 1 | -1): Vector3 {
  const hole = child.holes.find((candidate) => candidate.id === childHole);
  if (hole === undefined) throw new RangeError(`hole ${childHole} does not exist on this part`);
  const m = rotationMatrix(rotation);
  const local = rotate(m, hole.center);
  const offset = side * (target.depth_m / 2 + hole.depth_m / 2);
  const desired = add(target.center, { x: target.axis.x * offset, y: target.axis.y * offset, z: target.axis.z * offset });
  return { x: desired.x - local.x, y: desired.y - local.y, z: desired.z - local.z };
}

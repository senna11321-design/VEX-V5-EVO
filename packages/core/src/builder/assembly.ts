import { migrateDocument, type MigrationTable, type VersionedDocument } from "../migrations.js";
import { loadPartDocument } from "../modeler/migrate.js";
import { PolygonExtrusionBackend } from "../modeler/mesh.js";
import { meshBounds, meshMassProperties } from "../modeler/mass.js";
import { illustrativeMaterials, resolveMaterial } from "../modeler/part.js";
import { activeFeatures, holeCentersOf } from "../modeler/features.js";
import type { PartDesign, PartGeometryBackend } from "../modeler/types.js";
import type { BatteryModel } from "../physics/motor.js";
import type { Vector3 } from "../physics/types.js";
import { findPart, partGeometry, type Box, type Hole, type PartDefinition, type PartGeometry } from "./library.js";

export const currentAssemblySchemaVersion = 2;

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

export interface RobotAssembly {
  readonly schemaVersion: 2;
  readonly documentType: "evo-robot-assembly";
  readonly id: string;
  readonly name: string;
  readonly ruleset: "v5rc.override.v2.1";
  /** competition: rule failures are errors; practice: rule failures are warnings. */
  readonly mode: "competition" | "practice";
  readonly instances: readonly AssemblyInstance[];
  readonly fasteners: readonly Fastener[];
  readonly shafts: readonly ShaftLink[];
  readonly customParts: readonly { readonly id: string; readonly design: PartDesign }[];
  readonly poses: readonly Pose[];
  readonly battery?: BatteryModel;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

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
export function migrateRobotV1ToV2(document: RobotDocumentV1): RobotAssembly {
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

const robotMigrations: MigrationTable = {
  1: (document) => migrateRobotV1ToV2(document as unknown as RobotDocumentV1) as unknown as VersionedDocument,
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
  for (const item of [...assembly.instances, ...assembly.fasteners, ...assembly.shafts, ...assembly.customParts, ...assembly.poses]) {
    if (!item.id.trim()) throw new RangeError("every instance, fastener, shaft, custom part, and pose needs an id");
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
  for (const custom of assembly.customParts) loadPartDocument(custom.design);
}

export function emptyAssembly(id = "user.robot", name = "New robot"): RobotAssembly {
  return { schemaVersion: 2, documentType: "evo-robot-assembly", id, name, ruleset: "v5rc.override.v2.1", mode: "competition", instances: [], fasteners: [], shafts: [], customParts: [], poses: [] };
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

/** Places every instance of an assembly, optionally in a declared pose. */
export function placeAssembly(assembly: RobotAssembly, poseId?: string, backend: PartGeometryBackend = new PolygonExtrusionBackend()): readonly PlacedInstance[] {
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

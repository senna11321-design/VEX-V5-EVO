import { assertPositive } from "../physics/types.js";
import halfInchPatternData from "../../data/vex-half-inch-hole-pattern.json";
import materialData from "../../data/materials-illustrative.json";
import defaults from "../../data/modeler-defaults.json";
import { evaluatePart } from "./features.js";
import { meshBounds, meshMassProperties } from "./mass.js";
import { distanceToLoops, insideRegion, rectangleSketch, SketchError, validateSketch } from "./sketch.js";
import type {
  FeatureDepth,
  HolePatternFeature,
  MaterialProfile,
  PartDesign,
  PartGeometryBackend,
  PartMassProperties,
} from "./types.js";
import type { PhysicsPartDescriptor } from "../physics/types.js";

export const vexHalfInchPitch_m = halfInchPatternData.pitch_m;

export const illustrativeMaterials = materialData as readonly MaterialProfile[];
export const modelerDefaults = defaults;
export const currentPartSchemaVersion = 3;

export const throughDepth: FeatureDepth = { kind: "through" };

export function createDefaultPartDesign(): PartDesign {
  const plate = defaults.defaultPlate;
  return {
    schemaVersion: 3,
    documentType: "evo-parametric-part",
    id: plate.id,
    name: plate.name,
    materialId: plate.materialId,
    manufacturing: "3d-print",
    sketches: [rectangleSketch("sketch-1", "Base sketch", plate.width_m, plate.height_m)],
    features: [{ id: "extrude-1", name: "Extrude", type: "extrude", sketchId: "sketch-1", depth_m: plate.thickness_m }],
    extensions: {},
  };
}

/** Throws a RangeError naming the problem and how to fix it. */
export function validatePartDesign(design: PartDesign): void {
  if (design.schemaVersion !== currentPartSchemaVersion || design.documentType !== "evo-parametric-part") {
    throw new RangeError("unsupported part document format; open it with loadPartDocument to upgrade older files");
  }
  if (!design.id.trim() || !design.name.trim() || !design.materialId.trim()) {
    throw new RangeError("part id, name, and materialId must not be empty");
  }
  if (design.manufacturing !== "3d-print" && design.manufacturing !== "sheet-plastic") {
    throw new RangeError('manufacturing must be "3d-print" or "sheet-plastic"');
  }
  for (const [key, value] of Object.entries(design.materialOverrides ?? {})) {
    assertPositive(value, `materialOverrides.${key}`);
  }
  const ids = new Set<string>();
  for (const item of [...design.sketches, ...design.features]) {
    if (!item.id.trim()) throw new RangeError("every sketch and feature needs an id");
    if (ids.has(item.id)) throw new RangeError(`the id ${item.id} is used twice; rename one sketch or feature`);
    ids.add(item.id);
  }
  for (const sketch of design.sketches) validateSketch(sketch);
  for (const feature of design.features) {
    if (!feature.name.trim()) throw new RangeError(`feature ${feature.id} needs a name`);
    switch (feature.type) {
      case "extrude":
        assertPositive(feature.depth_m, `${feature.name} depth_m`);
        break;
      case "cut":
        validateDepth(feature.depth, feature.name);
        break;
      case "hole":
        assertPositive(feature.diameter_m, `${feature.name} diameter_m`);
        if (!Number.isFinite(feature.x_m) || !Number.isFinite(feature.y_m)) throw new RangeError(`${feature.name} needs a finite position`);
        validateDepth(feature.depth, feature.name);
        break;
      case "holePattern":
        validateHolePattern(feature);
        break;
      case "fillet":
        assertPositive(feature.radius_m, `${feature.name} radius_m`);
        if (feature.points.length === 0) throw new RangeError(`${feature.name} needs at least one corner point`);
        break;
    }
  }
  const evaluated = evaluatePart(design);
  const holes = evaluated.operations.flatMap((operation) => operation.circles.map((circle) => ({ ...circle, featureId: operation.featureId })));
  holes.forEach((hole, index) => {
    if (!insideRegion(hole.center, evaluated.footprint) || distanceToLoops(hole.center, evaluated.footprint) < hole.radius_m) {
      throw new SketchError(`hole in ${hole.featureId} extends outside the part; move it inward or make it smaller`);
    }
    for (const other of holes.slice(index + 1)) {
      if (Math.hypot(hole.center.x - other.center.x, hole.center.y - other.center.y) < hole.radius_m + other.radius_m) {
        throw new SketchError(`a hole in ${hole.featureId} overlaps a hole in ${other.featureId}; change the pitch, offset, or diameter`);
      }
    }
  });
}

function validateDepth(depth: FeatureDepth, name: string): void {
  if (depth.kind === "blind") assertPositive(depth.depth_m, `${name} depth_m`);
  else if (depth.kind !== "through") throw new RangeError(`${name} depth must be "through" or "blind"`);
}

function validateHolePattern(feature: HolePatternFeature): void {
  for (const [name, value] of [["columns", feature.columns], ["rows", feature.rows]] as const) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 100) {
      throw new RangeError(`${feature.name} ${name} must be an integer between 1 and 100`);
    }
  }
  assertPositive(feature.pitchX_m, `${feature.name} pitchX_m`);
  assertPositive(feature.pitchY_m, `${feature.name} pitchY_m`);
  assertPositive(feature.holeDiameter_m, `${feature.name} holeDiameter_m`);
  if (!Number.isFinite(feature.offsetX_m) || !Number.isFinite(feature.offsetY_m)) {
    throw new RangeError(`${feature.name} offsets must be finite`);
  }
  validateDepth(feature.depth, feature.name);
}

export function makeVexHalfInchPattern(
  id: string,
  columns: number,
  rows: number,
  holeDiameter_m: number,
): HolePatternFeature {
  return {
    id,
    name: "VEX 0.5 in pitch hole pattern",
    type: "holePattern",
    columns,
    rows,
    pitchX_m: vexHalfInchPitch_m,
    pitchY_m: vexHalfInchPitch_m,
    holeDiameter_m,
    offsetX_m: 0,
    offsetY_m: 0,
    depth: throughDepth,
  };
}

/** Uniform-density mass properties from the backend's closed mesh. */
export function calculatePartMassProperties(
  design: PartDesign,
  material: MaterialProfile,
  backend: PartGeometryBackend,
): PartMassProperties {
  const resolved = resolveMaterial(design, material);
  return meshMassProperties(backend.buildMesh(design), resolved.density_kg_m3);
}

/** Converts model measurements to the kernel-neutral descriptor consumed by physics. */
export function toPhysicsPartDescriptor(
  design: PartDesign,
  material: MaterialProfile,
  backend: PartGeometryBackend,
): PhysicsPartDescriptor {
  const mesh = backend.buildMesh(design);
  const properties = meshMassProperties(mesh, resolveMaterial(design, material).density_kg_m3);
  const { min, max } = meshBounds(mesh);
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  return {
    id: design.id,
    mass_kg: properties.mass_kg,
    dimensions_m: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
    centerOfMassOffset_m: {
      x: properties.centerOfMass_m.x - center.x,
      y: properties.centerOfMass_m.y - center.y,
      z: properties.centerOfMass_m.z - center.z,
    },
  };
}

export function resolveMaterial(
  design: PartDesign,
  material: MaterialProfile,
): MaterialProfile {
  const resolved = { ...material, ...design.materialOverrides };
  for (const key of [
    "density_kg_m3",
    "yieldStrength_Pa",
    "ultimateTensileStrength_Pa",
    "ultimateShearStrength_Pa",
  ] as const) {
    assertPositive(resolved[key], `material.${key}`);
  }
  return resolved;
}

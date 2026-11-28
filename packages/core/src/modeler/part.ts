import { assertPositive } from "../physics/types.js";
import halfInchPatternData from "../../data/vex-half-inch-hole-pattern.json";
import materialData from "../../data/materials-illustrative.json";
import defaults from "../../data/modeler-defaults.json";
import type {
  HolePatternFeature,
  MaterialProfile,
  PartDesign,
  PartMassProperties,
  PartPrintabilityReport,
} from "./types.js";
import type { PhysicsPartDescriptor } from "../physics/types.js";

export const vexHalfInchPitch_m = halfInchPatternData.pitch_m;

export const illustrativeMaterials = materialData as readonly MaterialProfile[];
export const modelerDefaults = defaults;

export function createDefaultPartDesign(): PartDesign {
  return {
    schemaVersion: 1,
    documentType: "evo-parametric-part",
    id: defaults.defaultPlate.id,
    name: defaults.defaultPlate.name,
    materialId: defaults.defaultPlate.materialId,
    sketch: { profile: "rectangle", width_m: defaults.defaultPlate.width_m, height_m: defaults.defaultPlate.height_m },
    extrusion: { thickness_m: defaults.defaultPlate.thickness_m },
    holePatterns: [],
    extensions: {},
  };
}

export function validatePartDesign(design: PartDesign): void {
  if (design.schemaVersion !== 1 || design.documentType !== "evo-parametric-part") {
    throw new RangeError("unsupported part document format");
  }
  if (!design.id.trim() || !design.name.trim() || !design.materialId.trim()) {
    throw new RangeError("part id, name, and materialId must not be empty");
  }
  for (const [key, value] of Object.entries(design.materialOverrides ?? {})) {
    assertPositive(value, `materialOverrides.${key}`);
  }
  assertPositive(design.sketch.width_m, "sketch.width_m");
  assertPositive(design.sketch.height_m, "sketch.height_m");
  assertPositive(design.extrusion.thickness_m, "extrusion.thickness_m");
  const allCenters: { x_m: number; y_m: number; radius_m: number }[] = [];
  for (const feature of design.holePatterns) {
    validateHolePattern(design, feature);
    const radius_m = feature.holeDiameter_m / 2;
    for (const center of holeCenters(feature)) {
      if (
        Math.abs(center.x_m) + radius_m > design.sketch.width_m / 2 ||
        Math.abs(center.y_m) + radius_m > design.sketch.height_m / 2
      ) {
        throw new RangeError(`hole pattern ${feature.id} extends outside its sketch`);
      }
      if (
        allCenters.some(
          (other) =>
            Math.hypot(center.x_m - other.x_m, center.y_m - other.y_m) <
            radius_m + other.radius_m,
        )
      ) {
        throw new RangeError(`hole pattern ${feature.id} overlaps another hole`);
      }
      allCenters.push({ ...center, radius_m });
    }
  }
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
    columns,
    rows,
    pitchX_m: vexHalfInchPitch_m,
    pitchY_m: vexHalfInchPitch_m,
    holeDiameter_m,
    offsetX_m: 0,
    offsetY_m: 0,
  };
}

export function holeCenters(
  feature: HolePatternFeature,
): readonly { readonly x_m: number; readonly y_m: number }[] {
  const startX_m =
    feature.offsetX_m - ((feature.columns - 1) * feature.pitchX_m) / 2;
  const startY_m =
    feature.offsetY_m - ((feature.rows - 1) * feature.pitchY_m) / 2;
  return Array.from({ length: feature.rows * feature.columns }, (_, index) => {
    const row = Math.floor(index / feature.columns);
    const column = index % feature.columns;
    return {
      x_m: startX_m + column * feature.pitchX_m,
      y_m: startY_m + row * feature.pitchY_m,
    };
  });
}

export function calculatePartMassProperties(
  design: PartDesign,
  material: MaterialProfile,
): PartMassProperties {
  validatePartDesign(design);
  const resolvedMaterial = resolveMaterial(design, material);
  assertPositive(resolvedMaterial.density_kg_m3, "material.density_kg_m3");
  const { width_m, height_m } = design.sketch;
  const thickness_m = design.extrusion.thickness_m;
  const density = resolvedMaterial.density_kg_m3;
  const grossVolume = width_m * height_m * thickness_m;
  const holes = design.holePatterns.flatMap((feature) =>
    holeCenters(feature).map((center) => ({
      ...center,
      radius_m: feature.holeDiameter_m / 2,
      volume_m3: Math.PI * (feature.holeDiameter_m / 2) ** 2 * thickness_m,
    })),
  );
  const holeVolume = holes.reduce((sum, hole) => sum + hole.volume_m3, 0);
  const volume_m3 = grossVolume - holeVolume;
  assertPositive(volume_m3, "net part volume_m3");

  const holeMass = holes.map((hole) => hole.volume_m3 * density);
  const mass_kg = volume_m3 * density;
  const centerX =
    -holeMass.reduce((sum, mass, index) => sum + mass * holes[index]!.x_m, 0) /
    mass_kg || 0;
  const centerY =
    -holeMass.reduce((sum, mass, index) => sum + mass * holes[index]!.y_m, 0) /
    mass_kg || 0;
  const blockMass = grossVolume * density;
  let Ixx = (blockMass * (height_m ** 2 + thickness_m ** 2)) / 12;
  let Iyy = (blockMass * (width_m ** 2 + thickness_m ** 2)) / 12;
  let Izz = (blockMass * (width_m ** 2 + height_m ** 2)) / 12;
  let Ixy = 0;
  for (let index = 0; index < holes.length; index += 1) {
    const hole = holes[index]!;
    const mass = holeMass[index]!;
    const radius = hole.radius_m;
    Ixx -= mass * ((3 * radius ** 2 + thickness_m ** 2) / 12 + hole.y_m ** 2);
    Iyy -= mass * ((3 * radius ** 2 + thickness_m ** 2) / 12 + hole.x_m ** 2);
    Izz -= mass * (radius ** 2 / 2 + hole.x_m ** 2 + hole.y_m ** 2);
    Ixy += mass * hole.x_m * hole.y_m;
  }
  Ixx -= mass_kg * centerY ** 2;
  Iyy -= mass_kg * centerX ** 2;
  Izz -= mass_kg * (centerX ** 2 + centerY ** 2);
  Ixy += mass_kg * centerX * centerY;

  return {
    volume_m3,
    mass_kg,
    centerOfMass_m: { x: centerX, y: centerY, z: 0 },
    inertia_kg_m2: {
      xx: Ixx,
      yy: Iyy,
      zz: Izz,
      xy: Ixy,
      xz: 0,
      yz: 0,
    },
  };
}

/** Converts model measurements to the kernel-neutral descriptor consumed by physics. */
export function toPhysicsPartDescriptor(
  design: PartDesign,
  material: MaterialProfile,
): PhysicsPartDescriptor {
  const properties = calculatePartMassProperties(design, material);
  return {
    id: design.id,
    mass_kg: properties.mass_kg,
    dimensions_m: {
      x: design.sketch.width_m,
      y: design.sketch.height_m,
      z: design.extrusion.thickness_m,
    },
    centerOfMassOffset_m: properties.centerOfMass_m,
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

export function checkPartPrintability(
  design: PartDesign,
  minimumWallThickness_m: number,
): PartPrintabilityReport {
  validatePartDesign(design);
  assertPositive(minimumWallThickness_m, "minimumWallThickness_m");
  const checks: PartPrintabilityReport["checks"][number][] = [];
  checks.push({
    id: "minimum-wall-thickness",
    state:
      design.extrusion.thickness_m >= minimumWallThickness_m ? "pass" : "warning",
    message:
      design.extrusion.thickness_m >= minimumWallThickness_m
        ? "Extrusion thickness meets the configured minimum."
        : "Extrusion thickness is below the configured minimum wall thickness.",
  });
  for (const feature of design.holePatterns) {
    const radius = feature.holeDiameter_m / 2;
    const edgeClearance = Math.min(
      design.sketch.width_m / 2 - Math.abs(feature.offsetX_m) - ((feature.columns - 1) * feature.pitchX_m) / 2 - radius,
      design.sketch.height_m / 2 - Math.abs(feature.offsetY_m) - ((feature.rows - 1) * feature.pitchY_m) / 2 - radius,
    );
    checks.push({
      id: `hole-edge-clearance:${feature.id}`,
      state: edgeClearance > 0 ? "pass" : "fail",
      message:
        edgeClearance > 0
          ? `Hole edge clearance is ${(edgeClearance * 1000).toFixed(2)} mm.`
          : "A hole intersects or extends outside the sketch boundary.",
    });
  }
  checks.push({
    id: "overhang-analysis",
    state: "not-analyzed",
    message: "Overhang analysis requires slicer settings and is not implemented yet.",
  });
  return {
    printable: checks.every((check) => check.state !== "fail"),
    checks,
  };
}

function validateHolePattern(design: PartDesign, feature: HolePatternFeature): void {
  if (!feature.id.trim() || !feature.name.trim()) {
    throw new RangeError("hole pattern id and name must not be empty");
  }
  for (const [name, value] of [
    ["columns", feature.columns],
    ["rows", feature.rows],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 100) {
      throw new RangeError(`${name} must be an integer between 1 and 100`);
    }
  }
  assertPositive(feature.pitchX_m, "holePattern.pitchX_m");
  assertPositive(feature.pitchY_m, "holePattern.pitchY_m");
  assertPositive(feature.holeDiameter_m, "holePattern.holeDiameter_m");
  if (!Number.isFinite(feature.offsetX_m) || !Number.isFinite(feature.offsetY_m)) {
    throw new RangeError("hole pattern offsets must be finite");
  }
  if (feature.holeDiameter_m > Math.min(design.sketch.width_m, design.sketch.height_m)) {
    throw new RangeError("hole diameter must fit inside the sketch profile");
  }
}

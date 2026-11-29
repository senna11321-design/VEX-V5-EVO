import { migrateDocument, type MigrationTable, type VersionedDocument } from "../migrations.js";
import { currentPartSchemaVersion, throughDepth, validatePartDesign } from "./part.js";
import { rectangleSketch } from "./sketch.js";
import type { PartDesign, PartDesignV1, PartDesignV2 } from "./types.js";

/**
 * v1 → v2: the centred rectangle becomes a constrained four-line sketch and
 * one extrude; hole patterns become through `holePattern` features. v1 meshes
 * were centred on z = 0, v2 extrudes start at z = 0; the solid is the same
 * shape translated by half its thickness, so mass, volume, and inertia about
 * the centre of mass are unchanged.
 */
export function migratePartV1ToV2(document: PartDesignV1): PartDesignV2 {
  const sketchId = "sketch-1";
  const { sketch, extrusion, holePatterns, ...rest } = document;
  return {
    ...rest,
    schemaVersion: 2,
    sketches: [rectangleSketch(sketchId, "Base sketch", sketch.width_m, sketch.height_m)],
    features: [
      { id: "extrude-1", name: "Extrude", type: "extrude", sketchId, depth_m: extrusion.thickness_m },
      ...holePatterns.map((pattern) => ({ ...pattern, type: "holePattern" as const, depth: throughDepth })),
    ],
  };
}

/**
 * v2 → v3: adds `manufacturing`. Every v2 part came from the 3D-print
 * workflow, so the default is "3d-print"; switch to "sheet-plastic" in Part
 * Lab for R24 custom plastic.
 */
export function migratePartV2ToV3(document: PartDesignV2): PartDesign {
  return { ...document, schemaVersion: 3, manufacturing: "3d-print" };
}

const partMigrations: MigrationTable = {
  1: (document) => migratePartV1ToV2(document as unknown as PartDesignV1) as unknown as VersionedDocument,
  2: (document) => migratePartV2ToV3(document as unknown as PartDesignV2) as unknown as VersionedDocument,
};

/** Upgrades any supported part document to the current schema and validates it. */
export function loadPartDocument(input: unknown): PartDesign {
  if (typeof input === "object" && input !== null && (input as { documentType?: unknown }).documentType !== "evo-parametric-part") {
    throw new RangeError("this file is not an EVO part document (documentType must be \"evo-parametric-part\")");
  }
  const design = migrateDocument(input, currentPartSchemaVersion, partMigrations) as unknown as PartDesign;
  validatePartDesign(design);
  return design;
}

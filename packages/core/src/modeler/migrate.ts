import { migrateDocument, type MigrationTable, type VersionedDocument } from "../migrations.js";
import { currentPartSchemaVersion, throughDepth, validatePartDesign } from "./part.js";
import { rectangleSketch } from "./sketch.js";
import type { PartDesign, PartDesignV1 } from "./types.js";

/**
 * v1 → v2: the centred rectangle becomes a constrained four-line sketch and
 * one extrude; hole patterns become through `holePattern` features. v1 meshes
 * were centred on z = 0, v2 extrudes start at z = 0; the solid is the same
 * shape translated by half its thickness, so mass, volume, and inertia about
 * the centre of mass are unchanged.
 */
export function migratePartV1ToV2(document: PartDesignV1): PartDesign {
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

const partMigrations: MigrationTable = {
  1: (document) => migratePartV1ToV2(document as unknown as PartDesignV1) as unknown as VersionedDocument,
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

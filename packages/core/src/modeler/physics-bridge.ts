import type { BodySpec } from "../physics/rapier-world.js";
import type { Vector3 } from "../physics/types.js";
import { calculatePartMassProperties } from "./part.js";
import type { MaterialProfile, PartDesign } from "./types.js";

/** Creates a physics body using calculated part mass and its geometric bounds. */
export function toPhysicsBodySpec(
  design: PartDesign,
  material: MaterialProfile,
  position_m: Vector3,
  frictionCoefficient: number,
  restitutionCoefficient = 0,
  bodyId = design.id,
): BodySpec {
  const properties = calculatePartMassProperties(design, material);
  // APPROXIMATION: Rapier receives the part's bounding box; through-holes are not carved from its collision collider yet.
  return {
    id: bodyId,
    motion: "dynamic",
    position_m,
    mass_kg: properties.mass_kg,
    shape: {
      type: "box",
      halfExtents_m: {
        x: design.sketch.width_m / 2,
        y: design.sketch.height_m / 2,
        z: design.extrusion.thickness_m / 2,
      },
    },
    centerOfMassOffset_m: properties.centerOfMass_m,
    inertia_kg_m2: {
      x: properties.inertia_kg_m2.xx,
      y: properties.inertia_kg_m2.yy,
      z: properties.inertia_kg_m2.zz,
    },
    frictionCoefficient,
    restitutionCoefficient,
  };
}

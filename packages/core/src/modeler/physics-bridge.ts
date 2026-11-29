import type { BodySpec } from "../physics/rapier-world.js";
import type { Vector3 } from "../physics/types.js";
import { meshBounds, meshMassProperties } from "./mass.js";
import { resolveMaterial } from "./part.js";
import type { MaterialProfile, PartDesign, PartGeometryBackend } from "./types.js";

/**
 * Creates a physics body from the part mesh. The body origin is the centre
 * of the mesh's axis-aligned bounding box; `position_m` places that point.
 */
export function toPhysicsBodySpec(
  design: PartDesign,
  material: MaterialProfile,
  backend: PartGeometryBackend,
  position_m: Vector3,
  frictionCoefficient: number,
  restitutionCoefficient = 0,
  bodyId = design.id,
): BodySpec {
  const mesh = backend.buildMesh(design);
  const properties = meshMassProperties(mesh, resolveMaterial(design, material).density_kg_m3);
  const { min, max } = meshBounds(mesh);
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  // APPROXIMATION: Rapier receives the part's bounding box; holes and cuts are not carved from its collision collider yet.
  return {
    id: bodyId,
    motion: "dynamic",
    position_m,
    mass_kg: properties.mass_kg,
    shape: {
      type: "box",
      halfExtents_m: { x: (max.x - min.x) / 2, y: (max.y - min.y) / 2, z: (max.z - min.z) / 2 },
    },
    centerOfMassOffset_m: {
      x: properties.centerOfMass_m.x - center.x,
      y: properties.centerOfMass_m.y - center.y,
      z: properties.centerOfMass_m.z - center.z,
    },
    // APPROXIMATION: Only the inertia diagonal is passed; Rapier's JS body spec here takes principal values, so products of inertia are dropped.
    inertia_kg_m2: {
      x: properties.inertia_kg_m2.xx,
      y: properties.inertia_kg_m2.yy,
      z: properties.inertia_kg_m2.zz,
    },
    frictionCoefficient,
    restitutionCoefficient,
  };
}

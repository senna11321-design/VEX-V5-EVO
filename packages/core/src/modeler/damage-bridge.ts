import type { PartDamageThresholds } from "../physics/damage.js";
import { activeFeatures, evaluatePart } from "./features.js";
import { resolveMaterial } from "./part.js";
import type { MaterialProfile, PartDesign } from "./types.js";

export interface PartDamageEstimate {
  readonly thresholds: PartDamageThresholds;
  /** Net section width b and thickness t used for the bending limit, metres. */
  readonly section: { readonly axis: "x" | "y"; readonly netWidth_m: number; readonly thickness_m: number };
}

/**
 * Turns the part's material values into damage-model limits.
 * yield = σ_y, break = σ_UTS, and the bending limit is the moment that
 * first yields the weakest plate section: M = σ_y · S with S = b t² / 6
 * (rectangular section, bending out of the sketch plane).
 *
 * APPROXIMATION: The weakest section is estimated from the footprint
 * bounding box minus the holes on one cross-section line, with the thinnest
 * wall or pocket floor as t (Description). A full stress analysis needs FEA,
 * which is out of scope (Reason). Notches, fillets, layer adhesion, and
 * in-plane bending are ignored, so real parts can fail earlier (Impact).
 */
export function estimatePartDamageThresholds(design: PartDesign, material: MaterialProfile): PartDamageEstimate {
  const resolved = resolveMaterial(design, material);
  const { operations, footprint, top_m } = evaluatePart(design);
  const points = footprint.flat();
  const extent = {
    x: Math.max(...points.map((p) => p.x)) - Math.min(...points.map((p) => p.x)),
    y: Math.max(...points.map((p) => p.y)) - Math.min(...points.map((p) => p.y)),
  };
  let thickness_m = Math.min(...activeFeatures(design).flatMap((feature) => (feature.type === "extrude" ? [feature.depth_m] : [])));
  for (const operation of operations) {
    if (operation.kind === "subtract" && operation.z0_m > 0 && operation.z0_m < top_m) thickness_m = Math.min(thickness_m, operation.z0_m);
  }
  const holes = operations.flatMap((operation) => (operation.kind === "subtract" && operation.z0_m <= 0 ? operation.circles : []));
  // Section perpendicular to `axis`: its width runs along the other axis, and holes
  // whose centres share the section line (within one radius) cut it.
  const netWidth = (axis: "x" | "y"): number => {
    const across = axis === "x" ? "y" : "x";
    let worst = 0;
    for (const hole of holes) {
      const removed = holes
        .filter((other) => Math.abs(other.center[axis] - hole.center[axis]) <= Math.max(other.radius_m, hole.radius_m))
        .reduce((sum, other) => sum + 2 * other.radius_m, 0);
      worst = Math.max(worst, removed);
    }
    return extent[across] - worst;
  };
  const candidates = (["x", "y"] as const).map((axis) => ({ axis, netWidth_m: netWidth(axis), thickness_m }));
  const section = candidates.reduce((weakest, candidate) => (candidate.netWidth_m < weakest.netWidth_m ? candidate : weakest));
  if (!(section.netWidth_m > 0)) throw new RangeError("holes cut through a whole cross-section; the part would fall apart");
  const sectionModulus_m3 = (section.netWidth_m * section.thickness_m ** 2) / 6;
  return {
    thresholds: {
      yieldStress_Pa: resolved.yieldStrength_Pa,
      breakStress_Pa: resolved.ultimateTensileStrength_Pa,
      bendMoment_Nm: resolved.yieldStrength_Pa * sectionModulus_m3,
    },
    section,
  };
}

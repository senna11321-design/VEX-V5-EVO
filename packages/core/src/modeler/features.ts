import { circlePolygon, type CornerFillet, type Polygon2, sketchLoops, SketchError, type Vec2 } from "./sketch.js";
import type { FeatureDepth, HolePatternFeature, PartDesign, PartFeature, Sketch } from "./types.js";

/** A prism along +Z whose cross-section is the even-odd fill of `loops`. */
export interface PrismOperation {
  readonly featureId: string;
  readonly kind: "add" | "subtract";
  readonly loops: readonly Polygon2[];
  /** Exact circles behind `loops`, kept for analytic print checks. */
  readonly circles: readonly { readonly center: Vec2; readonly radius_m: number }[];
  readonly z0_m: number;
  readonly z1_m: number;
}

export interface EvaluatedPart {
  readonly operations: readonly PrismOperation[];
  /** Height of the tallest extrude; blind cuts are measured down from here. */
  readonly top_m: number;
  /** Even-odd loops of every extrude, used for footprint checks. */
  readonly footprint: readonly Polygon2[];
}

export function activeFeatures(design: PartDesign): readonly PartFeature[] {
  return design.features.filter((feature) => feature.suppressed !== true);
}

export function holeCentersOf(feature: Pick<HolePatternFeature, "columns" | "rows" | "pitchX_m" | "pitchY_m" | "offsetX_m" | "offsetY_m">): readonly Vec2[] {
  const startX = feature.offsetX_m - ((feature.columns - 1) * feature.pitchX_m) / 2;
  const startY = feature.offsetY_m - ((feature.rows - 1) * feature.pitchY_m) / 2;
  return Array.from({ length: feature.rows * feature.columns }, (_, index) => ({
    x: startX + (index % feature.columns) * feature.pitchX_m,
    y: startY + Math.floor(index / feature.columns) * feature.pitchY_m,
  }));
}

/**
 * Turns the feature list into ordered prism operations. Fillet features
 * modify their sketch before any feature that uses it is evaluated.
 * Through operations extend one part height beyond both faces so that no
 * coplanar faces reach the kernel.
 */
export function evaluatePart(design: PartDesign): EvaluatedPart {
  const features = activeFeatures(design);
  const sketches = new Map<string, Sketch>(design.sketches.map((sketch) => [sketch.id, sketch]));
  const fillets = new Map<string, CornerFillet[]>();
  for (const feature of features) {
    if (feature.type !== "fillet") continue;
    if (!sketches.has(feature.sketchId)) throw new SketchError(`fillet ${feature.name} refers to missing sketch ${feature.sketchId}`);
    fillets.set(feature.sketchId, [
      ...(fillets.get(feature.sketchId) ?? []),
      ...feature.points.map((point) => ({ point, radius_m: feature.radius_m })),
    ]);
  }
  const loopCache = new Map<string, readonly Polygon2[]>();
  const loopsFor = (sketchId: string, owner: string): readonly Polygon2[] => {
    const sketch = sketches.get(sketchId);
    if (sketch === undefined) throw new SketchError(`${owner} refers to missing sketch ${sketchId}`);
    let loops = loopCache.get(sketchId);
    if (loops === undefined) {
      loops = sketchLoops(sketch, fillets.get(sketchId));
      loopCache.set(sketchId, loops);
    }
    return loops;
  };
  const extrudes = features.filter((feature) => feature.type === "extrude");
  if (features[0]?.type !== "extrude") {
    throw new SketchError("the first active feature must be an extrude; add an extrude or unsuppress it");
  }
  const top_m = Math.max(...extrudes.map((feature) => feature.depth_m));
  const range = (depth: FeatureDepth): [number, number] => depth.kind === "through"
    ? [-top_m, 2 * top_m]
    : [top_m - depth.depth_m, 2 * top_m];
  const operations: PrismOperation[] = [];
  const footprint: Polygon2[] = [];
  for (const feature of features) {
    switch (feature.type) {
      case "extrude": {
        const loops = loopsFor(feature.sketchId, `extrude ${feature.name}`);
        footprint.push(...loops);
        operations.push({ featureId: feature.id, kind: "add", loops, circles: [], z0_m: 0, z1_m: feature.depth_m });
        break;
      }
      case "cut": {
        const [z0_m, z1_m] = range(feature.depth);
        operations.push({ featureId: feature.id, kind: "subtract", loops: loopsFor(feature.sketchId, `cut ${feature.name}`), circles: [], z0_m, z1_m });
        break;
      }
      case "hole": {
        const [z0_m, z1_m] = range(feature.depth);
        const center = { x: feature.x_m, y: feature.y_m };
        const radius_m = feature.diameter_m / 2;
        operations.push({ featureId: feature.id, kind: "subtract", loops: [circlePolygon(center, radius_m)], circles: [{ center, radius_m }], z0_m, z1_m });
        break;
      }
      case "holePattern": {
        const [z0_m, z1_m] = range(feature.depth);
        const radius_m = feature.holeDiameter_m / 2;
        const centers = holeCentersOf(feature);
        operations.push({
          featureId: feature.id,
          kind: "subtract",
          loops: centers.map((center) => circlePolygon(center, radius_m)),
          circles: centers.map((center) => ({ center, radius_m })),
          z0_m,
          z1_m,
        });
        break;
      }
      case "fillet":
        break;
    }
  }
  return { operations, top_m, footprint };
}

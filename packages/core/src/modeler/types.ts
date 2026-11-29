import type { Vector3 } from "../physics/types.js";

export interface MaterialProfile {
  readonly id: string;
  readonly name: string;
  readonly density_kg_m3: number;
  readonly yieldStrength_Pa: number;
  readonly ultimateTensileStrength_Pa: number;
  readonly ultimateShearStrength_Pa: number;
  readonly calibrationStatus: "measured" | "published" | "illustrative";
  /** Plastic type for V5RC R24 custom plastic, when the material is on the R24 list. */
  readonly r24PlasticType?: string;
  readonly source?: string;
  readonly extensions?: Readonly<Record<string, JsonValue>>;
}

export type MaterialOverrides = Partial<Pick<
  MaterialProfile,
  "density_kg_m3" | "yieldStrength_Pa" | "ultimateTensileStrength_Pa" | "ultimateShearStrength_Pa"
>>;

/**
 * How a custom part is made. V5RC R18 prohibits 3D printed Robot parts; R24
 * allows limited cut sheets of listed plastics.
 */
export type PartManufacturing = "3d-print" | "sheet-plastic";

/**
 * Current editable part document (schema version 3): a kernel-neutral list of
 * 2D sketches on the part's XY plane and an ordered list of prismatic
 * features along +Z. Lengths are metres. Extrudes start at z = 0.
 */
export interface PartDesign {
  readonly schemaVersion: 3;
  readonly documentType: "evo-parametric-part";
  readonly id: string;
  readonly name: string;
  readonly materialId: string;
  readonly manufacturing: PartManufacturing;
  readonly sketches: readonly Sketch[];
  readonly features: readonly PartFeature[];
  readonly materialOverrides?: MaterialOverrides;
  readonly extensions?: Readonly<Record<string, JsonValue>>;
}

/** Schema version 2 (Step 2): as v3 without `manufacturing`. */
export type PartDesignV2 = Omit<PartDesign, "schemaVersion" | "manufacturing"> & { readonly schemaVersion: 2 };

/** Schema version 1 (first Step 2 release): rectangle, extrusion, and through-hole patterns. */
export interface PartDesignV1 {
  readonly schemaVersion: 1;
  readonly documentType: "evo-parametric-part";
  readonly id: string;
  readonly name: string;
  readonly materialId: string;
  readonly sketch: {
    readonly profile: "rectangle";
    readonly width_m: number;
    readonly height_m: number;
  };
  readonly extrusion: { readonly thickness_m: number };
  readonly holePatterns: readonly HolePatternFeatureV1[];
  readonly materialOverrides?: MaterialOverrides;
  readonly extensions?: Readonly<Record<string, JsonValue>>;
}

export interface HolePatternFeatureV1 {
  readonly id: string;
  readonly name: string;
  readonly columns: number;
  readonly rows: number;
  readonly pitchX_m: number;
  readonly pitchY_m: number;
  readonly holeDiameter_m: number;
  readonly offsetX_m: number;
  readonly offsetY_m: number;
}

export interface Sketch {
  readonly id: string;
  readonly name: string;
  /** Only the part XY plane is supported; features extrude along +Z. */
  readonly plane: "XY";
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
}

export type SketchEntity = SketchPoint | SketchLine | SketchArc | SketchCircle;

export interface SketchPoint {
  readonly id: string;
  readonly type: "point";
  readonly x_m: number;
  readonly y_m: number;
}

/** Straight segment between two sketch points (ids). */
export interface SketchLine {
  readonly id: string;
  readonly type: "line";
  readonly start: string;
  readonly end: string;
}

/** Counter-clockwise arc about `center` from `start` to `end` (point ids). */
export interface SketchArc {
  readonly id: string;
  readonly type: "arc";
  readonly center: string;
  readonly start: string;
  readonly end: string;
}

export interface SketchCircle {
  readonly id: string;
  readonly type: "circle";
  readonly center: string;
  readonly radius_m: number;
}

export type SketchConstraint =
  | { readonly id: string; readonly type: "fixed"; readonly point: string }
  | { readonly id: string; readonly type: "coincident"; readonly a: string; readonly b: string }
  | { readonly id: string; readonly type: "horizontal"; readonly line: string }
  | { readonly id: string; readonly type: "vertical"; readonly line: string }
  | { readonly id: string; readonly type: "distance"; readonly a: string; readonly b: string; readonly value_m: number }
  | { readonly id: string; readonly type: "horizontalDistance"; readonly a: string; readonly b: string; readonly value_m: number }
  | { readonly id: string; readonly type: "verticalDistance"; readonly a: string; readonly b: string; readonly value_m: number }
  | { readonly id: string; readonly type: "radius"; readonly entity: string; readonly value_m: number }
  | { readonly id: string; readonly type: "equalLength"; readonly a: string; readonly b: string };

export type SketchConstraintType = SketchConstraint["type"];

/** Through the whole part, or a blind depth measured down from the top face. */
export type FeatureDepth =
  | { readonly kind: "through" }
  | { readonly kind: "blind"; readonly depth_m: number };

interface FeatureBase {
  readonly id: string;
  readonly name: string;
  readonly suppressed?: boolean;
}

/** Adds the closed profiles of a sketch (even-odd fill) from z = 0 to z = depth_m. */
export interface ExtrudeFeature extends FeatureBase {
  readonly type: "extrude";
  readonly sketchId: string;
  readonly depth_m: number;
}

/** Removes the closed profiles of a sketch, downward from the top face. */
export interface CutFeature extends FeatureBase {
  readonly type: "cut";
  readonly sketchId: string;
  readonly depth: FeatureDepth;
}

export interface HoleFeature extends FeatureBase {
  readonly type: "hole";
  readonly x_m: number;
  readonly y_m: number;
  readonly diameter_m: number;
  readonly depth: FeatureDepth;
}

/** Rectangular grid of holes centred on (offsetX_m, offsetY_m). */
export interface HolePatternFeature extends FeatureBase {
  readonly type: "holePattern";
  readonly columns: number;
  readonly rows: number;
  readonly pitchX_m: number;
  readonly pitchY_m: number;
  readonly holeDiameter_m: number;
  readonly offsetX_m: number;
  readonly offsetY_m: number;
  readonly depth: FeatureDepth;
}

/** Rounds line-line corners of a sketch; becomes vertical edge fillets once extruded. */
export interface FilletFeature extends FeatureBase {
  readonly type: "fillet";
  readonly sketchId: string;
  readonly points: readonly string[];
  readonly radius_m: number;
}

export type PartFeature =
  | ExtrudeFeature
  | CutFeature
  | HoleFeature
  | HolePatternFeature
  | FilletFeature;

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export interface PartMassProperties {
  readonly volume_m3: number;
  readonly mass_kg: number;
  readonly centerOfMass_m: Vector3;
  /** Inertia tensor about center of mass, in kg m^2; xy/xz/yz are tensor off-diagonals (−∫xy dm). */
  readonly inertia_kg_m2: {
    readonly xx: number;
    readonly yy: number;
    readonly zz: number;
    readonly xy: number;
    readonly xz: number;
    readonly yz: number;
  };
}

export interface PartPrintabilityReport {
  readonly printable: boolean;
  readonly checks: readonly {
    readonly id: string;
    readonly state: "pass" | "warning" | "fail" | "not-analyzed";
    readonly message: string;
  }[];
}

/** A kernel-neutral mesh; vertices use metres and triangles index vertices (counter-clockwise outward). */
export interface TriangleMesh {
  readonly vertices_m: readonly Vector3[];
  readonly triangles: readonly (readonly [number, number, number])[];
}

/** Extension point for geometry kernels. Implementations must be deterministic. */
export interface PartGeometryBackend {
  readonly id: string;
  buildMesh(design: PartDesign): TriangleMesh;
}

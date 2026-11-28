import type { Vector3 } from "../physics/types.js";

export interface MaterialProfile {
  readonly id: string;
  readonly name: string;
  readonly density_kg_m3: number;
  readonly yieldStrength_Pa: number;
  readonly ultimateTensileStrength_Pa: number;
  readonly ultimateShearStrength_Pa: number;
  readonly calibrationStatus: "measured" | "published" | "illustrative";
  readonly source?: string;
  readonly extensions?: Readonly<Record<string, JsonValue>>;
}

export interface PartDesign {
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
  readonly holePatterns: readonly HolePatternFeature[];
  readonly materialOverrides?: Partial<Pick<
    MaterialProfile,
    "density_kg_m3" | "yieldStrength_Pa" | "ultimateTensileStrength_Pa" | "ultimateShearStrength_Pa"
  >>;
  readonly extensions?: Readonly<Record<string, JsonValue>>;
}

export interface HolePatternFeature {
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
  /** Inertia tensor about center of mass, in kg m^2; xy/xz/yz are tensor off-diagonals. */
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

/** A kernel-neutral mesh; vertices use metres and triangles index vertices. */
export interface TriangleMesh {
  readonly vertices_m: readonly Vector3[];
  readonly triangles: readonly (readonly [number, number, number])[];
}

/** Extension point for replacing the starter mesh backend with a CAD kernel. */
export interface PartGeometryBackend {
  readonly id: string;
  buildMesh(design: PartDesign): TriangleMesh;
}

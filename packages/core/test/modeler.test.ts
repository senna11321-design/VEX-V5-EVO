import Ajv2020 from "ajv/dist/2020.js";
import { beforeAll, describe, expect, it } from "vitest";
import modelerSchema from "../../../docs/schemas/modeler.schema.json";
import modelerV1Schema from "../../../docs/schemas/modeler.v1.schema.json";
import modelerV2Schema from "../../../docs/schemas/modeler.v2.schema.json";
import {
  calculatePartMassProperties,
  createDefaultPartDesign,
  decodePartHandoffToken,
  encodePartHandoffToken,
  estimatePartDamageThresholds,
  holeCentersOf,
  illustrativeMaterials,
  loadManifoldBackend,
  loadPartDocument,
  makeVexHalfInchPattern,
  meshMassProperties,
  PolygonExtrusionBackend,
  rectangleSketch,
  resolveMaterial,
  toPhysicsPartDescriptor,
  validatePartDesign,
  vexHalfInchPitch_m,
  type ManifoldBackend,
  type PartDesign,
  type PartDesignV1,
  type Sketch,
  type TriangleMesh,
} from "../src/index.js";

const pla = illustrativeMaterials[0]!; // density 1240 kg/m³ (illustrative)
const rho = pla.density_kg_m3;
const polygon = new PolygonExtrusionBackend();
let manifold: ManifoldBackend;

beforeAll(async () => {
  manifold = await loadManifoldBackend();
});

/** Plate centred on the origin in XY, z ∈ [0, t]. */
function plate(width_m: number, height_m: number, thickness_m: number, extra: PartDesign["features"] = []): PartDesign {
  return {
    ...createDefaultPartDesign(),
    sketches: [rectangleSketch("sketch-1", "Base", width_m, height_m)],
    features: [{ id: "extrude-1", name: "Extrude", type: "extrude", sketchId: "sketch-1", depth_m: thickness_m }, ...extra],
  };
}

function polygonSketch(id: string, corners_mm: readonly [number, number][]): Sketch {
  const points = corners_mm.map(([x, y], index) => ({ id: `${id}.p${index}`, type: "point" as const, x_m: x / 1000, y_m: y / 1000 }));
  const lines = points.map((point, index) => ({ id: `${id}.l${index}`, type: "line" as const, start: point.id, end: points[(index + 1) % points.length]!.id }));
  return { id, name: id, plane: "XY", entities: [...points, ...lines], constraints: [] };
}

/**
 * manifold-3d returns float32 vertices (24-bit mantissa, relative spacing
 * 2⁻²⁴ ≈ 6e-8), so kernel results are compared with a 1e-6 relative tolerance.
 */
function expectClose(actual: number, expected: number, relative = 1e-6, absolute = 1e-12): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(absolute, Math.abs(expected) * relative));
}

function meshVolume(mesh: TriangleMesh): number {
  return meshMassProperties(mesh, 1).volume_m3;
}

describe("part document v2", () => {
  it("default plate: volume, mass, centre of mass, and box inertia match hand calculation (both backends)", () => {
    // 101.6 × 50.8 × 6.35 mm PLA plate.
    // V = 0.1016 · 0.0508 · 0.00635 = 3.27747e-5 m³; m = ρV = 1240 · V = 0.0406406 kg
    // Ixx = m(h² + t²)/12, Iyy = m(w² + t²)/12, Izz = m(w² + h²)/12; products are zero by symmetry.
    const w = 0.1016, h = 0.0508, t = 0.00635;
    const V = w * h * t;
    const m = rho * V;
    for (const backend of [polygon, manifold]) {
      const p = calculatePartMassProperties(createDefaultPartDesign(), pla, backend);
      expectClose(p.volume_m3, V);
      expectClose(p.mass_kg, m);
      expectClose(p.centerOfMass_m.x, 0, 0, 1e-8);
      expectClose(p.centerOfMass_m.y, 0, 0, 1e-8);
      expectClose(p.centerOfMass_m.z, t / 2);
      expectClose(p.inertia_kg_m2.xx, (m * (h * h + t * t)) / 12);
      expectClose(p.inertia_kg_m2.yy, (m * (w * w + t * t)) / 12);
      expectClose(p.inertia_kg_m2.zz, (m * (w * w + h * h)) / 12);
      expect(Math.abs(p.inertia_kg_m2.xy)).toBeLessThan(1e-12);
    }
  });

  it("through holes subtract exact cylinder volume and shift the centre of mass (area-preserving circles)", () => {
    // One Ø8 mm hole at x = +25 mm in the default plate.
    // V_hole = π (0.004)² · 0.00635 = 3.19186e-7 m³
    // x̄ = −(V_hole · 0.025) / (V_block − V_hole) = −2.4590e-4 m
    const t = 0.00635;
    const hole = { ...makeVexHalfInchPattern("h", 1, 1, 0.008), offsetX_m: 0.025 };
    const design = plate(0.1016, 0.0508, t, [hole]);
    const vBlock = 0.1016 * 0.0508 * t;
    const vHole = Math.PI * 0.004 ** 2 * t;
    for (const backend of [polygon, manifold]) {
      const p = calculatePartMassProperties(design, pla, backend);
      expectClose(p.volume_m3, vBlock - vHole);
      expectClose(p.centerOfMass_m.x, -(vHole * 0.025) / (vBlock - vHole));
    }
  });

  it("uses a configurable VEX half-inch pattern centred on its offset", () => {
    const feature = makeVexHalfInchPattern("holes-1", 3, 2, 0.005);
    expect(vexHalfInchPitch_m).toBeCloseTo(0.0127, 12);
    const centers = holeCentersOf(feature);
    expect(centers).toHaveLength(6);
    // Columns at −12.7, 0, +12.7 mm; rows at ±6.35 mm.
    expect(centers[0]!.x).toBeCloseTo(-0.0127, 12);
    expect(centers[0]!.y).toBeCloseTo(-0.00635, 12);
  });

  it("extrudes a general polygon sketch: L-shape area and centroid", () => {
    // 40 × 40 mm square minus its 20 × 20 mm upper-right quadrant, 5 mm thick.
    // A = 1600 − 400 = 1200 mm²; V = 6000 mm³ = 6e-6 m³
    // x̄ = ȳ = (1600·20 − 400·30) / 1200 = 16.667 mm; z̄ = 2.5 mm
    const design: PartDesign = {
      ...createDefaultPartDesign(),
      sketches: [polygonSketch("L", [[0, 0], [40, 0], [40, 20], [20, 20], [20, 40], [0, 40]])],
      features: [{ id: "e", name: "Extrude", type: "extrude", sketchId: "L", depth_m: 0.005 }],
    };
    for (const backend of [polygon, manifold]) {
      const p = calculatePartMassProperties(design, pla, backend);
      expectClose(p.volume_m3, 6e-6);
      expectClose(p.centerOfMass_m.x, (1600 * 0.02 - 400 * 0.03) / 1200);
      expectClose(p.centerOfMass_m.y, (1600 * 0.02 - 400 * 0.03) / 1200);
      expectClose(p.centerOfMass_m.z, 0.0025);
    }
  });

  it("blind cut removes a pocket from the top face (manifold only)", () => {
    // 50 × 50 × 6 mm plate, 20 × 20 mm pocket 2 mm deep from the top.
    // V = 15000 − 800 = 14200 mm³; z̄ = (15000·3 − 800·5) / 14200 = 2.8873 mm
    const design: PartDesign = {
      ...plate(0.05, 0.05, 0.006),
      sketches: [rectangleSketch("sketch-1", "Base", 0.05, 0.05), rectangleSketch("pocket", "Pocket", 0.02, 0.02)],
      features: [
        { id: "extrude-1", name: "Extrude", type: "extrude", sketchId: "sketch-1", depth_m: 0.006 },
        { id: "cut-1", name: "Pocket", type: "cut", sketchId: "pocket", depth: { kind: "blind", depth_m: 0.002 } },
      ],
    };
    const p = calculatePartMassProperties(design, pla, manifold);
    expectClose(p.volume_m3, 14200e-9);
    expectClose(p.centerOfMass_m.z, (15000 * 0.003 - 800 * 0.005) / 14200);
    expect(() => polygon.buildMesh(design)).toThrow(/manifold geometry kernel/);
  });

  it("through cut with a circle sketch matches a hole feature", () => {
    const circleSketch: Sketch = {
      id: "c", name: "Circle", plane: "XY",
      entities: [{ id: "c.o", type: "point", x_m: 0, y_m: 0 }, { id: "c.circle", type: "circle", center: "c.o", radius_m: 0.005 }],
      constraints: [],
    };
    const base = plate(0.04, 0.04, 0.003);
    const viaCut: PartDesign = { ...base, sketches: [...base.sketches, circleSketch], features: [...base.features, { id: "cut", name: "Cut", type: "cut", sketchId: "c", depth: { kind: "through" } }] };
    const viaHole: PartDesign = { ...base, features: [...base.features, { id: "hole", name: "Hole", type: "hole", x_m: 0, y_m: 0, diameter_m: 0.01, depth: { kind: "through" } }] };
    // V = (40·40 − π·5²)·3 mm³ = 4564.38 mm³
    const expected = (1600 - Math.PI * 25) * 3e-9;
    expectClose(meshVolume(manifold.buildMesh(viaCut)), expected);
    expectClose(meshVolume(manifold.buildMesh(viaHole)), expected);
  });

  it("corner fillets remove r² − πr²/4 per corner", () => {
    // 100 × 60 × 3 mm plate with 2 mm fillets on all four corners.
    // ΔA = 4 · (2² − π·2²/4) = 3.43363 mm²; V = (6000 − 3.43363) · 3 = 17989.699 mm³.
    // Chordal arcs (12 chords per 90°) lose 4·12·(r²/2)(θ − sin θ), θ = π/24 → 0.0358 mm² → 0.107 mm³.
    const base = plate(0.1, 0.06, 0.003);
    const corners = ["sketch-1.p1", "sketch-1.p2", "sketch-1.p3", "sketch-1.p4"];
    const design: PartDesign = { ...base, features: [...base.features, { id: "f", name: "Fillet", type: "fillet", sketchId: "sketch-1", points: corners, radius_m: 0.002 }] };
    const volume_mm3 = meshVolume(manifold.buildMesh(design)) * 1e9;
    expect(Math.abs(volume_mm3 - 17989.699)).toBeLessThan(0.2);
    expectClose(meshVolume(polygon.buildMesh(design)) * 1e9, volume_mm3);
    expect(() => validatePartDesign({ ...design, features: [...base.features, { id: "f", name: "Fillet", type: "fillet", sketchId: "sketch-1", points: corners, radius_m: 0.031 }] })).toThrow(/too large/);
  });

  it("rejects holes outside the part, overlapping holes, open profiles, and branching edges with fix hints", () => {
    expect(() => validatePartDesign(plate(0.1016, 0.0508, 0.003, [{ ...makeVexHalfInchPattern("edge", 1, 1, 0.01), offsetX_m: 0.05 }]))).toThrow(/outside the part; move it inward/);
    expect(() => validatePartDesign(plate(0.1016, 0.0508, 0.003, [makeVexHalfInchPattern("a", 1, 1, 0.02), makeVexHalfInchPattern("b", 1, 1, 0.02)]))).toThrow(/overlaps/);
    const open = polygonSketch("open", [[0, 0], [10, 0], [10, 10]]);
    const openDesign: PartDesign = { ...createDefaultPartDesign(), sketches: [{ ...open, entities: open.entities.filter((entity) => entity.id !== "open.l2") }], features: [{ id: "e", name: "E", type: "extrude", sketchId: "open", depth_m: 0.003 }] };
    expect(() => validatePartDesign(openDesign)).toThrow(/open profile/);
    const square = polygonSketch("sq", [[0, 0], [10, 0], [10, 10], [0, 10]]);
    const branching: Sketch = { ...square, entities: [...square.entities, { id: "sq.diag", type: "line", start: "sq.p0", end: "sq.p2" }] };
    expect(() => validatePartDesign({ ...openDesign, sketches: [branching], features: [{ id: "e", name: "E", type: "extrude", sketchId: "sq", depth_m: 0.003 }] })).toThrow(/joins 3 edges/);
  });

  it("feeds the physics descriptor from the mesh: bounding-box dimensions and centre-of-mass offset", () => {
    const design = plate(0.1016, 0.0508, 0.00635, [{ ...makeVexHalfInchPattern("h", 1, 1, 0.008), offsetX_m: 0.025 }]);
    const descriptor = toPhysicsPartDescriptor(design, pla, manifold);
    expectClose(descriptor.dimensions_m.x, 0.1016);
    expectClose(descriptor.dimensions_m.z, 0.00635);
    expectClose(descriptor.centerOfMassOffset_m!.z, 0, 0, 1e-8);
    expectClose(descriptor.mass_kg, calculatePartMassProperties(design, pla, manifold).mass_kg);
  });
});

describe("material strength feeds the damage model", () => {
  it("uses σ_y, σ_UTS and M = σ_y · b t² / 6 for the weakest section", () => {
    // Default plate 101.6 × 50.8 × 6.35 mm, PLA σ_y = 35 MPa, σ_UTS = 50 MPa (illustrative).
    // Weakest section: width 50.8 mm (bending about the long axis).
    // S = 0.0508 · 0.00635² / 6 = 3.41394e-7 m³; M = 35e6 · S = 11.949 N·m
    const plain = estimatePartDamageThresholds(createDefaultPartDesign(), pla);
    expect(plain.thresholds.yieldStress_Pa).toBe(35e6);
    expect(plain.thresholds.breakStress_Pa).toBe(50e6);
    expect(plain.thresholds.bendMoment_Nm).toBeCloseTo((35e6 * 0.0508 * 0.00635 ** 2) / 6, 9);
    // A 1 × 3 column of Ø4.5 mm holes along Y removes 3 · 4.5 = 13.5 mm from that section:
    // b = 50.8 − 13.5 = 37.3 mm; M = 35e6 · 0.0373 · 0.00635² / 6 = 8.7735 N·m
    const holed = estimatePartDamageThresholds(plate(0.1016, 0.0508, 0.00635, [makeVexHalfInchPattern("col", 1, 3, 0.0045)]), pla);
    expect(holed.section.netWidth_m).toBeCloseTo(0.0373, 12);
    expect(holed.thresholds.bendMoment_Nm).toBeCloseTo((35e6 * 0.0373 * 0.00635 ** 2) / 6, 9);
  });
});

describe("format migration and schema", () => {
  const v1: PartDesignV1 = {
    schemaVersion: 1,
    documentType: "evo-parametric-part",
    id: "user.old",
    name: "Old plate",
    materialId: "sample.pla",
    sketch: { profile: "rectangle", width_m: 0.1016, height_m: 0.0508 },
    extrusion: { thickness_m: 0.00635 },
    holePatterns: [{ id: "hp", name: "Holes", columns: 3, rows: 2, pitchX_m: 0.0127, pitchY_m: 0.0127, holeDiameter_m: 0.0045, offsetX_m: 0, offsetY_m: 0 }],
    materialOverrides: { density_kg_m3: 1300 },
    extensions: { "team.note": "keep" },
  };

  it("migrates v1 through v2 to v3 and keeps volume, overrides, and extensions", () => {
    const migrated = loadPartDocument(v1);
    expect(migrated.schemaVersion).toBe(3);
    // v2 parts came from the 3D-print workflow (Step 2); R18 makes that explicit.
    expect(migrated.manufacturing).toBe("3d-print");
    expect(migrated.features.map((feature) => feature.type)).toEqual(["extrude", "holePattern"]);
    expect(migrated.extensions).toEqual({ "team.note": "keep" });
    // v1 volume: w·h·t − 6·π·(0.00225)²·t
    const expected = 0.1016 * 0.0508 * 0.00635 - 6 * Math.PI * 0.00225 ** 2 * 0.00635;
    const p = calculatePartMassProperties(migrated, pla, manifold);
    expectClose(p.volume_m3, expected);
    expectClose(p.mass_kg, expected * 1300);
    expect(resolveMaterial(migrated, pla).density_kg_m3).toBe(1300);
  });

  it("migrates v2 to v3 with manufacturing defaulting to 3d-print", () => {
    const rest: Omit<PartDesign, "manufacturing"> = (({ manufacturing, ...others }) => (void manufacturing, others))(createDefaultPartDesign());
    const migrated = loadPartDocument({ ...rest, schemaVersion: 2 });
    expect(migrated).toEqual({ ...rest, schemaVersion: 3, manufacturing: "3d-print" });
    expect(() => loadPartDocument({ ...createDefaultPartDesign(), manufacturing: "cast" })).toThrow(/manufacturing must be/);
  });

  it("rejects newer versions and non-part documents with a clear message", () => {
    expect(() => loadPartDocument({ ...createDefaultPartDesign(), schemaVersion: 4 })).toThrow(/newer than supported/);
    expect(() => loadPartDocument({ schemaVersion: 1, documentType: "evo-robot" })).toThrow(/not an EVO part document/);
  });

  it("save → load round-trips to an identical document", () => {
    const design = plate(0.06, 0.03, 0.004, [makeVexHalfInchPattern("hp", 2, 1, 0.0045)]);
    const reloaded = loadPartDocument(JSON.parse(JSON.stringify(design)));
    expect(reloaded).toEqual(design);
  });

  it("validates v1 and v2 documents against the published schemas", () => {
    const ajv = new Ajv2020({ strict: true });
    const validateV2 = ajv.compile(modelerSchema);
    const validateV1 = ajv.compile(modelerV1Schema);
    const validateV2Schema = ajv.compile(modelerV2Schema);
    const v2 = { ...loadPartDocument(v1), extensions: { "user.example": { color: "blue" } } };
    expect(validateV2(v2), ajv.errorsText(validateV2.errors)).toBe(true);
    expect(validateV1(v1), ajv.errorsText(validateV1.errors)).toBe(true);
    const v2Shape = (({ manufacturing, ...others }) => (void manufacturing, others))(v2);
    expect(validateV2Schema({ ...v2Shape, schemaVersion: 2 }), ajv.errorsText(validateV2Schema.errors)).toBe(true);
    expect(validateV2({ ...v2, manufacturing: "laser-sintered" })).toBe(false);
    expect(validateV2({ ...v2Shape, schemaVersion: 3 })).toBe(false);
    expect(validateV2({ ...v2, features: [{ id: "x", name: "x", type: "extrude", sketchId: "s", depth_m: 0 }] })).toBe(false);
    expect(validateV2(v1)).toBe(false);
  });

  it("round-trips UTF-8 part documents through a URL-safe simulator handoff, upgrading v1", () => {
    const part = { ...createDefaultPartDesign(), name: "Métric robot plate 🤖", extensions: { "team.custom": { label: "側板", flexible: true } } };
    const token = encodePartHandoffToken(part);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodePartHandoffToken(token)).toEqual(part);
    expect(() => decodePartHandoffToken("bad!token")).toThrow(/base64url/);
  });
});

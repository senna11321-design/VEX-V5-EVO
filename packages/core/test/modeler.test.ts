import { strFromU8, unzipSync } from "fflate";
import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import modelerSchema from "../../../docs/schemas/modeler.schema.json";
import {
  calculatePartMassProperties,
  checkPartPrintability,
  createDefaultPartDesign,
  export3mf,
  exportBinaryStl,
  decodePartHandoffToken,
  encodePartHandoffToken,
  holeCenters,
  illustrativeMaterials,
  makeVexHalfInchPattern,
  PolygonExtrusionBackend,
  resolveMaterial,
  toPhysicsBodySpec,
  toPhysicsPartDescriptor,
  validatePartDesign,
  vexHalfInchPitch_m,
} from "../src/index.js";

const material = illustrativeMaterials[0]!;

describe("parametric part modeler", () => {
  it("calculates rectangle volume, mass, center, and inertia in SI units", () => {
    const part = createDefaultPartDesign();
    const properties = calculatePartMassProperties(part, material);
    const expectedVolume_m3 = part.sketch.width_m * part.sketch.height_m * part.extrusion.thickness_m;
    expect(properties.volume_m3).toBeCloseTo(expectedVolume_m3, 12);
    expect(properties.mass_kg).toBeCloseTo(expectedVolume_m3 * material.density_kg_m3, 12);
    expect(properties.centerOfMass_m).toEqual({ x: 0, y: 0, z: 0 });
    expect(properties.inertia_kg_m2.xx).toBeGreaterThan(0);
    expect(properties.inertia_kg_m2.yy).toBeGreaterThan(0);
    expect(properties.inertia_kg_m2.zz).toBeGreaterThan(0);
  });

  it("uses a configurable VEX half-inch pattern and subtracts hole volume", () => {
    const part = createDefaultPartDesign();
    const feature = makeVexHalfInchPattern("holes-1", 3, 2, 0.005);
    const design = { ...part, holePatterns: [feature] };
    const properties = calculatePartMassProperties(design, material);
    const expectedHoleVolume = 6 * Math.PI * (0.0025 ** 2) * part.extrusion.thickness_m;
    expect(vexHalfInchPitch_m).toBeCloseTo(0.0127, 12);
    expect(holeCenters(feature)).toHaveLength(6);
    expect(holeCenters(feature)[0]).toEqual({ x_m: -0.0127, y_m: -0.00635 });
    expect(properties.volume_m3).toBeCloseTo(
      part.sketch.width_m * part.sketch.height_m * part.extrusion.thickness_m - expectedHoleVolume,
      12,
    );
    expect(properties.mass_kg).toBeLessThan(calculatePartMassProperties(part, material).mass_kg);
  });

  it("moves the center of mass away from an asymmetric cut pattern", () => {
    const part = createDefaultPartDesign();
    const pattern = {
      ...makeVexHalfInchPattern("offset-hole", 1, 1, 0.008),
      offsetX_m: 0.025,
    };
    const properties = calculatePartMassProperties({ ...part, holePatterns: [pattern] }, material);
    expect(properties.centerOfMass_m.x).toBeLessThan(0);
    expect(properties.inertia_kg_m2.xx).toBeGreaterThan(0);
    expect(properties.inertia_kg_m2.yy).toBeGreaterThan(0);
    expect(properties.inertia_kg_m2.zz).toBeGreaterThan(0);
  });

  it("rejects holes outside the sketch and overlapping holes", () => {
    const part = createDefaultPartDesign();
    expect(() => validatePartDesign({
      ...part,
      holePatterns: [{ ...makeVexHalfInchPattern("edge", 1, 1, 0.01), offsetX_m: 0.05 }],
    })).toThrow(/extends outside/);
    expect(() => validatePartDesign({
      ...part,
      holePatterns: [
        makeVexHalfInchPattern("overlap-a", 1, 1, 0.02),
        makeVexHalfInchPattern("overlap-b", 1, 1, 0.02),
      ],
    })).toThrow(/overlaps/);
  });

  it("builds a closed triangle mesh and binary STL for the edited part", () => {
    const part = createDefaultPartDesign();
    const design = {
      ...part,
      holePatterns: [makeVexHalfInchPattern("holes-1", 2, 2, 0.006)],
    };
    const mesh = new PolygonExtrusionBackend().buildMesh(design);
    const stl = exportBinaryStl(mesh);
    const count = new DataView(stl.buffer).getUint32(80, true);
    expect(mesh.vertices_m.length).toBeGreaterThan(4);
    expect(mesh.triangles.length).toBeGreaterThan(100);
    expect(stl.byteLength).toBe(84 + count * 50);
    expect(count).toBe(mesh.triangles.length);
    const firstMeshVertex = mesh.vertices_m[mesh.triangles[0]![0]]!;
    expect(new DataView(stl.buffer).getFloat32(96, true)).toBeCloseTo(firstMeshVertex.x * 1000, 3);
    const edgeCounts = new Map<string, number>();
    for (const [a, b, c] of mesh.triangles) {
      for (const [left, right] of [[a, b], [b, c], [c, a]]) {
        const key = left < right ? `${left}:${right}` : `${right}:${left}`;
        edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
      }
    }
    expect([...edgeCounts.values()].every((count) => count === 2)).toBe(true);
    const signedVolume_m3 = mesh.triangles.reduce((sum, [aIndex, bIndex, cIndex]) => {
      const a = mesh.vertices_m[aIndex]!;
      const b = mesh.vertices_m[bIndex]!;
      const c = mesh.vertices_m[cIndex]!;
      return sum + (
        a.x * (b.y * c.z - b.z * c.y) +
        a.y * (b.z * c.x - b.x * c.z) +
        a.z * (b.x * c.y - b.y * c.x)
      ) / 6;
    }, 0);
    expect(signedVolume_m3).toBeGreaterThan(0);
  });

  it("writes a valid 3MF ZIP package with millimetre vertices", () => {
    const part = createDefaultPartDesign();
    const mesh = new PolygonExtrusionBackend().buildMesh(part);
    const bytes = export3mf(mesh, part.name);
    const archive = unzipSync(bytes);
    const modelBytes = archive["3D/3dmodel.model"];
    expect(modelBytes).toBeDefined();
    const xml = strFromU8(modelBytes!);
    expect(xml).toContain('unit="millimeter"');
    expect(xml).toContain("<vertices>");
    expect(xml).toContain("<triangles>");
  });

  it("returns adjustable printability warnings and physics properties", () => {
    const part = createDefaultPartDesign();
    const printReport = checkPartPrintability(part, 0.01);
    expect(printReport.printable).toBe(true);
    expect(printReport.checks.map((check) => check.state)).toContain("warning");
    expect(printReport.checks.map((check) => check.state)).toContain("not-analyzed");
    expect(toPhysicsPartDescriptor(part, material).mass_kg).toBeCloseTo(
      calculatePartMassProperties(part, material).mass_kg,
      12,
    );
    expect(toPhysicsBodySpec(part, material, { x: 0, y: 0, z: 0.5 }, 0.4)).toMatchObject({
      motion: "dynamic",
      mass_kg: toPhysicsPartDescriptor(part, material).mass_kg,
      shape: { type: "box" },
    });
  });

  it("persists material overrides and validates the extensible document schema", () => {
    const part = createDefaultPartDesign();
    const overridden = {
      ...part,
      materialOverrides: { density_kg_m3: 1400, yieldStrength_Pa: 42000000 },
      extensions: { "user.example": { color: "blue", revision: 2 } },
    };
    expect(resolveMaterial(overridden, material)).toMatchObject({
      density_kg_m3: 1400,
      yieldStrength_Pa: 42000000,
    });
    expect(calculatePartMassProperties(overridden, material).mass_kg).toBeGreaterThan(
      calculatePartMassProperties(part, material).mass_kg,
    );
    const ajv = new Ajv2020({ strict: true });
    const validate = ajv.compile(modelerSchema);
    expect(validate(overridden), ajv.errorsText(validate.errors)).toBe(true);
    expect(validate({ ...overridden, materialOverrides: { density_kg_m3: 0 } })).toBe(false);
  });

  it("round-trips UTF-8 part documents through a URL-safe simulator handoff", () => {
    const part = {
      ...createDefaultPartDesign(),
      name: "Métric robot plate 🤖",
      extensions: { "team.custom": { label: "側板", flexible: true } },
    };
    const token = encodePartHandoffToken(part);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodePartHandoffToken(token)).toEqual(part);
    expect(() => decodePartHandoffToken("bad!token")).toThrow(/base64url/);
  });
});

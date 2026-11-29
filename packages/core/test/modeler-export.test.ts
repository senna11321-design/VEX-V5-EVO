import { XMLParser } from "fast-xml-parser";
import JSZip from "jszip";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createDefaultPartDesign,
  export3mf,
  exportBinaryStl,
  loadManifoldBackend,
  makeVexHalfInchPattern,
  meshBounds,
  meshMassProperties,
  type ManifoldBackend,
  type PartDesign,
  type TriangleMesh,
} from "../src/index.js";

/**
 * Exports are checked with parsers that share no code with the exporters:
 * three.js STLLoader for STL, and JSZip + fast-xml-parser for 3MF.
 * Tolerance: STL/3MF store millimetres; STL uses float32, so bounds agree to
 * 1e-4 mm and volumes to 1e-6 relative.
 */
let backend: ManifoldBackend;
beforeAll(async () => {
  backend = await loadManifoldBackend();
});

function part(): PartDesign {
  const base = createDefaultPartDesign();
  return { ...base, features: [...base.features, makeVexHalfInchPattern("hp", 7, 3, 0.0045)] };
}

function volumeAndBounds(positions_mm: ArrayLike<number>, indices?: ArrayLike<number>) {
  const vertices_m = [];
  for (let index = 0; index < positions_mm.length; index += 3) {
    vertices_m.push({ x: positions_mm[index]! / 1000, y: positions_mm[index + 1]! / 1000, z: positions_mm[index + 2]! / 1000 });
  }
  const triangles: [number, number, number][] = [];
  const count = indices === undefined ? vertices_m.length / 3 : indices.length / 3;
  for (let t = 0; t < count; t += 1) {
    triangles.push(indices === undefined ? [t * 3, t * 3 + 1, t * 3 + 2] : [indices[t * 3]!, indices[t * 3 + 1]!, indices[t * 3 + 2]!]);
  }
  const mesh: TriangleMesh = { vertices_m, triangles };
  return { volume_m3: meshMassProperties(mesh, 1).volume_m3, bounds: meshBounds(mesh) };
}

function expectBoundsMatch(actual: ReturnType<typeof meshBounds>, expected: ReturnType<typeof meshBounds>): void {
  for (const corner of ["min", "max"] as const) {
    for (const axis of ["x", "y", "z"] as const) {
      expect(Math.abs(actual[corner][axis] - expected[corner][axis])).toBeLessThan(1e-7);
    }
  }
}

describe("STL and 3MF export (independent parsers)", () => {
  it("binary STL parses with three.js and matches volume and bounds in millimetres", () => {
    const mesh = backend.buildMesh(part());
    const stl = exportBinaryStl(mesh);
    const geometry = new STLLoader().parse(stl.slice().buffer);
    const positions = geometry.getAttribute("position").array;
    expect(positions.length / 9).toBe(mesh.triangles.length);
    const parsed = volumeAndBounds(positions);
    const expected = meshMassProperties(mesh, 1).volume_m3;
    expect(Math.abs(parsed.volume_m3 - expected) / expected).toBeLessThan(1e-6);
    expectBoundsMatch(parsed.bounds, meshBounds(mesh));
    // Default plate is 101.6 × 50.8 × 6.35 mm.
    expect((parsed.bounds.max.x - parsed.bounds.min.x) * 1000).toBeCloseTo(101.6, 3);
    expect((parsed.bounds.max.z - parsed.bounds.min.z) * 1000).toBeCloseTo(6.35, 3);
  });

  it("3MF package has the core content types and a millimetre model that matches the mesh", async () => {
    const mesh = backend.buildMesh(part());
    const zip = await JSZip.loadAsync(export3mf(mesh, "Plate & <test>"));
    const types = await zip.file("[Content_Types].xml")!.async("string");
    expect(types).toContain("application/vnd.ms-package.3dmanufacturing-3dmodel+xml");
    const rels = await zip.file("_rels/.rels")!.async("string");
    expect(rels).toContain('Target="/3D/3dmodel.model"');
    const xml = await zip.file("3D/3dmodel.model")!.async("string");
    const model = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "" }).parse(xml).model;
    expect(model.unit).toBe("millimeter");
    expect(model.metadata["#text"]).toBe("Plate & <test>");
    const meshNode = model.resources.object.mesh;
    const vertices = meshNode.vertices.vertex as { x: string; y: string; z: string }[];
    const triangles = meshNode.triangles.triangle as { v1: string; v2: string; v3: string }[];
    expect(triangles).toHaveLength(mesh.triangles.length);
    const parsed = volumeAndBounds(
      vertices.flatMap((vertex) => [Number(vertex.x), Number(vertex.y), Number(vertex.z)]),
      triangles.flatMap((triangle) => [Number(triangle.v1), Number(triangle.v2), Number(triangle.v3)]),
    );
    const expected = meshMassProperties(mesh, 1).volume_m3;
    expect(Math.abs(parsed.volume_m3 - expected) / expected).toBeLessThan(1e-9);
    expectBoundsMatch(parsed.bounds, meshBounds(mesh));
  });

  it("kernel mesh is closed: every edge is shared by exactly two triangles", () => {
    const mesh = backend.buildMesh(part());
    const edges = new Map<string, number>();
    for (const [a, b, c] of mesh.triangles) {
      for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
        const key = u < v ? `${u}:${v}` : `${v}:${u}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    expect([...edges.values()].every((count) => count === 2)).toBe(true);
  });
});

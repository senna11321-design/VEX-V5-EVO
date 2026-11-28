import earcut from "earcut";
import { strToU8, zipSync } from "fflate";
import { assertPositive } from "../physics/types.js";
import { holeCenters, validatePartDesign } from "./part.js";
import type { PartDesign, PartGeometryBackend, TriangleMesh } from "./types.js";
import { modelerDefaults } from "./part.js";

/** Builds an extruded rectangular sketch with circular through-holes. */
export class PolygonExtrusionBackend implements PartGeometryBackend {
  public readonly id = "evo.polygon-extrusion.v1";

  public buildMesh(design: PartDesign): TriangleMesh {
    validatePartDesign(design);
    const { width_m, height_m } = design.sketch;
    const thickness_m = design.extrusion.thickness_m;
    const outline: [number, number][] = [
      [-width_m / 2, -height_m / 2],
      [width_m / 2, -height_m / 2],
      [width_m / 2, height_m / 2],
      [-width_m / 2, height_m / 2],
    ];
    const holeRings = design.holePatterns.flatMap((feature) =>
      holeCenters(feature).map((center) => {
        const radius = feature.holeDiameter_m / 2;
        // APPROXIMATION: Circular CAD holes use a configurable polygonal mesh for portable STL/3MF output.
        const segments = modelerDefaults.holeMeshSegments;
        return Array.from({ length: segments }, (_, index) => {
          const angle = (2 * Math.PI * index) / segments;
          return [
            center.x_m + radius * Math.cos(angle),
            center.y_m + radius * Math.sin(angle),
          ] as [number, number];
        });
      }),
    );
    const rings = [outline, ...holeRings];
    const coordinates = rings.flatMap((ring) => ring.flat());
    const holeIndices: number[] = [];
    let vertexOffset = outline.length;
    for (const ring of holeRings) {
      holeIndices.push(vertexOffset);
      vertexOffset += ring.length;
    }
    const capTriangles = earcut(coordinates, holeIndices, 2);
    if (capTriangles.length === 0) throw new RangeError("part profile could not be triangulated");

    const vertices_m = coordinates.reduce<{ x: number; y: number; z: number }[]>(
      (result, _value, index) => {
        if (index % 2 === 0) {
          const x = coordinates[index]!;
          const y = coordinates[index + 1]!;
          result.push({ x, y, z: 0 });
          result.push({ x, y, z: thickness_m });
        }
        return result;
      },
      [],
    );
    const triangles: [number, number, number][] = [];
    for (let index = 0; index < capTriangles.length; index += 3) {
      const a = capTriangles[index]! * 2;
      const b = capTriangles[index + 1]! * 2;
      const c = capTriangles[index + 2]! * 2;
      triangles.push([a + 1, b + 1, c + 1], [c, b, a]);
    }

    let start = 0;
    for (let ringIndex = 0; ringIndex < rings.length; ringIndex += 1) {
      const ring = rings[ringIndex]!;
      for (let index = 0; index < ring.length; index += 1) {
        const next = (index + 1) % ring.length;
        const a = (start + index) * 2;
        const b = (start + next) * 2;
        if (ringIndex === 0) {
          triangles.push([a, b, b + 1], [a, b + 1, a + 1]);
        } else {
          triangles.push([a, b + 1, b], [a, a + 1, b + 1]);
        }
      }
      start += ring.length;
    }

    return {
      vertices_m: vertices_m.map((vertex) => ({
        ...vertex,
        z: vertex.z - thickness_m / 2,
      })),
      triangles,
    };
  }
}

export function exportBinaryStl(mesh: TriangleMesh): Uint8Array {
  assertPositive(mesh.triangles.length, "mesh triangle count");
  const bytes = new Uint8Array(84 + mesh.triangles.length * 50);
  const view = new DataView(bytes.buffer);
  const label = strToU8("EVO parametric part mesh; units: millimetres");
  bytes.set(label.slice(0, 80), 0);
  view.setUint32(80, mesh.triangles.length, true);
  let offset = 84;
  for (const triangle of mesh.triangles) {
    const a = mesh.vertices_m[triangle[0]]!;
    const b = mesh.vertices_m[triangle[1]]!;
    const c = mesh.vertices_m[triangle[2]]!;
    const normal = triangleNormal(a, b, c);
    for (const value of [
      normal.x,
      normal.y,
      normal.z,
      a.x * 1000,
      a.y * 1000,
      a.z * 1000,
      b.x * 1000,
      b.y * 1000,
      b.z * 1000,
      c.x * 1000,
      c.y * 1000,
      c.z * 1000,
    ]) {
      view.setFloat32(offset, value, true);
      offset += 4;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return bytes;
}

export function export3mf(mesh: TriangleMesh, title: string): Uint8Array {
  assertPositive(mesh.triangles.length, "mesh triangle count");
  const vertices = mesh.vertices_m
    .map(
      (vertex) =>
        `<vertex x="${vertex.x * 1000}" y="${vertex.y * 1000}" z="${vertex.z * 1000}"/>`,
    )
    .join("");
  const triangles = mesh.triangles
    .map(([v1, v2, v3]) => `<triangle v1="${v1}" v2="${v2}" v3="${v3}"/>`)
    .join("");
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${escapeXml(title)}</metadata><resources><object id="1" type="model"><mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`;
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    "3D/3dmodel.model": strToU8(model),
  });
}

function triangleNormal(
  a: TriangleMesh["vertices_m"][number],
  b: TriangleMesh["vertices_m"][number],
  c: TriangleMesh["vertices_m"][number],
): { x: number; y: number; z: number } {
  const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const ac = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
  const normal = {
    x: ab.y * ac.z - ab.z * ac.y,
    y: ab.z * ac.x - ab.x * ac.z,
    z: ab.x * ac.y - ab.y * ac.x,
  };
  const length = Math.hypot(normal.x, normal.y, normal.z) || 1;
  return { x: normal.x / length, y: normal.y / length, z: normal.z / length };
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

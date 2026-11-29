import earcut from "earcut";
import { strToU8, zipSync } from "fflate";
import { assertPositive } from "../physics/types.js";
import { evaluatePart } from "./features.js";
import { validatePartDesign } from "./part.js";
import { insideRegion, polygonArea, type Polygon2 } from "./sketch.js";
import type { PartDesign, PartGeometryBackend, TriangleMesh } from "./types.js";

/**
 * No-WASM fallback: one extrude whose profile has outer loops with at most
 * one level of inner loops, plus through holes, hole patterns, and cuts
 * whose loops lie inside the profile without overlapping. Anything else
 * needs the manifold kernel.
 */
export class PolygonExtrusionBackend implements PartGeometryBackend {
  public readonly id = "evo.polygon-extrusion.v2";

  public buildMesh(design: PartDesign): TriangleMesh {
    validatePartDesign(design);
    const { operations, top_m } = evaluatePart(design);
    const unsupported = (detail: string): never => {
      throw new RangeError(`${detail} needs the manifold geometry kernel, which is not loaded. Reload the page to retry loading it.`);
    };
    const adds = operations.filter((operation) => operation.kind === "add");
    if (adds.length !== 1) unsupported("more than one extrude");
    const extrude = adds[0]!;
    const innerLoops: Polygon2[] = [];
    for (const operation of operations) {
      if (operation.kind === "add") continue;
      if (operation.z0_m > 0 || operation.z1_m < top_m) unsupported("a blind cut or hole");
      innerLoops.push(...operation.loops);
    }
    const outers: { ring: Polygon2; holes: Polygon2[] }[] = [];
    const profileHoles: Polygon2[] = [];
    for (const loop of extrude.loops) {
      const others = extrude.loops.filter((other) => other !== loop);
      const depth = others.filter((other) => insideRegion(loop[0]!, [other])).length;
      if (depth === 0) outers.push({ ring: ccw(loop), holes: [] });
      else if (depth === 1) profileHoles.push(loop);
      else unsupported("a profile with islands inside holes");
    }
    for (const hole of [...profileHoles, ...innerLoops]) {
      const owner = outers.find((outer) => hole.every((point) => insideRegion(point, [outer.ring])));
      if (owner === undefined) unsupported("a cut that crosses the part outline");
      owner!.holes.push(ccw(hole));
    }
    const vertices_m: { x: number; y: number; z: number }[] = [];
    const triangles: [number, number, number][] = [];
    for (const outer of outers) {
      const rings = [outer.ring, ...outer.holes];
      const base = vertices_m.length;
      const coordinates = rings.flatMap((ring) => ring.flatMap((point) => [point.x, point.y]));
      const holeIndices: number[] = [];
      let offset = outer.ring.length;
      for (const ring of outer.holes) {
        holeIndices.push(offset);
        offset += ring.length;
      }
      const cap = earcut(coordinates, holeIndices, 2);
      if (cap.length === 0) throw new RangeError("part profile could not be triangulated; check for self-crossing edges");
      for (let index = 0; index < coordinates.length; index += 2) {
        vertices_m.push({ x: coordinates[index]!, y: coordinates[index + 1]!, z: 0 });
        vertices_m.push({ x: coordinates[index]!, y: coordinates[index + 1]!, z: extrude.z1_m });
      }
      for (let index = 0; index < cap.length; index += 3) {
        const a = cap[index]!;
        let b = cap[index + 1]!, c = cap[index + 2]!;
        const area = (coordinates[b * 2]! - coordinates[a * 2]!) * (coordinates[c * 2 + 1]! - coordinates[a * 2 + 1]!) -
          (coordinates[c * 2]! - coordinates[a * 2]!) * (coordinates[b * 2 + 1]! - coordinates[a * 2 + 1]!);
        if (area < 0) [b, c] = [c, b];
        triangles.push([base + a * 2 + 1, base + b * 2 + 1, base + c * 2 + 1], [base + c * 2, base + b * 2, base + a * 2]);
      }
      let start = 0;
      rings.forEach((ring, ringIndex) => {
        for (let index = 0; index < ring.length; index += 1) {
          const a = base + (start + index) * 2;
          const b = base + (start + ((index + 1) % ring.length)) * 2;
          if (ringIndex === 0) triangles.push([a, b, b + 1], [a, b + 1, a + 1]);
          else triangles.push([a, b + 1, b], [a, a + 1, b + 1]);
        }
        start += ring.length;
      });
    }
    return { vertices_m, triangles };
  }
}

function ccw(loop: Polygon2): Polygon2 {
  return polygonArea(loop) >= 0 ? loop : [...loop].reverse();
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

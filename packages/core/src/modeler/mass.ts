import type { PartMassProperties, TriangleMesh } from "./types.js";

/**
 * Uniform-density mass properties of a closed, outward-oriented triangle
 * mesh by the divergence theorem. Each triangle (a, b, c) with the origin
 * forms a signed tetrahedron of volume D/6, where D = a · (b × c). Over
 * such a tetrahedron:
 *   ∫x dV   = D/24 (aₓ + bₓ + cₓ)
 *   ∫x² dV  = D/60 (aₓ² + bₓ² + cₓ² + aₓbₓ + aₓcₓ + bₓcₓ)
 *   ∫xy dV  = D/120 (2aₓa_y + 2bₓb_y + 2cₓc_y + aₓb_y + a_ybₓ + aₓc_y + a_ycₓ + bₓc_y + b_ycₓ)
 * (F. Tonon, "Explicit exact formulas for the 3-D tetrahedron inertia
 * tensor", J. Math. Stat. 1(1), 2005). The tensor about the origin is moved to the
 * centre of mass with the parallel-axis theorem: I_c = I_o − m(|c|²E − c cᵀ).
 */
export function meshMassProperties(mesh: TriangleMesh, density_kg_m3: number): PartMassProperties {
  let volume = 0;
  let mx = 0, my = 0, mz = 0;
  let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
  for (const [ia, ib, ic] of mesh.triangles) {
    const a = mesh.vertices_m[ia]!;
    const b = mesh.vertices_m[ib]!;
    const c = mesh.vertices_m[ic]!;
    const d = a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x);
    volume += d / 6;
    mx += (d / 24) * (a.x + b.x + c.x);
    my += (d / 24) * (a.y + b.y + c.y);
    mz += (d / 24) * (a.z + b.z + c.z);
    const square = (p: number, q: number, r: number) => p * p + q * q + r * r + p * q + p * r + q * r;
    const product = (p1: number, p2: number, q1: number, q2: number, r1: number, r2: number) =>
      2 * p1 * p2 + 2 * q1 * q2 + 2 * r1 * r2 + p1 * q2 + p2 * q1 + p1 * r2 + p2 * r1 + q1 * r2 + q2 * r1;
    xx += (d / 60) * square(a.x, b.x, c.x);
    yy += (d / 60) * square(a.y, b.y, c.y);
    zz += (d / 60) * square(a.z, b.z, c.z);
    xy += (d / 120) * product(a.x, a.y, b.x, b.y, c.x, c.y);
    xz += (d / 120) * product(a.x, a.z, b.x, b.z, c.x, c.z);
    yz += (d / 120) * product(a.y, a.z, b.y, b.z, c.y, c.z);
  }
  if (!(volume > 0)) {
    throw new RangeError("part mesh has no positive volume; check that cuts do not remove the whole part");
  }
  const mass_kg = volume * density_kg_m3;
  const cx = mx / volume;
  const cy = my / volume;
  const cz = mz / volume;
  // Second moments about the centre of mass (per unit density), then tensor form.
  const sxx = xx - volume * cx * cx;
  const syy = yy - volume * cy * cy;
  const szz = zz - volume * cz * cz;
  const sxy = xy - volume * cx * cy;
  const sxz = xz - volume * cx * cz;
  const syz = yz - volume * cy * cz;
  return {
    volume_m3: volume,
    mass_kg,
    centerOfMass_m: { x: cx, y: cy, z: cz },
    inertia_kg_m2: {
      xx: density_kg_m3 * (syy + szz),
      yy: density_kg_m3 * (sxx + szz),
      zz: density_kg_m3 * (sxx + syy),
      xy: -density_kg_m3 * sxy,
      xz: -density_kg_m3 * sxz,
      yz: -density_kg_m3 * syz,
    },
  };
}

/** Axis-aligned bounds of a mesh, metres. */
export function meshBounds(mesh: TriangleMesh): { readonly min: { x: number; y: number; z: number }; readonly max: { x: number; y: number; z: number } } {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const vertex of mesh.vertices_m) {
    min.x = Math.min(min.x, vertex.x); min.y = Math.min(min.y, vertex.y); min.z = Math.min(min.z, vertex.z);
    max.x = Math.max(max.x, vertex.x); max.y = Math.max(max.y, vertex.y); max.z = Math.max(max.z, vertex.z);
  }
  return { min, max };
}

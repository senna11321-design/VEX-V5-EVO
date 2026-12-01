import { fastenerVisuals, placeAssembly, rotationMatrix, visualMaterials, visualPart, type PlacedInstance, type RobotAssembly, type VisualExtrusion, type VisualMaterial } from "@evo/core";
import type * as ThreeModule from "three";
import type { BufferGeometry as Geometry, Group, MeshStandardMaterial as Material } from "three";

type Three = typeof ThreeModule;
type MergeGeometries = (geometries: Geometry[], useGroups?: boolean) => Geometry | null;

/** Small deterministic generator for the brushed-metal texture (no Math.random). */
function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * Shared drawing of detailed part models (core `visualPart`) for the builder
 * view and the field view: materials from data/builder-visuals.json, one
 * merged geometry per part type and material, cached and reused.
 */
export function createPartMeshes(THREE: Three, mergeGeometries: MergeGeometries) {
  const brushed = (() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext("2d");
    if (g === null) return null;
    const random = lcg(7);
    g.fillStyle = "#808080";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i += 1) {
      const shade = Math.round(96 + random() * 64);
      g.fillStyle = `rgb(${shade},${shade},${shade})`;
      g.fillRect(random() * 256, random() * 256, 40 + random() * 160, 1);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    // Extrusion UVs are in metres: one tile every 40 mm.
    texture.repeat.set(25, 25);
    return texture;
  })();
  const materials = new Map<string, Material>();
  const material = (key: VisualMaterial, selected = false): Material => {
    const id = `${key}:${selected}`;
    let found = materials.get(id);
    if (found === undefined) {
      const spec = visualMaterials[key];
      found = new THREE.MeshStandardMaterial({ color: spec.color, metalness: spec.metalness, roughness: spec.roughness, ...(spec.brushed && brushed !== null ? { roughnessMap: brushed } : {}) });
      if (selected) found.emissive = new THREE.Color(0x6b4a00);
      materials.set(id, found);
    }
    return found;
  };

  const extrusionGeometry = (e: VisualExtrusion): Geometry => {
    const shape = new THREE.Shape(e.shape.map((p) => new THREE.Vector2(p.x, p.y)));
    shape.holes = e.holes.map((hole) => new THREE.Path(hole.map((p) => new THREE.Vector2(p.x, p.y))));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: e.depth, bevelEnabled: false, curveSegments: 1 });
    const u = new THREE.Vector3(e.u.x, e.u.y, e.u.z);
    const v = new THREE.Vector3(e.v.x, e.v.y, e.v.z);
    const n = new THREE.Vector3().crossVectors(u, v);
    geometry.applyMatrix4(new THREE.Matrix4().makeBasis(u, v, n).setPosition(e.origin.x, e.origin.y, e.origin.z));
    return geometry;
  };

  /** One merged geometry per material for a list of extrusions. */
  const merged = (extrusions: readonly VisualExtrusion[]): Map<VisualMaterial, Geometry> => {
    const byMaterial = new Map<VisualMaterial, Geometry[]>();
    for (const e of extrusions) byMaterial.set(e.material, [...(byMaterial.get(e.material) ?? []), extrusionGeometry(e)]);
    const out = new Map<VisualMaterial, Geometry>();
    for (const [key, parts] of byMaterial) {
      const one = parts.length === 1 ? parts[0]! : mergeGeometries(parts.map((part) => (part.index === null ? part : part.toNonIndexed())), false);
      if (parts.length > 1) parts.forEach((part) => part.dispose());
      if (one !== null) out.set(key, one);
    }
    return out;
  };

  const modelCache = new Map<string, Map<VisualMaterial, Geometry>>();
  /** Cached geometry for one placed instance's model, or null (custom parts, fasteners). */
  const instanceGeometries = (item: PlacedInstance): Map<VisualMaterial, Geometry> | null => {
    const model = item.definition === null ? null : visualPart(item.definition, item.instance.cutToHoles);
    if (model === null) return null;
    let geometries = modelCache.get(model.key);
    if (geometries === undefined) {
      geometries = merged(model.extrusions);
      modelCache.set(model.key, geometries);
    }
    return geometries;
  };

  const instanceMatrix = (item: PlacedInstance) => {
    const m = rotationMatrix(item.instance.rotation);
    const p = item.instance.position_m;
    const placed = new THREE.Matrix4().set(m[0][0], m[0][1], m[0][2], p.x, m[1][0], m[1][1], m[1][2], p.y, m[2][0], m[2][1], m[2][2], p.z, 0, 0, 0, 1);
    const joint = item.jointMotion;
    if (joint === undefined) return placed;
    // Joint motion acts on the placed part: world = J · placed.
    const r = joint.r;
    return new THREE.Matrix4().set(r[0][0], r[0][1], r[0][2], joint.t.x, r[1][0], r[1][1], r[1][2], joint.t.y, r[2][0], r[2][1], r[2][2], joint.t.z, 0, 0, 0, 1).multiply(placed);
  };

  /** A whole robot in its assembly coordinates (parts, screws and nuts); custom parts as boxes. */
  const robotGroup = (assembly: RobotAssembly): Group => {
    const group = new THREE.Group();
    const placed = placeAssembly(assembly);
    for (const item of placed) {
      const geometries = instanceGeometries(item);
      if (geometries === null) {
        for (const box of item.worldBoxes) {
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z), material("custom"));
          mesh.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2);
          group.add(mesh);
        }
        continue;
      }
      const transform = instanceMatrix(item);
      for (const [key, geometry] of geometries) {
        const mesh = new THREE.Mesh(geometry, material(key));
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(transform);
        // Lets a view move this part with its joint: matrix = J · base.
        mesh.userData = { instanceId: item.instance.id, base: transform.clone() };
        mesh.castShadow = true;
        group.add(mesh);
      }
    }
    for (const [key, geometry] of merged(fastenerVisuals(assembly, placed))) {
      const mesh = new THREE.Mesh(geometry, material(key));
      mesh.castShadow = true;
      group.add(mesh);
    }
    return group;
  };

  return {
    material,
    merged,
    instanceGeometries,
    instanceMatrix,
    robotGroup,
    dispose() {
      modelCache.forEach((geometries) => geometries.forEach((geometry) => geometry.dispose()));
      materials.forEach((entry) => entry.dispose());
      brushed?.dispose();
    },
  };
}

export type PartMeshes = ReturnType<typeof createPartMeshes>;

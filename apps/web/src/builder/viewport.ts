import type { BufferGeometry as Geometry } from "three";
import { fastenerVisuals, rotationMatrix, visualMaterials, visualPart, type PlacedInstance, type RobotAssembly, type VisualExtrusion, type VisualMaterial } from "@evo/core";

export interface BuilderViewport {
  /** Redraws the robot. `assembly` supplies fasteners for the detailed view. */
  update(placed: readonly PlacedInstance[], selectedId: string | null, assembly?: RobotAssembly): void;
  /** Detailed part models (true) or the simple checked boxes (false). */
  setDetailed(detailed: boolean): void;
  dispose(): void;
}

export type ViewportFactory = (container: HTMLElement, onPick: (instanceId: string) => void) => Promise<BuilderViewport | null>;

/** Small deterministic generator for the brushed-metal texture (no Math.random). */
function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * three.js view (ADR 0004), loaded lazily. Draws detailed part models from
 * `visualPart` (holes, teeth, rollers, screws) with metal and plastic
 * materials, or the simple checked boxes. Geometry is built once per part
 * type and reused. Renders on demand. Returns null when WebGL is unavailable.
 */
export const createThreeViewport: ViewportFactory = async (container, onPick) => {
  const probe = document.createElement("canvas");
  if (probe.getContext("webgl2") === null && probe.getContext("webgl") === null) return null;
  const THREE = await import("three");
  const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
  const { RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js");
  const { mergeGeometries } = await import("three/examples/jsm/utils/BufferGeometryUtils.js");
  type Material = InstanceType<typeof THREE.MeshStandardMaterial>;

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.append(renderer.domElement);
  renderer.domElement.setAttribute("aria-hidden", "true");
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14181e);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  scene.environmentIntensity = 0.55;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 0.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(0.6, -0.8, 1.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -0.6, right: 0.6, top: 0.6, bottom: -0.6, near: 0.1, far: 4 });
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.ShadowMaterial({ opacity: 0.35 }));
  ground.receiveShadow = true;
  scene.add(ground);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.005, 20);
  // World +Z is up (docs/CONVENTIONS.md).
  camera.up.set(0, 0, 1);
  camera.position.set(0.9, -0.9, 0.7);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.addEventListener("change", () => render());
  const group = new THREE.Group();
  scene.add(group);
  scene.add(new THREE.GridHelper(1.2, 24, 0x445566, 0x2a3340).rotateX(Math.PI / 2));
  const raycaster = new THREE.Raycaster();
  let framed = false;
  let detailed = true;
  let last: { placed: readonly PlacedInstance[]; selectedId: string | null; assembly?: RobotAssembly } | null = null;

  // ---------- materials (data/builder-visuals.json) ----------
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
  const material = (key: VisualMaterial, selected: boolean): Material => {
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

  // ---------- geometry ----------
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
      const one = parts.length === 1 ? parts[0]! : mergeGeometries(parts.map((part) => part.index === null ? part : part.toNonIndexed()), false);
      if (parts.length > 1) parts.forEach((part) => part.dispose());
      if (one !== null) out.set(key, one);
    }
    return out;
  };
  const modelCache = new Map<string, Map<VisualMaterial, Geometry>>();
  let fastenerGeometry: Geometry[] = [];

  const render = () => renderer.render(scene, camera);
  const resize = () => {
    const { width, height } = container.getBoundingClientRect();
    renderer.setSize(Math.max(width, 1), Math.max(height, 1));
    camera.aspect = Math.max(width, 1) / Math.max(height, 1);
    camera.updateProjectionMatrix();
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  renderer.domElement.addEventListener("pointerdown", (event) => {
    const rect = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera);
    const hit = raycaster.intersectObjects(group.children, true).find((entry) => typeof entry.object.userData.instanceId === "string");
    if (hit !== undefined) onPick(hit.object.userData.instanceId as string);
  });

  const clear = () => {
    for (const child of [...group.children]) {
      group.remove(child);
      // Cached part geometry and shared materials are reused; only per-update objects are freed.
      if (child.userData.disposable === true && (child instanceof THREE.Mesh || child instanceof THREE.LineSegments)) {
        child.geometry.dispose();
        (child.material as InstanceType<typeof THREE.Material>).dispose();
      }
    }
    fastenerGeometry.forEach((geometry) => geometry.dispose());
    fastenerGeometry = [];
  };

  const drawBoxes = (item: PlacedInstance, selected: boolean) => {
    const family = item.definition?.family ?? "custom";
    const color = family === "motor" || family === "brain" || family === "battery" || family === "radio" ? 0xc9463d : family === "wheel" || family === "gear" ? 0x2b2f36 : family === "licensePlate" ? 0xd9d9d9 : 0x9aa7b5;
    for (const box of item.worldBoxes) {
      const size = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z] as const;
      const geometry = new THREE.BoxGeometry(...size);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, metalness: 0.3, roughness: 0.6 }));
      mesh.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2);
      mesh.userData = { instanceId: item.instance.id, disposable: true };
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: selected ? 0xffd27a : 0x101418, linewidth: selected ? 3 : 1 }));
      edges.userData = { disposable: true };
      edges.position.copy(mesh.position);
      if (selected) edges.scale.setScalar(1.02);
      group.add(mesh, edges);
    }
  };

  const drawDetailed = (item: PlacedInstance, selected: boolean): boolean => {
    const model = item.definition === null ? null : visualPart(item.definition, item.instance.cutToHoles);
    if (model === null) return false;
    let geometries = modelCache.get(model.key);
    if (geometries === undefined) {
      geometries = merged(model.extrusions);
      modelCache.set(model.key, geometries);
    }
    const m = rotationMatrix(item.instance.rotation);
    const p = item.instance.position_m;
    const transform = new THREE.Matrix4().set(m[0][0], m[0][1], m[0][2], p.x, m[1][0], m[1][1], m[1][2], p.y, m[2][0], m[2][1], m[2][2], p.z, 0, 0, 0, 1);
    for (const [key, geometry] of geometries) {
      const mesh = new THREE.Mesh(geometry, material(key, selected));
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(transform);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { instanceId: item.instance.id };
      group.add(mesh);
    }
    if (selected) {
      for (const box of item.worldBoxes) {
        const helper = new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(box.min.x, box.min.y, box.min.z), new THREE.Vector3(box.max.x, box.max.y, box.max.z)), 0xffd27a);
        helper.userData = { disposable: true };
        group.add(helper);
      }
    }
    return true;
  };

  const draw = () => {
    if (last === null) return;
    clear();
    for (const item of last.placed) {
      const selected = item.instance.id === last.selectedId;
      if (!detailed || !drawDetailed(item, selected)) drawBoxes(item, selected);
    }
    if (detailed && last.assembly !== undefined) {
      for (const [key, geometry] of merged(fastenerVisuals(last.assembly, last.placed))) {
        fastenerGeometry.push(geometry);
        const mesh = new THREE.Mesh(geometry, material(key, false));
        mesh.castShadow = true;
        group.add(mesh);
      }
    }
    if (!framed && last.placed.length > 0) {
      // Frame the robot: back the camera off along its current direction until the bounding sphere fits.
      const sphere = new THREE.Box3().setFromObject(group).getBoundingSphere(new THREE.Sphere());
      const direction = camera.position.clone().sub(controls.target).normalize();
      const distance = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2)) * 1.15;
      controls.target.copy(sphere.center);
      camera.position.copy(sphere.center).addScaledVector(direction, distance);
      controls.update();
      framed = true;
    }
    render();
  };

  return {
    update(placed, selectedId, assembly) {
      last = { placed, selectedId, assembly };
      draw();
    },
    setDetailed(value) {
      if (value === detailed) return;
      detailed = value;
      draw();
    },
    dispose() {
      clear();
      modelCache.forEach((geometries) => geometries.forEach((geometry) => geometry.dispose()));
      materials.forEach((entry) => entry.dispose());
      brushed?.dispose();
      environment.dispose();
      pmrem.dispose();
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
};

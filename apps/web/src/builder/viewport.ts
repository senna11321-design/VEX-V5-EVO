import type { BufferGeometry as Geometry } from "three";
import { fastenerVisuals, type PlacedInstance, type RobotAssembly } from "@evo/core";
import { createPartMeshes } from "../three/part-meshes.js";

export interface BuilderViewport {
  /** Redraws the robot. `assembly` supplies fasteners for the detailed view. */
  update(placed: readonly PlacedInstance[], selectedId: string | null, assembly?: RobotAssembly): void;
  /** Detailed part models (true) or the simple checked boxes (false). */
  setDetailed(detailed: boolean): void;
  dispose(): void;
}

export type ViewportFactory = (container: HTMLElement, onPick: (instanceId: string) => void) => Promise<BuilderViewport | null>;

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

  const parts = createPartMeshes(THREE, mergeGeometries);
  const { material, merged } = parts;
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
    const geometries = parts.instanceGeometries(item);
    if (geometries === null) return false;
    const transform = parts.instanceMatrix(item);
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
      parts.dispose();
      environment.dispose();
      pmrem.dispose();
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
};

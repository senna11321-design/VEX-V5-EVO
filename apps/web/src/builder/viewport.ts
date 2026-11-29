import type { PlacedInstance } from "@evo/core";

export interface BuilderViewport {
  update(placed: readonly PlacedInstance[], selectedId: string | null): void;
  dispose(): void;
}

export type ViewportFactory = (container: HTMLElement, onPick: (instanceId: string) => void) => Promise<BuilderViewport | null>;

/**
 * three.js view (ADR 0004), loaded lazily. Renders each part's boxes with
 * edge outlines; the selected part gets thick outlines. Renders on demand.
 * Returns null when WebGL is unavailable.
 */
export const createThreeViewport: ViewportFactory = async (container, onPick) => {
  const probe = document.createElement("canvas");
  if (probe.getContext("webgl2") === null && probe.getContext("webgl") === null) return null;
  const THREE = await import("three");
  const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  container.append(renderer.domElement);
  renderer.domElement.setAttribute("aria-hidden", "true");
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14181e);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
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
    const hit = raycaster.intersectObjects(group.children, false).find((entry) => typeof entry.object.userData.instanceId === "string");
    if (hit !== undefined) onPick(hit.object.userData.instanceId as string);
  });

  return {
    update(placed, selectedId) {
      for (const child of [...group.children]) {
        group.remove(child);
        if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
          child.geometry.dispose();
          (child.material as InstanceType<typeof THREE.Material>).dispose();
        }
      }
      for (const item of placed) {
        const selected = item.instance.id === selectedId;
        const family = item.definition?.family ?? "custom";
        const color = family === "motor" || family === "brain" || family === "battery" || family === "radio" ? 0xc9463d : family === "wheel" || family === "gear" ? 0x2b2f36 : family === "licensePlate" ? 0xd9d9d9 : 0x9aa7b5;
        for (const box of item.worldBoxes) {
          const size = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z] as const;
          const geometry = new THREE.BoxGeometry(...size);
          const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, metalness: 0.3, roughness: 0.6 }));
          mesh.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2);
          mesh.userData.instanceId = item.instance.id;
          const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: selected ? 0xffd27a : 0x101418, linewidth: selected ? 3 : 1 }));
          edges.position.copy(mesh.position);
          if (selected) edges.scale.setScalar(1.02);
          group.add(mesh, edges);
        }
      }
      if (!framed && placed.length > 0) {
        const bounds = new THREE.Box3().setFromObject(group);
        controls.target.copy(bounds.getCenter(new THREE.Vector3()));
        controls.update();
        framed = true;
      }
      render();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
};

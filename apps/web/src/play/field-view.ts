import { instanceTransforms, jointOfInstance, overrideGame, type FieldSnapshot, type RobotAssembly, type RobotDriveSpec } from "@evo/core";
import type { Group, Matrix4, Mesh, MeshStandardMaterial } from "three";
import { createPartMeshes } from "../three/part-meshes.js";

export interface FieldView {
  render(snapshot: FieldSnapshot): void;
  dispose(): void;
}

export interface ViewRobot {
  readonly id: string;
  readonly assembly: RobotAssembly;
  readonly spec: RobotDriveSpec;
}

const game = overrideGame;
const el = game.elements;
const FIELD = game.field.insideSize_m;
// Appearance-only colours for field elements (not VEX trade dress).
const COLOURS = { tile: 0x6d727a, seam: 0x3a3f46, wall: 0xc9ced4, tape: 0xf2f2f2, red: 0xc8102e, blue: 0x0057b8, yellow: 0xf2c200, neutralGoal: 0x2a2d33, cupOpaque: 0x5a5f66, cupClear: 0xdde6ee };

/**
 * three.js view of the Override field (ADR 0004). Field elements are our own
 * simple models at the Appendix A sizes; robots use the detailed part models.
 * Returns null when WebGL is unavailable.
 */
export async function createFieldView(container: HTMLElement, robots: readonly ViewRobot[]): Promise<FieldView | null> {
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
  container.append(renderer.domElement);
  renderer.domElement.setAttribute("aria-hidden", "true");
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14181e);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  scene.environmentIntensity = 0.55;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 0.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(FIELD / 2 + 1, FIELD / 2 - 1.5, 4);
  sun.target.position.set(FIELD / 2, FIELD / 2, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 0.5, far: 8 });
  scene.add(sun, sun.target);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.02, 30);
  camera.up.set(0, 0, 1);
  // Audience view: from in front of the field (−y), looking at the centre.
  camera.position.set(FIELD / 2, -2.2, 3.4);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(FIELD / 2, FIELD / 2, 0);
  controls.update();

  const std = (color: number, extra: Partial<{ metalness: number; roughness: number; transparent: boolean; opacity: number }> = {}) =>
    new THREE.MeshStandardMaterial({ color, metalness: 0.05, roughness: 0.7, ...extra });
  const box = (size: [number, number, number], at: [number, number, number], material: InstanceType<typeof THREE.Material>) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...at);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh;
  };

  // ---------- static field ----------
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(FIELD, FIELD), std(COLOURS.tile, { roughness: 0.95 }));
  floor.position.set(FIELD / 2, FIELD / 2, 0);
  floor.receiveShadow = true;
  scene.add(floor);
  const seams: number[] = [];
  for (let i = 1; i < 6; i += 1) {
    const s = (i * FIELD) / 6;
    seams.push(s, 0, 0.0005, s, FIELD, 0.0005, 0, s, 0.0005, FIELD, s, 0.0005);
  }
  const seamGeometry = new THREE.BufferGeometry();
  seamGeometry.setAttribute("position", new THREE.Float32BufferAttribute(seams, 3));
  scene.add(new THREE.LineSegments(seamGeometry, new THREE.LineBasicMaterial({ color: COLOURS.seam })));

  const wallT = 0.0508;
  const wallH = game.field.wallHeight_m;
  const wall = std(COLOURS.wall, { metalness: 0.6, roughness: 0.4 });
  box([wallT, FIELD + 2 * wallT, wallH], [-wallT / 2, FIELD / 2, wallH / 2], wall);
  box([wallT, FIELD + 2 * wallT, wallH], [FIELD + wallT / 2, FIELD / 2, wallH / 2], wall);
  box([FIELD, wallT, wallH], [FIELD / 2, -wallT / 2, wallH / 2], wall);
  box([FIELD, wallT, wallH], [FIELD / 2, FIELD + wallT / 2, wallH / 2], wall);

  // Tape: the Midfield diamond, both diagonals outside it (Autonomous Line is the x + y = size one).
  const tape = std(COLOURS.tape, { roughness: 0.8 });
  const strip = (x0: number, y0: number, x1: number, y1: number, width: number, material = tape) => {
    const length = Math.hypot(x1 - x0, y1 - y0);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(length, width), material);
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0.001);
    mesh.rotation.z = Math.atan2(y1 - y0, x1 - x0);
    mesh.receiveShadow = true;
    scene.add(mesh);
  };
  const v = game.field.midfield.vertices.map((p) => [p.x_m, p.y_m] as const);
  const tw = game.field.midfield.tapeWidth_m;
  for (let i = 0; i < 4; i += 1) strip(v[i]![0], v[i]![1], v[(i + 1) % 4]![0], v[(i + 1) % 4]![1], tw);
  const c = v[0]![1];
  const d = c - v[0]![0];
  // Diagonals meet the diamond at the middle of its sides.
  const lineWidth = game.field.autonomousLine.widthOverall_m;
  const corner = 0.30;
  strip(corner, FIELD - corner, c - d / 2, c + d / 2, lineWidth / 3);
  strip(c + d / 2, c - d / 2, FIELD - corner, corner, lineWidth / 3);
  strip(corner, corner, c - d / 2, c - d / 2, tw);
  strip(c + d / 2, c + d / 2, FIELD - corner, FIELD - corner, tw);

  // Goals: octagonal prisms coloured by kind.
  for (const goal of game.field.goals) {
    const height = el.goal.heights_m[goal.kind as keyof typeof el.goal.heights_m];
    const colour = goal.kind === "alliance-red" ? COLOURS.red : goal.kind === "alliance-blue" ? COLOURS.blue : COLOURS.neutralGoal;
    const r = el.goal.halfWidth_m / Math.cos(Math.PI / 8);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.75, r, height, 8), std(colour, { roughness: 0.5 }));
    mesh.rotation.x = Math.PI / 2;
    mesh.rotation.y = Math.PI / 8;
    mesh.position.set(goal.x_m, goal.y_m, height / 2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    const opening = new THREE.Mesh(new THREE.CircleGeometry(el.goal.openingDiameter_m / 2, 24), std(0x0b0c0e));
    opening.position.set(goal.x_m, goal.y_m, height + 0.0005);
    scene.add(opening);
  }
  for (const loader of game.field.loaders) {
    box([0.095, 0.095, 0.37], [loader.x_m, loader.y_m, 0.185], std(loader.alliance === "red" ? COLOURS.red : COLOURS.blue, { roughness: 0.5 }));
  }
  const toggleMeshes = new Map<string, Mesh>();
  for (const toggle of game.field.toggles) {
    const along = toggle.x_m === 0 || toggle.x_m === FIELD;
    const size: [number, number, number] = along ? [el.toggle.faceWidth_m, el.toggle.length_m, el.toggle.faceWidth_m] : [el.toggle.length_m, el.toggle.faceWidth_m, el.toggle.faceWidth_m];
    const x = toggle.x_m === 0 ? -wallT / 2 : toggle.x_m === FIELD ? FIELD + wallT / 2 : toggle.x_m;
    const y = toggle.y_m === 0 ? -wallT / 2 : toggle.y_m === FIELD ? FIELD + wallT / 2 : toggle.y_m;
    toggleMeshes.set(toggle.quadrant, box(size, [x, y, wallH + el.toggle.faceWidth_m / 2], std(COLOURS.yellow, { roughness: 0.5 })));
  }

  // ---------- game objects ----------
  const halfColour = (c: string) => (c === "red" ? COLOURS.red : c === "blue" ? COLOURS.blue : COLOURS.yellow);
  const materials = new Map<number, MeshStandardMaterial>();
  const colourMaterial = (colour: number, transparent = false) => {
    const key = colour + (transparent ? 0.5 : 0);
    let m = materials.get(key);
    if (m === undefined) {
      m = std(colour, transparent ? { transparent: true, opacity: 0.35, roughness: 0.2 } : { roughness: 0.45 });
      materials.set(key, m);
    }
    return m;
  };
  const pinHalf = new THREE.CylinderGeometry(el.pin.endDiameter_m / 2, el.pin.flangeDiameter_m / 2, el.pin.length_m / 2, 16);
  pinHalf.rotateX(Math.PI / 2);
  const cupHalf = new THREE.CylinderGeometry(el.cup.endDiameter_m / 2, el.cup.waistDiameter_m / 2, el.cup.height_m / 2, 20, 1, true);
  cupHalf.rotateX(Math.PI / 2);
  const objectGroups = new Map<string, Group>();
  const objectGroup = (id: string, kind: "pin" | "cup", halves?: readonly string[], opaqueHalf?: 0 | 1) => {
    let group = objectGroups.get(id);
    if (group !== undefined) return group;
    group = new THREE.Group();
    for (const half of [0, 1] as const) {
      const sign = half === 0 ? -1 : 1;
      if (kind === "pin") {
        const mesh = new THREE.Mesh(pinHalf, colourMaterial(halfColour(halves![half]!)));
        // Each half tapers from the middle flange to its end.
        // The lower half is the same taper turned upside down.
        if (half === 0) mesh.rotation.x = Math.PI;
        mesh.position.z = (sign * el.pin.length_m) / 4;
        mesh.castShadow = true;
        group.add(mesh);
      } else {
        const opaque = opaqueHalf === half;
        const mesh = new THREE.Mesh(cupHalf, colourMaterial(opaque ? COLOURS.cupOpaque : COLOURS.cupClear, !opaque));
        (mesh.material as MeshStandardMaterial).side = THREE.DoubleSide;
        if (half === 0) mesh.rotation.x = Math.PI;
        mesh.position.z = (sign * el.cup.height_m) / 4;
        mesh.castShadow = opaque;
        group.add(mesh);
      }
    }
    scene.add(group);
    objectGroups.set(id, group);
    return group;
  };

  // ---------- robots ----------
  const parts = createPartMeshes(THREE, mergeGeometries);
  const robotGroups = new Map<string, Group>();
  const movingMeshes = new Map<string, Mesh[]>();
  const lastJoints = new Map<string, string>();
  const joint = new THREE.Matrix4();
  for (const robot of robots) {
    const outer = new THREE.Group();
    const inner = parts.robotGroup(robot.assembly);
    // Meshes of parts that move with a joint, to update every frame.
    const moving = jointOfInstance(robot.assembly);
    movingMeshes.set(robot.id, inner.children.filter((child): child is Mesh => (child as Mesh).isMesh === true && moving.has((child.userData as { instanceId?: string }).instanceId ?? "")));
    inner.position.set(robot.spec.assemblyOffset_m.x, robot.spec.assemblyOffset_m.y, robot.spec.assemblyOffset_m.z);
    outer.add(inner);
    scene.add(outer);
    robotGroups.set(robot.id, outer);
  }

  const draw = () => renderer.render(scene, camera);
  controls.addEventListener("change", draw);
  const resize = () => {
    const { width, height } = container.getBoundingClientRect();
    renderer.setSize(Math.max(width, 1), Math.max(height, 1));
    camera.aspect = Math.max(width, 1) / Math.max(height, 1);
    camera.updateProjectionMatrix();
    draw();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  return {
    render(snapshot) {
      for (const o of snapshot.objects) {
        const group = objectGroup(o.id, o.kind, o.halves, o.opaqueHalf);
        group.position.set(o.position_m.x, o.position_m.y, o.position_m.z);
        group.quaternion.set(o.rotation.x, o.rotation.y, o.rotation.z, o.rotation.w);
      }
      for (const robot of snapshot.robots) {
        const group = robotGroups.get(robot.id);
        const spec = robots.find((r) => r.id === robot.id)?.spec;
        if (group === undefined || spec === undefined) continue;
        // The body sits at the chassis centre; the robot frame origin is on the ground beneath it.
        group.position.set(robot.position_m.x, robot.position_m.y, robot.position_m.z - spec.halfExtents_m.z);
        group.quaternion.set(robot.rotation.x, robot.rotation.y, robot.rotation.z, robot.rotation.w);
        const meshes = movingMeshes.get(robot.id) ?? [];
        const key = JSON.stringify(robot.joints);
        if (meshes.length > 0 && lastJoints.get(robot.id) !== key) {
          lastJoints.set(robot.id, key);
          const assembly = robots.find((r) => r.id === robot.id)!.assembly;
          const transforms = instanceTransforms(assembly, robot.joints);
          for (const mesh of meshes) {
            const data = mesh.userData as { instanceId: string; base: Matrix4 };
            const t = transforms.get(data.instanceId);
            if (t === undefined) continue;
            const r = t.r;
            joint.set(r[0][0], r[0][1], r[0][2], t.t.x, r[1][0], r[1][1], r[1][2], t.t.y, r[2][0], r[2][1], r[2][2], t.t.z, 0, 0, 0, 1);
            mesh.matrix.multiplyMatrices(joint, data.base);
          }
        }
      }
      for (const [quadrant, mesh] of toggleMeshes) {
        const setting = snapshot.toggles[quadrant as keyof typeof snapshot.toggles];
        (mesh.material as MeshStandardMaterial).color.setHex(setting === "red" ? COLOURS.red : setting === "blue" ? COLOURS.blue : COLOURS.yellow);
      }
      draw();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      parts.dispose();
      materials.forEach((m) => m.dispose());
      environment.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

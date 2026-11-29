import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";
import { evaluatePart } from "./features.js";
import type { Polygon2 } from "./sketch.js";
import type { PartDesign, PartGeometryBackend, TriangleMesh } from "./types.js";
import { validatePartDesign } from "./part.js";

/** Metres to the millimetre working units used inside the kernel, where Clipper2 precision is tuned. */
const MM_PER_M = 1000;

export interface ManifoldLoadOptions {
  /** Returns the URL of `manifold.wasm`; needed by bundlers that relocate assets. */
  readonly locateFile?: () => string;
}

let loading: Promise<ManifoldToplevel> | undefined;

/** Lazily loads the manifold-3d WASM kernel once, then builds a backend. */
export async function loadManifoldBackend(options: ManifoldLoadOptions = {}): Promise<ManifoldBackend> {
  loading ??= import("manifold-3d").then(async ({ default: factory }) => {
    const module = await factory(options.locateFile === undefined ? undefined : { locateFile: options.locateFile });
    module.setup();
    return module;
  });
  return new ManifoldBackend(await loading);
}

/**
 * Builds prismatic parts with manifold-3d: each operation's even-odd
 * cross-section is extruded along +Z and added or subtracted in feature
 * order. Consecutive subtractions are unioned first and removed once.
 * Output is guaranteed manifold (closed, consistently oriented).
 */
export class ManifoldBackend implements PartGeometryBackend {
  public readonly id = "evo.manifold-3d.v1";

  public constructor(private readonly kernel: ManifoldToplevel) {}

  public buildMesh(design: PartDesign): TriangleMesh {
    validatePartDesign(design);
    const { operations } = evaluatePart(design);
    const owned: (Manifold | CrossSection)[] = [];
    const keep = <T extends Manifold | CrossSection>(value: T): T => {
      owned.push(value);
      return value;
    };
    try {
      // Fast path: one extrude and only through cuts is a single 2D boolean
      // followed by one extrusion; it gives the same solid as the 3D path.
      const adds = operations.filter((operation) => operation.kind === "add");
      if (adds.length === 1 && operations.every((operation) => operation.kind === "add" || (operation.z0_m <= 0 && operation.z1_m >= adds[0]!.z1_m))) {
        const base = keep(new this.kernel.CrossSection(adds[0]!.loops.map(toContour), "EvenOdd"));
        const tools = operations.filter((operation) => operation.kind === "subtract")
          .map((operation) => keep(new this.kernel.CrossSection(operation.loops.map(toContour), "EvenOdd")));
        const profile = tools.length === 0 ? base : keep(base.subtract(keep(this.kernel.CrossSection.union(tools))));
        return toTriangleMesh(keep(profile.extrude(adds[0]!.z1_m * MM_PER_M)));
      }
      let solid: Manifold | undefined;
      let pending: Manifold[] = [];
      const flush = (): void => {
        if (pending.length === 0 || solid === undefined) return;
        const tool = pending.length === 1 ? pending[0]! : keep(this.kernel.Manifold.union(pending));
        solid = keep(solid.subtract(tool));
        pending = [];
      };
      for (const operation of operations) {
        const section = keep(new this.kernel.CrossSection(operation.loops.map(toContour), "EvenOdd"));
        const prism = keep(keep(section.extrude((operation.z1_m - operation.z0_m) * MM_PER_M)).translate([0, 0, operation.z0_m * MM_PER_M]));
        if (operation.kind === "add") {
          flush();
          solid = solid === undefined ? prism : keep(solid.add(prism));
        } else {
          pending.push(prism);
        }
      }
      flush();
      if (solid === undefined || solid.isEmpty()) {
        throw new RangeError("the features remove the whole part; reduce the cuts or enlarge the extrude");
      }
      return toTriangleMesh(solid);
    } finally {
      // WASM objects are not garbage-collected; free every intermediate.
      for (const value of owned) value.delete();
    }
  }
}

function toTriangleMesh(solid: Manifold): TriangleMesh {
  if (solid.isEmpty()) throw new RangeError("the features remove the whole part; reduce the cuts or enlarge the extrude");
  const mesh = solid.getMesh();
  const stride = mesh.numProp;
  const vertices_m = Array.from({ length: mesh.vertProperties.length / stride }, (_, index) => ({
    x: mesh.vertProperties[index * stride]! / MM_PER_M,
    y: mesh.vertProperties[index * stride + 1]! / MM_PER_M,
    z: mesh.vertProperties[index * stride + 2]! / MM_PER_M,
  }));
  const triangles = Array.from({ length: mesh.triVerts.length / 3 }, (_, index) => [
    mesh.triVerts[index * 3]!,
    mesh.triVerts[index * 3 + 1]!,
    mesh.triVerts[index * 3 + 2]!,
  ] as const);
  return { vertices_m, triangles };
}

function toContour(loop: Polygon2): [number, number][] {
  return loop.map((point) => [point.x * MM_PER_M, point.y * MM_PER_M]);
}

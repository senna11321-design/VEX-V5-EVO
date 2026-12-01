import partData from "../../data/parts/v5-parts.json";
import kitData from "../../data/kits/v5-classroom-super-kit-276-7120.json";
import kit7130Data from "../../data/kits/vex-v5-competition-starter-kit-276-7130.json";
import kit7140Data from "../../data/kits/vex-v5-competition-super-kit-276-7140.json";
import pneumaticsKitData from "../../data/kits/v5-pneumatics-kit-276-8750.json";
import defaultsData from "../../data/builder-defaults.json";
import type { Vector3 } from "../physics/types.js";

export type ValueStatus = "published" | "derived" | "placeholder";

/** A physical value with provenance (see `data/parts/v5-parts.json` → `statusMeaning`). */
export interface SourcedValue {
  readonly value: number;
  readonly status: ValueStatus;
  readonly source?: string;
  readonly note?: string;
}

export type PartFamily =
  | "channel" | "angle" | "plate" | "standoff" | "spacer" | "shaft" | "wheel" | "gear"
  | "brain" | "battery" | "radio" | "motor" | "licensePlate" | "screw" | "nut"
  | "claw" | "roller" | "pneumatic";

export interface PartDefinition {
  readonly id: string;
  readonly name: string;
  readonly family: PartFamily;
  readonly material: string;
  readonly v5Legal: boolean;
  readonly electronic: boolean;
  readonly cuttable: boolean;
  readonly notInKit?: boolean;
  readonly mass_kg: SourcedValue;
  readonly thickness_m?: SourcedValue;
  readonly profileHoles?: readonly number[];
  readonly lengthHoles?: number;
  readonly widthHoles?: number;
  readonly lipHeight_m?: SourcedValue;
  readonly length_m?: SourcedValue;
  readonly width_m?: SourcedValue;
  readonly diameter_m?: SourcedValue;
  readonly size_m?: readonly SourcedValue[];
  readonly motorPower_W?: SourcedValue;
  readonly threadDiameter_m?: SourcedValue;
  readonly teeth?: number;
  readonly locking?: boolean;
  readonly mountHoles?: { readonly status: ValueStatus; readonly note: string };
  readonly outputHole?: { readonly status: ValueStatus; readonly note: string };
}

export interface KitItem {
  readonly partId: string;
  readonly name: string;
  readonly quantity: number;
  readonly category: string;
}

export const partLibrary = partData.parts as readonly PartDefinition[];
export interface KitContents {
  readonly sku: string;
  readonly name: string;
  readonly source: string;
  readonly items: readonly KitItem[];
}

/** The 276-7120 Classroom Super Kit, the default kit for new robots. */
export const kitContents = kitData as KitContents;
/** Every kit a robot can be built from, by SKU (data/kits). */
export const kits: readonly KitContents[] = [kitContents, kit7130Data as KitContents, kit7140Data as KitContents];

/** Add-on kits a robot may use on top of its base kit: the V5 Pneumatics Kit (276-8750). */
export const addOnKits: readonly KitContents[] = [pneumaticsKitData as KitContents];

export function findKit(sku: string): KitContents | undefined {
  return kits.find((kit) => kit.sku === sku);
}

/** The kit a robot is built from; unknown SKUs fall back to the default kit. */
export function kitFor(assembly: { readonly kit?: string }): KitContents {
  return (assembly.kit === undefined ? undefined : findKit(assembly.kit)) ?? kitContents;
}

/** The nut kit screws use: Keps where the kit has them, else Nylock, else hex (the 276-7130/7140 kits have no Keps nuts). */
export function kitNutId(kit: KitContents): string {
  return ["kit.no8-32-keps-nuts", "kit.no8-32-nylock-nuts", "kit.no8-32-hex-nuts"].find((id) => kitQuantity(kit, id) > 0) ?? "kit.no8-32-keps-nuts";
}

/** How many of a part a kit has (0 when the kit does not include it). */
export function kitQuantity(kit: KitContents, partId: string): number {
  return kit.items.filter((item) => item.partId === partId).reduce((sum, item) => sum + item.quantity, 0);
}
export const holePitch_m = partData.pitch_m.value;
/** Builder tolerances and grid step (data/builder-defaults.json). */
export const builderDefaults = defaultsData;
export const holeSize_m = partData.holeSize_m.value;

const byId = new Map(partLibrary.map((part) => [part.id, part]));

export function findPart(id: string): PartDefinition | undefined {
  return byId.get(id);
}

/** Axis-aligned box in part-local coordinates, metres. */
export interface Box {
  readonly min: Vector3;
  readonly max: Vector3;
}

/** A hole or threaded socket. `axis` is a unit vector; `depth_m` is material along the axis (0 for a threaded socket face). */
export interface Hole {
  readonly id: string;
  readonly center: Vector3;
  readonly axis: Vector3;
  readonly depth_m: number;
  readonly kind: "square" | "round" | "threaded" | "shaft-socket";
}

export interface PartGeometry {
  readonly boxes: readonly Box[];
  readonly holes: readonly Hole[];
  readonly mass_kg: number;
  /** Human-readable names of values that are placeholders (unverified). */
  readonly unverified: readonly string[];
  readonly massStatus: ValueStatus;
}

const v = (x: number, y: number, z: number): Vector3 => ({ x, y, z });
const X = v(1, 0, 0);
const Y = v(0, 1, 0);
const Z = v(0, 0, 1);

/**
 * Builds simplified geometry for a library part. `cutToHoles` shortens a
 * cuttable linear part (VEX structure "can be cut on 0.500 in increments").
 *
 * APPROXIMATION: Parts are unions of axis-aligned boxes; holes are not carved
 * and bends have sharp corners (Description). Box geometry is enough for
 * size, interference, hole alignment, and drawings without vendor CAD (Reason).
 * Interference near bends and inside holes is conservative (Impact).
 */
export function partGeometry(part: PartDefinition, cutToHoles?: number): PartGeometry {
  const p = holePitch_m;
  const unverified: string[] = [];
  const val = (value: SourcedValue | undefined, label: string): number => {
    if (value === undefined) throw new RangeError(`part ${part.id} is missing ${label}`);
    if (value.status === "placeholder") unverified.push(label);
    return value.value;
  };
  let mass = val(part.mass_kg, "mass");
  let massStatus = part.mass_kg.status;
  const fullLength = part.lengthHoles;
  let lengthHoles = fullLength;
  if (cutToHoles !== undefined) {
    if (!part.cuttable || fullLength === undefined) throw new RangeError(`${part.name} cannot be cut; only structural bars, plates, channels, and angles can`);
    if (!Number.isInteger(cutToHoles) || cutToHoles < 1 || cutToHoles > fullLength) throw new RangeError(`${part.name} can be cut to 1–${fullLength} holes`);
    lengthHoles = cutToHoles;
    mass = (mass * cutToHoles) / fullLength;
    massStatus = massStatus === "placeholder" ? "placeholder" : "derived";
  }
  const boxes: Box[] = [];
  const holes: Hole[] = [];
  switch (part.family) {
    case "channel":
    case "angle": {
      const t = val(part.thickness_m, "thickness");
      const L = lengthHoles! * p;
      const profile = part.profileHoles!;
      const [first, web, second] = part.family === "channel" ? [profile[0]!, profile[1]!, profile[2]!] : [profile[1]!, profile[0]!, 0];
      // Web lies on z ∈ [0, t] across y ∈ [0, web·p]; flanges rise from its edges.
      const W = web * p;
      boxes.push({ min: v(0, 0, 0), max: v(L, W, t) });
      for (let i = 0; i < lengthHoles!; i += 1) {
        for (let j = 0; j < web; j += 1) holes.push({ id: `w${i}-${j}`, center: v((i + 0.5) * p, (j + 0.5) * p, t / 2), axis: Z, depth_m: t, kind: "square" });
      }
      const flange = (count: number, y0: number, tag: string): void => {
        if (count === 0) return;
        boxes.push({ min: v(0, y0, 0), max: v(L, y0 + t, count * p) });
        for (let i = 0; i < lengthHoles!; i += 1) {
          for (let k = 0; k < count; k += 1) holes.push({ id: `${tag}${i}-${k}`, center: v((i + 0.5) * p, y0 + t / 2, (k + 0.5) * p), axis: Y, depth_m: t, kind: "square" });
        }
      };
      flange(first, 0, "a");
      flange(second, W - t, "b");
      break;
    }
    case "plate": {
      const t = val(part.thickness_m, "thickness");
      const L = lengthHoles! * p;
      const W = part.widthHoles! * p;
      boxes.push({ min: v(0, 0, 0), max: v(L, W, t) });
      if (part.lipHeight_m !== undefined) {
        const lip = val(part.lipHeight_m, "lip height");
        boxes.push({ min: v(0, 0, 0), max: v(L, t, lip) }, { min: v(0, W - t, 0), max: v(L, W, lip) });
      }
      for (let i = 0; i < lengthHoles!; i += 1) {
        for (let j = 0; j < part.widthHoles!; j += 1) holes.push({ id: `p${i}-${j}`, center: v((i + 0.5) * p, (j + 0.5) * p, t / 2), axis: Z, depth_m: t, kind: "square" });
      }
      break;
    }
    case "standoff":
    case "spacer":
    case "shaft": {
      const L = val(part.length_m, "length");
      const w = val(part.width_m, "width");
      boxes.push({ min: v(-w / 2, -w / 2, 0), max: v(w / 2, w / 2, L) });
      if (part.family === "standoff") {
        holes.push({ id: "bottom", center: v(0, 0, 0), axis: Z, depth_m: 0, kind: "threaded" }, { id: "top", center: v(0, 0, L), axis: Z, depth_m: 0, kind: "threaded" });
      } else if (part.family === "spacer") {
        holes.push({ id: "bore", center: v(0, 0, L / 2), axis: Z, depth_m: L, kind: "round" });
      }
      break;
    }
    case "wheel":
    case "roller":
    case "gear": {
      const d = val(part.diameter_m, "diameter");
      const w = val(part.width_m, "width");
      boxes.push({ min: v(-d / 2, -w / 2, -d / 2), max: v(d / 2, w / 2, d / 2) });
      holes.push({ id: "hub", center: v(0, 0, 0), axis: Y, depth_m: w, kind: "shaft-socket" });
      break;
    }
    case "brain":
    case "battery":
    case "radio":
    case "motor":
    case "claw":
    case "pneumatic":
    case "licensePlate": {
      const [sx, sy, sz] = (part.size_m ?? []).map((value, index) => val(value, ["size x", "size y", "size z"][index]!));
      boxes.push({ min: v(0, 0, 0), max: v(sx!, sy!, sz!) });
      if (part.family === "licensePlate") {
        // Plate stands in the x–z plane (thin along y); two mounting holes on the 0.5 in grid.
        unverified.push("mounting holes");
        holes.push({ id: "m0", center: v(p / 2, sy! / 2, p / 2), axis: Y, depth_m: sy!, kind: "round" }, { id: "m1", center: v(p * 7.5, sy! / 2, p / 2), axis: Y, depth_m: sy!, kind: "round" });
      } else if (part.family === "claw") {
        // Mounted under an arm: threaded socket on the top face.
        unverified.push("mounting holes");
        holes.push({ id: "m0", center: v(p / 2, sy! / 2, sz!), axis: Z, depth_m: 0, kind: "threaded" });
      } else {
        unverified.push("mounting holes");
        holes.push({ id: "m0", center: v(p / 2, p / 2, 0), axis: Z, depth_m: 0, kind: "threaded" });
      }
      if (part.family === "pneumatic" && part.id.startsWith("pneu.cylinder-")) {
        // The piston rod's threaded end, at the far end of the body (rod retracted).
        unverified.push("rod end position");
        holes.push({ id: "rod", center: v(sx!, sy! / 2, sz! / 2), axis: X, depth_m: 0, kind: "threaded" });
      }
            if (part.family === "motor") {
        unverified.push("output position");
        holes.push({ id: "out", center: v(sx! / 2, sy!, sz! / 2), axis: Y, depth_m: 0, kind: "shaft-socket" });
      }
      break;
    }
    case "screw":
    case "nut":
      break;
  }
  return { boxes, holes, mass_kg: mass, unverified, massStatus };
}

/** Bounding box of a set of boxes. */
export function boundsOf(boxes: readonly Box[]): Box {
  return {
    min: v(Math.min(...boxes.map((b) => b.min.x)), Math.min(...boxes.map((b) => b.min.y)), Math.min(...boxes.map((b) => b.min.z))),
    max: v(Math.max(...boxes.map((b) => b.max.x)), Math.max(...boxes.map((b) => b.max.y)), Math.max(...boxes.map((b) => b.max.z))),
  };
}

export const axes = { X, Y, Z } as const;

import defaults from "../../data/builder-defaults.json";
import ruleData from "../../data/rules/v5rc-override-v2.1.json";
import { illustrativeMaterials } from "../modeler/part.js";
import type { PartGeometryBackend } from "../modeler/types.js";
import type { Vector3 } from "../physics/types.js";
import { placeAssembly, type PlacedInstance, type RobotAssembly } from "./assembly.js";
import { applyJointState, jointChain, jointOfInstance, jointSweep } from "./joints.js";
import { mechanismDefinitions, rubberBandsUsed } from "./mechanisms.js";
import { addOnKits, boundsOf, findPart, kitFor, kitQuantity, type Box, type Hole } from "./library.js";

export type IssueSource = "physical" | "kit" | "data" | keyof typeof ruleData.rules;

export interface CheckIssue {
  readonly source: IssueSource;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly fix: string;
  readonly instances: readonly string[];
  /** Official manual link for rule issues. */
  readonly url?: string;
}

export interface CheckReport {
  readonly ruleset: string;
  readonly manual: string;
  readonly buildable: boolean;
  readonly legal: boolean;
  readonly issues: readonly CheckIssue[];
}

export const rules = ruleData;
type RuleId = keyof typeof ruleData.rules;

const dot = (a: Vector3, b: Vector3) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a: Vector3, b: Vector3): Vector3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const length = (a: Vector3) => Math.hypot(a.x, a.y, a.z);
const inches = (m: number) => `${(m / 0.0254).toFixed(2)} in`;

/** Distance from point p to the line through `origin` with unit direction `axis`. */
function distanceToLine(p: Vector3, origin: Vector3, axis: Vector3): number {
  const d = sub(p, origin);
  const along = dot(d, axis);
  return length({ x: d.x - axis.x * along, y: d.y - axis.y * along, z: d.z - axis.z * along });
}

function sizeOf(box: Box): Vector3 {
  return { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z };
}

/**
 * Checks buildability (physical), kit quantities, and the V5RC Override v2.1
 * Robot rules. In practice mode, rule failures are reported as warnings.
 */
export function checkAssembly(assembly: RobotAssembly, backend?: PartGeometryBackend): CheckReport {
  const issues: CheckIssue[] = [];
  const physical = (message: string, fix: string, instances: readonly string[], severity: CheckIssue["severity"] = "error") =>
    issues.push({ source: "physical", severity, message, fix, instances });
  const rule = (id: RuleId, message: string, fix: string, instances: readonly string[] = [], severity: CheckIssue["severity"] = "error") =>
    issues.push({ source: id, severity: severity === "error" && assembly.mode === "practice" ? "warning" : severity, message, fix, instances, url: ruleData.rules[id].url });

  let placed: readonly PlacedInstance[];
  try {
    placed = placeAssembly(assembly, undefined, backend);
  } catch (error) {
    physical(error instanceof Error ? error.message : "The robot could not be placed.", "Fix the part reference, then check again.", []);
    return finish();
  }
  const byId = new Map(placed.map((item) => [item.instance.id, item]));
  const holeOf = (ref: { instance: string; hole: string }): Hole | undefined => byId.get(ref.instance)?.worldHoles.get(ref.hole);
  const tolerance = defaults.holeAlignmentTolerance_m;

  // ---- Fasteners: hole alignment, grip length, termination ----
  for (const fastener of assembly.fasteners) {
    const screw = findPart(fastener.screwPartId);
    const instances = fastener.holes.map((ref) => ref.instance);
    if (screw?.family !== "screw") {
      physical(`Fastener ${fastener.id} uses ${fastener.screwPartId}, which is not a screw.`, "Choose a screw from the library.", instances);
      continue;
    }
    const holes = fastener.holes.map(holeOf);
    const missing = fastener.holes.filter((_, index) => holes[index] === undefined);
    if (missing.length > 0 || holes.length === 0) {
      physical(`Fastener ${fastener.id} refers to holes that do not exist (${missing.map((ref) => `${ref.instance}:${ref.hole}`).join(", ") || "none listed"}).`, "Re-attach the screw to existing holes.", instances);
      continue;
    }
    const first = holes[0]!;
    const misaligned = holes.filter((hole) => Math.abs(Math.abs(dot(hole!.axis, first.axis)) - 1) > 1e-6 || distanceToLine(hole!.center, first.center, first.axis) > tolerance);
    if (misaligned.length > 0) {
      physical(`Holes for ${fastener.id} do not line up (allowed offset ${(tolerance * 1000).toFixed(1)} mm), so the screw cannot go through.`, "Move the parts by one grid step until the holes share one axis, or pick holes that line up.", instances);
      continue;
    }
    const threadedIndex = holes.findIndex((hole) => hole!.kind === "threaded");
    if (threadedIndex >= 0 && threadedIndex !== holes.length - 1) {
      physical(`Fastener ${fastener.id} passes through a threaded socket; a screw can only end in one.`, "Make the threaded standoff or insert the last hole in the list.", instances);
    }
    const clearance = holes.filter((hole) => hole!.kind !== "threaded" && hole!.kind !== "shaft-socket");
    const stack = clearance.reduce((sum, hole) => sum + hole!.depth_m, 0);
    const nut = fastener.nutPartId === undefined ? undefined : findPart(fastener.nutPartId);
    const nutThickness = nut?.thickness_m?.value ?? 0;
    const screwLength = screw.length_m!.value;
    if (threadedIndex < 0 && nut === undefined) {
      physical(`Screw ${fastener.id} has no nut and does not end in a threaded standoff or insert.`, "Add a #8-32 nut or end the screw in a threaded part.", instances);
    } else if (screwLength < stack + nutThickness) {
      physical(`${screw.name} is too short for ${fastener.id}: it needs ${inches(stack + nutThickness)} of grip but is ${inches(screwLength)}.`, "Use a longer screw from the kit.", instances);
    } else if (threadedIndex >= 0 && screwLength <= stack) {
      physical(`${screw.name} in ${fastener.id} does not reach the threaded socket.`, "Use a longer screw.", instances);
    }
  }

  // ---- Joints: parts screwed together must move together; drives must be motors ----
  if (assembly.joints.length > 0) {
    const byInstance = jointOfInstance(assembly);
    const chainKey = (id: string) => jointChain(assembly, id, byInstance).map((joint) => joint.id).join(">");
    // A cylinder's rod end moves with the linear joint the cylinder drives, so a part screwed to it may move.
    const rodJoints = assembly.joints.filter((joint) => joint.kind === "linear" && joint.drive !== undefined && "cylinder" in joint.drive);
    const onRod = (fastener: (typeof assembly.fasteners)[number]) => fastener.holes.some((ref) => ref.hole === "rod" && rodJoints.some((joint) =>
      (joint.drive as { cylinder: string }).cylinder === ref.instance && fastener.holes.every((other) => other === ref || joint.moving.includes(other.instance))));
    for (const fastener of assembly.fasteners) {
      const keys = new Set(fastener.holes.map((ref) => chainKey(ref.instance)));
      if (keys.size > 1 && !onRod(fastener)) {
        const instances = fastener.holes.map((ref) => ref.instance);
        physical(`Fastener ${fastener.id} screws together parts that move with different joints (${instances.join(", ")}), so the joint could not move.`, "Add the fixed part to the joint's moving parts, or remove the screw and use a shaft.", instances);
      }
    }
    for (const joint of assembly.joints) {
      if (joint.drive !== undefined && "motor" in joint.drive) {
        const driver = byId.get(joint.drive.motor);
        if (driver?.definition?.family !== "motor") physical(`Joint ${joint.id} is driven by ${joint.drive.motor}, which is not a V5 Smart Motor.`, "Choose a motor as the joint's drive.", [joint.drive.motor]);
      }
      if (joint.drive !== undefined && "cylinder" in joint.drive) {
        const driver = byId.get(joint.drive.cylinder);
        if (!(driver?.definition?.id.startsWith("pneu.cylinder-") ?? false)) physical(`Joint ${joint.id} is driven by ${joint.drive.cylinder}, which is not a pneumatic cylinder.`, "Choose a cylinder as the joint's drive.", [joint.drive.cylinder]);
      }
    }
  }

  // ---- Shafts: holes on the shaft axis and within its length ----
  for (const link of assembly.shafts) {
    const shaft = byId.get(link.shaftInstance);
    if (shaft?.definition?.family !== "shaft") {
      physical(`Shaft link ${link.id} uses ${link.shaftInstance}, which is not a shaft.`, "Pick a shaft part.", [link.shaftInstance]);
      continue;
    }
    const box = shaft.worldBoxes[0]!;
    const size = sizeOf(box);
    const along = size.x >= size.y && size.x >= size.z ? "x" : size.y >= size.z ? "y" : "z";
    const axis = { x: along === "x" ? 1 : 0, y: along === "y" ? 1 : 0, z: along === "z" ? 1 : 0 };
    const center = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 };
    for (const ref of link.holes) {
      const hole = holeOf(ref);
      const ok = hole !== undefined && Math.abs(Math.abs(dot(hole.axis, axis)) - 1) < 1e-6 && distanceToLine(hole.center, center, axis) <= tolerance &&
        hole.center[along] >= box.min[along] - tolerance && hole.center[along] <= box.max[along] + tolerance;
      if (!ok) physical(`Shaft ${link.shaftInstance} does not pass through ${ref.instance}:${ref.hole}.`, "Line the hole up with the shaft or use a longer shaft.", [link.shaftInstance, ref.instance]);
    }
  }

  // ---- Connectivity: everything must join the Brain's structure ----
  const parent = new Map(placed.map((item) => [item.instance.id, item.instance.id]));
  const find = (id: string): string => (parent.get(id) === id ? id : find(parent.get(id)!));
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  for (const fastener of assembly.fasteners) fastener.holes.forEach((ref) => join(fastener.holes[0]!.instance, ref.instance));
  for (const link of assembly.shafts) link.holes.forEach((ref) => join(link.shaftInstance, ref.instance));
  const brain = placed.find((item) => item.definition?.family === "brain") ?? placed[0];
  if (brain !== undefined) {
    const root = find(brain.instance.id);
    const floating = placed.filter((item) => find(item.instance.id) !== root).map((item) => item.instance.id);
    if (floating.length > 0) {
      physical(`${floating.length} part(s) are not connected to the main structure: ${floating.join(", ")}.`, "Add screws, a shaft, or standoffs that join them to the robot.", floating);
    }
  }

  // ---- Interference between parts that are not shaft-linked ----
  const shaftPairs = new Set(assembly.shafts.flatMap((link) => link.holes.map((ref) => [link.shaftInstance, ref.instance].sort().join("|"))));
  const overlap = defaults.interferenceTolerance_m;
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) {
      const a = placed[i]!, b = placed[j]!;
      if (shaftPairs.has([a.instance.id, b.instance.id].sort().join("|"))) continue;
      const hit = a.worldBoxes.some((p) => b.worldBoxes.some((q) =>
        Math.min(p.max.x, q.max.x) - Math.max(p.min.x, q.min.x) > overlap &&
        Math.min(p.max.y, q.max.y) - Math.max(p.min.y, q.min.y) > overlap &&
        Math.min(p.max.z, q.max.z) - Math.max(p.min.z, q.min.z) > overlap));
      if (hit) physical(`${a.name} (${a.instance.id}) and ${b.name} (${b.instance.id}) occupy the same space.`, "Move one of them; parts can touch but not overlap.", [a.instance.id, b.instance.id]);
    }
  }

  // ---- Cuts and modifications (R27 / R28) ----
  for (const item of placed) {
    if (item.instance.cutToHoles !== undefined && item.definition?.electronic === true) {
      rule("R28", `${item.name} (${item.instance.id}) is an electronic part and cannot be modified.`, "Remove the cut.", [item.instance.id]);
    }
  }

  // ---- Kit quantities ----
  const used = new Map<string, number>();
  const count = (id: string) => used.set(id, (used.get(id) ?? 0) + 1);
  placed.forEach((item) => { if (item.definition !== null) count(item.definition.id); });
  assembly.fasteners.forEach((fastener) => { count(fastener.screwPartId); if (fastener.nutPartId !== undefined) count(fastener.nutPartId); });
  const kitContents = kitFor(assembly);
  for (const [partId, quantity] of used) {
    const inKit = kitQuantity(kitContents, partId);
    const kitItem = inKit === 0 ? undefined : { name: kitContents.items.find((item) => item.partId === partId)!.name, quantity: inKit };
    const part = findPart(partId);
    const users = placed.filter((item) => item.definition?.id === partId).map((item) => item.instance.id);
    const addOn = kitItem === undefined ? addOnKits.find((kit) => kitQuantity(kit, partId) > 0) : undefined;
    if (addOn !== undefined) {
      const has = kitQuantity(addOn, partId);
      if (quantity > has) issues.push({ source: "kit", severity: "error", message: `${quantity} × ${part?.name ?? partId} used, but the ${addOn.name} (${addOn.sku}) has ${has}.`, fix: `Use at most ${has}, or buy more separately.`, instances: users });
      else issues.push({ source: "kit", severity: "warning", message: `${part?.name ?? partId} comes from the ${addOn.name} (${addOn.sku}), an add-on kit not included in the ${kitContents.name}; ${quantity} used.`, fix: "Buy the add-on kit, or use a kit-only design.", instances: users });
    } else if (kitItem === undefined) {
      issues.push({ source: "kit", severity: "warning", message: `${part?.name ?? partId} is not in the ${kitContents.name} (${kitContents.sku}); ${quantity} used.`, fix: "Buy it separately, or replace it with a kit part.", instances: users });
    } else if (quantity > kitItem.quantity) {
      issues.push({ source: "kit", severity: "error", message: `${quantity} × ${kitItem.name} used, but the kit has ${kitItem.quantity}.`, fix: `Use at most ${kitItem.quantity}, or substitute a similar kit part.`, instances: users });
    }
  }

  // ---- Mechanisms: kit legality and consumables ----
  for (const mechanism of assembly.mechanisms) {
    const definition = mechanismDefinitions.find((entry) => `${entry.id}@${entry.version}` === mechanism.definition);
    const members = assembly.instances.filter((instance) => instance.mechanism === mechanism.id).map((instance) => instance.id);
    if (definition === undefined) {
      issues.push({ source: "data", severity: "warning", message: `Mechanism ${mechanism.id} uses ${mechanism.definition}, which this version does not know.`, fix: "Re-create the mechanism from the current library.", instances: members });
    } else if (definition.kitLegality === "pneumatics-addon") {
      issues.push({ source: "kit", severity: "warning", message: `${definition.name} ${mechanism.id} uses the V5 Pneumatics add-on kit, which is not part of the ${kitContents.name}.`, fix: "Buy the add-on kit, or use the elastic striker.", instances: members });
    }
  }
  const bands = rubberBandsUsed(assembly);
  const bandsInKit = kitQuantity(kitContents, "kit.no32-rubber-bands");
  if (bands > bandsInKit) {
    const other = kitQuantity(kitContents, "kit.no64-rubber-bands");
    const fix = bandsInKit === 0
      ? `The ${kitContents.name} has no #32 bands${other > 0 ? ` (it has ${other} #64 bands, which are a different size and are not modelled)` : ""}; buy #32 bands or remove the elastic mechanism.`
      : `Use at most ${bandsInKit} bands in total.`;
    issues.push({ source: "kit", severity: "error", message: `Mechanisms use ${bands} #32 rubber bands, but the ${kitContents.name} has ${bandsInKit}.`, fix, instances: [] });
  }

  // ---- Unverified data ----
  for (const item of placed) {
    if (item.geometry.unverified.length > 0) {
      issues.push({ source: "data", severity: "info", message: `${item.name} (${item.instance.id}) uses unmeasured values: ${item.geometry.unverified.join(", ")}.`, fix: "Measure the part and update data/parts/v5-parts.json; results that depend on it are estimates.", instances: [item.instance.id] });
    }
  }

  checkRules();
  return finish();

  /** a > b beyond floating-point rounding. */
  function over(a: number, b: number): boolean {
    return a - b > defaults.ruleComparisonTolerance_m;
  }

  function checkRules(): void {
    const limits = ruleData.rules;
    // R3: starting size.
    const start = boundsOf(placed.flatMap((item) => item.worldBoxes));
    const size = sizeOf(start);
    const [mx, my, mz] = limits.R3.maxStartSize_m;
    if (over(size.x, mx!) || over(size.y, my!) || over(size.z, mz!)) {
      rule("R3", `Starting size is ${inches(size.x)} × ${inches(size.y)} × ${inches(size.z)}; it must fit ${inches(mx!)} × ${inches(my!)} × ${inches(mz!)}.`, "Fold or shorten mechanisms for the start, or cut structure.");
    }
    // SG2 / SG3: the start, every declared pose, and every joint across its range.
    // APPROXIMATION: Mechanisms without joints are checked only at the
    // starting pose and declared poses (Description); their motion is not
    // modelled (Reason). A position between declared poses that sticks out
    // further is missed (Impact). Joints are swept; see builder/joints.ts.
    const ground = start.min.z;
    const sweep = jointSweep(assembly);
    const describe = (state: Readonly<Record<string, number>>) => Object.entries(state).filter(([, q]) => q !== 0).map(([id, q]) => {
      const joint = assembly.joints.find((candidate) => candidate.id === id)!;
      return joint.kind === "revolute" ? `${id} at ${(q * 180 / Math.PI).toFixed(0)}°` : `${id} at ${inches(q)}`;
    }).join(", ");
    for (const pose of [undefined, ...assembly.poses.map((entry) => entry.id)]) {
      const stored = pose === undefined ? placed : placeAssembly(assembly, pose, backend);
      let footprintIssue: { size: { x: number; y: number }; label: string; area: number } | undefined;
      let heightIssue: { height: number; label: string } | undefined;
      for (const state of sweep.states) {
        const joints = describe(state);
        const label = `${pose === undefined ? "starting pose" : `pose ${pose}`}${joints === "" ? "" : ` with ${joints}`}`;
        const bounds = boundsOf(applyJointState(assembly, stored, state).flatMap((item) => item.worldBoxes));
        const footprint = sizeOf(bounds);
        const [fx, fy] = limits.SG2.maxFootprint_m;
        if (over(Math.max(footprint.x, footprint.y), Math.max(fx!, fy!)) || over(Math.min(footprint.x, footprint.y), Math.min(fx!, fy!))) {
          const area = footprint.x * footprint.y;
          if (footprintIssue === undefined || area > footprintIssue.area) footprintIssue = { size: footprint, label, area };
        }
        const height = bounds.max.z - ground;
        if (over(height, limits.SG3.maxHeight_m) && (heightIssue === undefined || height > heightIssue.height)) heightIssue = { height, label };
      }
      // One issue per rule and pose: the worst joint state.
      if (footprintIssue !== undefined) {
        const [fx, fy] = limits.SG2.maxFootprint_m;
        rule("SG2", `In the ${footprintIssue.label} the footprint is ${inches(footprintIssue.size.x)} × ${inches(footprintIssue.size.y)}; the limit is ${inches(fx!)} × ${inches(fy!)}.`, assembly.joints.length > 0 ? "Narrow the joint limits or shorten the mechanism." : "Limit how far mechanisms extend.");
      }
      if (heightIssue !== undefined) {
        rule("SG3", `In the ${heightIssue.label} the robot is ${inches(heightIssue.height)} tall; the limit is ${inches(limits.SG3.maxHeight_m)}.`, assembly.joints.length > 0 ? "Lower the joint's upper limit or use fewer lift stages." : "Limit lift travel.");
      }
    }
    if (!sweep.complete) {
      rule("SG2", `The robot has ${assembly.joints.length} joints, too many combinations to check them all, so each joint was swept with the others at their limits.`, "Check combined extreme positions by hand, or declare a pose for them.", [], "info");
    }
    if (assembly.poses.length === 0 && assembly.joints.length === 0) {
      rule("SG2", "No expanded poses or joints are declared, so expansion (SG2/SG3) was only checked in the starting pose.", "Add a joint for each moving mechanism, or a pose for its furthest reach.", [], "info");
    }
    // R4: license plates.
    const plates = placed.filter((item) => item.definition?.family === "licensePlate");
    if (plates.length !== limits.R4.plateCount) {
      rule("R4", `${plates.length} license plate(s) found; exactly ${limits.R4.plateCount} are required on opposite sides.`, "Add license plates on two opposite sides (not included in the kit).", plates.map((item) => item.instance.id));
    } else {
      const thin = plates.map((item) => {
        const s = sizeOf(item.worldBoxes[0]!);
        return s.x <= s.y && s.x <= s.z ? "x" : s.y <= s.z ? "y" : "z";
      });
      const centers = plates.map((item) => item.centerOfMass_m);
      const robotCenter = { x: (start.min.x + start.max.x) / 2, y: (start.min.y + start.max.y) / 2 };
      const axis = thin[0];
      const opposite = axis !== "z" && axis === thin[1] && Math.sign(centers[0]![axis] - robotCenter[axis]) === -Math.sign(centers[1]![axis] - robotCenter[axis]);
      if (!opposite) rule("R4", "License plates must face out on two horizontally opposing sides (not the top).", "Mount one plate on each of two opposite sides.", plates.map((item) => item.instance.id));
      for (const item of plates) {
        const s = sizeOf(item.worldBoxes[0]!);
        const dims = [s.x, s.y, s.z].sort((a, b) => a - b);
        const [t, h, w] = dims as [number, number, number];
        const [hMin, hMax] = limits.R4.customPlateHeight_m;
        const [wMin, wMax] = limits.R4.customPlateWidth_m;
        if (over(t, limits.R4.customPlateMaxThickness_m) || over(hMin!, h) || over(h, hMax!) || over(wMin!, w) || over(w, wMax!)) {
          rule("R4", `License plate ${item.instance.id} is ${inches(w)} × ${inches(h)} × ${inches(t)}; custom plates must be ${inches(wMin!)}–${inches(wMax!)} wide, ${inches(hMin!)}–${inches(hMax!)} high, at most ${inches(limits.R4.customPlateMaxThickness_m)} thick.`, "Resize the plate or use the official plate kit.", [item.instance.id]);
        }
      }
    }
    // R6 / R12: one Brain, one battery.
    const brains = placed.filter((item) => item.definition?.family === "brain");
    if (brains.length !== limits.R6.brainCount) rule("R6", `${brains.length} V5 Robot Brains found; exactly ${limits.R6.brainCount} is required.`, brains.length === 0 ? "Add the V5 Robot Brain." : "Remove extra Brains.", brains.map((item) => item.instance.id));
    const batteries = placed.filter((item) => item.definition?.family === "battery");
    if (batteries.length !== limits.R12.batteryCount) rule("R12", `${batteries.length} V5 Robot Batteries found; exactly ${limits.R12.batteryCount} is allowed and required.`, batteries.length === 0 ? "Add the V5 Robot Battery." : "Remove extra batteries.", batteries.map((item) => item.instance.id));
    // R7: manual inspection item.
    rule("R7", "Check by hand that the Brain power button or the battery connection can be reached without moving or lifting the robot.", "Leave an opening over the Brain button or battery plug.", brains.map((item) => item.instance.id), "info");
    // R10 / R11: motor power.
    const motors = placed.filter((item) => item.definition?.family === "motor");
    const power = (list: readonly PlacedInstance[]) => list.reduce((sum, item) => sum + (item.definition!.motorPower_W?.value ?? 0), 0);
    const total = power(motors);
    if (total > limits.R10.maxMotorPower_W) rule("R10", `Motors total ${total} W; the limit is ${limits.R10.maxMotorPower_W} W (unplugged motors count).`, "Remove motors or use 5.5 W motors.", motors.map((item) => item.instance.id));
    const untagged = motors.filter((item) => item.instance.subsystem === undefined);
    if (untagged.length > 0) rule("R11", `${untagged.length} motor(s) have no subsystem, so R11 cannot be checked: ${untagged.map((item) => item.instance.id).join(", ")}.`, "Set each motor's subsystem: 2 for drive motors, 3 for mechanisms.", untagged.map((item) => item.instance.id));
    const drive = motors.filter((item) => item.instance.subsystem === 2);
    if (drive.length > 0) rule("R11", "Check by hand that Subsystem 2 (drive) motors cannot be engaged to power anything except the mobile base; the builder does not model power transmission.", "Keep drive motors connected only to wheels or tracks.", drive.map((item) => item.instance.id), "info");
    const drivePower = power(drive);
    if (drivePower > limits.R11.maxSubsystem2Power_W) rule("R11", `Drive (Subsystem 2) motors total ${drivePower} W; the limit is ${limits.R11.maxSubsystem2Power_W} W.`, "Move a motor to a mechanism or use 5.5 W drive motors.", drive.map((item) => item.instance.id));
    // R16: only V5 parts.
    for (const item of placed) {
      if (item.definition !== null && !item.definition.v5Legal) rule("R16", `${item.name} is not a V5 competition part.`, "Replace it with a V5 part.", [item.instance.id]);
    }
    // R18 / R24: custom parts.
    const sheets = placed.filter((item) => item.custom?.manufacturing === "sheet-plastic");
    for (const item of placed.filter((entry) => entry.custom?.manufacturing === "3d-print")) {
      rule("R18", `${item.name} (${item.instance.id}) is 3D printed; 3D printed Robot parts are not allowed.`, "Remake it as a cut plastic sheet (R24) or use VEX structure.", [item.instance.id]);
    }
    if (sheets.length > limits.R24.maxPieces) rule("R24", `${sheets.length} custom plastic pieces used; the limit is ${limits.R24.maxPieces}.`, "Combine or remove pieces.", sheets.map((item) => item.instance.id));
    for (const item of sheets) {
      const local = boundsOf(item.geometry.boxes);
      const s = sizeOf(local);
      const [a, b] = limits.R24.maxSheet_m as [number, number];
      const plan = [s.x, s.y].sort((p, q) => p - q) as [number, number];
      if (over(s.z, limits.R24.maxThickness_m)) rule("R24", `${item.name} is ${inches(s.z)} thick; custom plastic may be at most ${inches(limits.R24.maxThickness_m)}.`, "Reduce the extrude depth to 1.78 mm or less.", [item.instance.id]);
      if (over(plan[0], a) || over(plan[1], b)) rule("R24", `${item.name} is ${inches(plan[1])} × ${inches(plan[0])}; each piece must fit ${inches(b)} × ${inches(a)}.`, "Split it into smaller pieces.", [item.instance.id]);
      const material = illustrativeMaterials.find((entry) => entry.id === item.custom!.materialId);
      if (material?.r24PlasticType === undefined || !limits.R24.allowedTypes.includes(material.r24PlasticType)) {
        rule("R24", `${item.name} uses ${material?.name ?? item.custom!.materialId}, which is not an R24 plastic type.`, "Choose an R24-listed plastic; nylon is the listed one among the current material presets.", [item.instance.id]);
      }
    }
    // R25 / R26: pneumatics.
    const pneumatic = placed.filter((item) => item.definition?.family === "pneumatic");
    const tanks = pneumatic.filter((item) => item.definition!.id === "pneu.air-tank-200ml");
    if (tanks.length > limits.R25.maxAirTanks) rule("R25", `${tanks.length} VEX Air Tanks on the robot; the limit is ${limits.R25.maxAirTanks}.`, `Remove tanks until ${limits.R25.maxAirTanks} remain.`, tanks.map((item) => item.instance.id));
    if (pneumatic.length > 0 && tanks.length === 0) rule("R25", "Pneumatic parts with no Air Tank: the rule's intent is that air is stored only in the tanks.", "Add an Air Tank.", pneumatic.map((item) => item.instance.id));
    if (pneumatic.length > 0 && !pneumatic.some((item) => item.definition!.id === limits.R26.gaugePartId)) {
      rule("R26", "A robot with pneumatics needs the VEX Pressure Gauge, readable without moving parts.", "Add the Air Pressure Gauge where referees can see it.", pneumatic.map((item) => item.instance.id));
    }
    // R22: fastener size limits.
    for (const fastener of assembly.fasteners) {
      const screw = findPart(fastener.screwPartId);
      if (screw?.length_m !== undefined && over(screw.length_m.value, limits.R22.maxScrewLength_m)) rule("R22", `${screw.name} is longer than ${inches(limits.R22.maxScrewLength_m)}.`, "Use a shorter screw.", fastener.holes.map((ref) => ref.instance));
    }
    for (const item of placed) {
      const family = item.definition?.family;
      const len = item.definition?.length_m?.value ?? 0;
      if (family === "standoff" && over(len, limits.R22.maxStandoffLength_m)) rule("R22", `${item.name} exceeds ${inches(limits.R22.maxStandoffLength_m)}.`, "Use a shorter standoff.", [item.instance.id]);
      if (family === "spacer" && over(len, limits.R22.maxSpacerLength_m)) rule("R22", `${item.name} exceeds ${inches(limits.R22.maxSpacerLength_m)}.`, "Use a shorter spacer.", [item.instance.id]);
    }
  }

  function finish(): CheckReport {
    const errors = issues.filter((issue) => issue.severity === "error");
    return {
      ruleset: ruleData.id,
      manual: `${ruleData.game} Game Manual v${ruleData.manualVersion} (${ruleData.manualDate})`,
      buildable: !errors.some((issue) => issue.source === "physical" || issue.source === "kit"),
      legal: !errors.some((issue) => issue.source !== "physical" && issue.source !== "kit" && issue.source !== "data"),
      issues,
    };
  }
}

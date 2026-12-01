import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import robotSchema from "../../../docs/schemas/robot-assembly.schema.json";
import builderDefaults from "../data/builder-defaults.json";
import {
  assemblyMass,
  assemblyMesh,
  billOfMaterials,
  bomCsv,
  buildOrder,
  checkAssembly,
  createDefaultPartDesign,
  dimensionedDrawingSvg,
  emptyAssembly,
  findPart,
  holePitch_m,
  addOnKits,
  kitContents,
  kits,
  loadRobotAssembly,
  partGeometry,
  partLibrary,
  rectangleSketch,
  rules,
  sampleRobot,
  stepExportSupport,
  tippingEstimate,
  type AssemblyInstance,
  type CheckReport,
  type PartDesign,
  type RobotAssembly,
} from "../src/index.js";

const IN = 0.0254;
const LB = 0.45359237;
const sample = sampleRobot();
const issues = (report: CheckReport, source: string) => report.issues.filter((issue) => issue.source === source);
const errors = (report: CheckReport, source: string) => issues(report, source).filter((issue) => issue.severity === "error");
const withInstances = (robot: RobotAssembly, update: (list: AssemblyInstance[]) => AssemblyInstance[]): RobotAssembly => ({ ...robot, instances: update([...robot.instances]) });
const move = (robot: RobotAssembly, id: string, delta: { x?: number; y?: number; z?: number }) =>
  withInstances(robot, (list) => list.map((instance) => instance.id === id ? { ...instance, position_m: { x: instance.position_m.x + (delta.x ?? 0), y: instance.position_m.y + (delta.y ?? 0), z: instance.position_m.z + (delta.z ?? 0) } } : instance));

function sheet(id: string, width_m: number, height_m: number, thickness_m: number, materialId = "sample.nylon", manufacturing: PartDesign["manufacturing"] = "sheet-plastic"): PartDesign {
  const base = createDefaultPartDesign();
  return {
    ...base,
    id,
    name: id,
    materialId,
    manufacturing,
    sketches: [rectangleSketch("s", "s", width_m, height_m)],
    features: [{ id: "e", name: "Extrude", type: "extrude", sketchId: "s", depth_m: thickness_m }],
  };
}

/** Adds custom parts resting on the deck, connected by nothing (connectivity issues are ignored in these rule tests). */
function withCustom(robot: RobotAssembly, designs: readonly PartDesign[]): RobotAssembly {
  return {
    ...robot,
    customParts: designs.map((design) => ({ id: design.id, design })),
    instances: [...robot.instances, ...designs.map((design, index) => ({ id: `custom-${index}`, partId: `custom:${design.id}`, position_m: { x: 0, y: 0, z: 1 + index * 0.01 }, rotation: [0, 0, 0] as const }))],
  };
}

describe("sample robot (acceptance)", () => {
  const report = checkAssembly(sample);

  it("assembles, is buildable and legal under Override v2.1, with only the expected notes", () => {
    expect(report.manual).toBe("VEX V5 Robotics Competition: Override Game Manual v2.1 (2026-10-08)");
    expect(report.buildable).toBe(true);
    expect(report.legal).toBe(true);
    expect(report.issues.filter((issue) => issue.severity === "error")).toEqual([]);
    // License plates are not in kit 276-7120 (R4 requires them anyway).
    expect(report.issues.filter((issue) => issue.severity === "warning").map((issue) => issue.source)).toEqual(["kit"]);
    expect(issues(report, "R7")[0]!.severity).toBe("info");
  });

  it("exports a BOM whose counts match the build (hand count)", () => {
    const bom = billOfMaterials(sample);
    const qty = (partId: string) => bom.find((row) => row.partId === partId)?.quantity;
    expect(qty("kit.v5-smart-motors")).toBe(5);
    expect(qty("kit.4in-omni-directional-wheels")).toBe(4);
    expect(qty("kit.3in-shafts")).toBe(5);
    // 5 motor + battery + 2 standoff bottoms + 2 deck + brain + radio = 12 short screws.
    expect(qty("kit.no8-32-x-1-4in-star-drive-screws")).toBe(12);
    // 4 angle + 4 plate screws, each with a keps nut.
    expect(qty("kit.no8-32-x-3-8in-star-drive-screws")).toBe(8);
    expect(qty("kit.no8-32-keps-nuts")).toBe(8);
    expect(bom.find((row) => row.partId === "kit.2x2x20-steel-angles@13")?.name).toContain("cut to 13 holes");
    expect(bom.find((row) => row.partId === "extra.license-plate")?.status).toBe("not-in-kit");
    expect(bom.every((row) => row.status !== "over-kit")).toBe(true);
    const csv = bomCsv(bom);
    expect(csv.split("\n")[0]).toBe("part_id,name,quantity,kit_quantity,status,unit_mass_g,mass_status");
    expect(csv).toContain("kit.v5-smart-motors,V5 Smart Motor 11W (276-4840),5,6,ok,");
  });

  it("total mass equals the BOM sum, and the published base-plate mass is used (1.4 lb)", () => {
    const mass = assemblyMass(sample);
    const bomSum = billOfMaterials(sample).reduce((sum, row) => sum + row.quantity * row.unitMass_kg, 0);
    expect(mass.mass_kg).toBeCloseTo(bomSum, 12);
    expect(findPart("kit.15x30-base-plates")!.mass_kg.value).toBeCloseTo(1.4 * LB, 12);
    expect(mass.unverifiedFraction).toBeGreaterThan(0);
    expect(mass.unverifiedFraction).toBeLessThan(1);
  });

  it("build order starts from the base plate and completes every fastener and shaft exactly once", () => {
    const steps = buildOrder(sample);
    expect(steps[0]!.add).toEqual(["base"]);
    const added = steps.flatMap((step) => step.add);
    expect(new Set(added).size).toBe(sample.instances.length);
    expect(steps.flatMap((step) => step.fasteners).sort()).toEqual(sample.fasteners.map((fastener) => fastener.id).sort());
    expect(steps.flatMap((step) => step.shafts).sort()).toEqual(sample.shafts.map((shaft) => shaft.id).sort());
  });

  it("produces a dimensioned drawing, an STL mesh, and states why STEP is unavailable", () => {
    const svg = dimensionedDrawingSvg(sample);
    for (const view of ["TOP", "FRONT", "SIDE"]) expect(svg).toContain(view);
    expect(svg).toMatch(/mm \(\d+\.\d\d in\)/);
    const boxes = sample.instances.reduce((sum, instance) => sum + partGeometry(findPart(instance.partId)!, instance.cutToHoles).boxes.length, 0);
    expect(assemblyMesh(sample).triangles).toHaveLength(boxes * 12);
    expect(stepExportSupport.supported).toBe(false);
    expect(stepExportSupport.reason).toMatch(/B-rep/);
  });

  it("validates against the robot assembly JSON schema and survives a save/load round trip", () => {
    const validate = new Ajv2020({ strict: true }).compile(robotSchema);
    expect(validate(sample), JSON.stringify(validate.errors)).toBe(true);
    expect(loadRobotAssembly(JSON.parse(JSON.stringify(sample)))).toEqual(sample);
  });
});

describe("tipping estimate (hand calculation)", () => {
  it("a lone 15×30 base plate tips over its long edge at θ = atan(d/h), a = g·d/h", () => {
    // Base plate: L = 30·0.5 in, W = 15·0.5 in, t = 0.046 in, lips 0.546 in high on both long sides.
    // Volume-weighted centroid height: h = (L·W·t · t/2 + 2·L·t·lip · lip/2) / (L·W·t + 2·L·t·lip).
    // Support polygon is the W × L footprint; the nearest edge is a long side, d = W/2.
    const robot: RobotAssembly = { ...emptyAssembly(), instances: [{ id: "base", partId: "kit.15x30-base-plates", position_m: { x: 0, y: 0, z: 0 }, rotation: [0, 0, 0] }] };
    const L = 30 * 0.5 * IN, W = 15 * 0.5 * IN, t = 0.046 * IN, lip = 0.546 * IN;
    const h = (L * W * t * (t / 2) + 2 * L * t * lip * (lip / 2)) / (L * W * t + 2 * L * t * lip);
    const d = W / 2;
    const estimate = tippingEstimate(robot);
    expect(estimate.comHeight_m).toBeCloseTo(h, 12);
    expect(estimate.weakest.margin_m).toBeCloseTo(d, 12);
    expect(estimate.weakest.tipAngle_rad).toBeCloseTo(Math.atan(d / h), 12);
    expect(estimate.weakest.tipAcceleration_m_s2).toBeCloseTo((builderDefaults.standardGravity_m_s2 * d) / h, 9);
  });

  it("the sample robot's support polygon comes from the four wheel contact patches", () => {
    const estimate = tippingEstimate(sample);
    expect(estimate.supportPolygon.length).toBeGreaterThanOrEqual(4);
    expect(estimate.weakest.margin_m).toBeGreaterThan(0);
  });
});

describe("physical buildability checks", () => {
  it("rejects holes that do not line up", () => {
    const report = checkAssembly(move(sample, "motor-lift", { x: 0.002 }));
    expect(errors(report, "physical").some((issue) => /do not line up/.test(issue.message) && issue.instances.includes("motor-lift"))).toBe(true);
    expect(report.buildable).toBe(false);
  });

  it("rejects a screw that is too short for its stack", () => {
    // Plate (placeholder 0.125 in) + angle (0.046 in) + keps nut (placeholder) needs more than a 1/4 in screw.
    const robot = { ...sample, fasteners: sample.fasteners.map((fastener) => fastener.id === "screw-plate-front-1" ? { ...fastener, screwPartId: "kit.no8-32-x-1-4in-star-drive-screws" } : fastener) };
    expect(errors(checkAssembly(robot), "physical").some((issue) => /too short/.test(issue.message))).toBe(true);
  });

  it("rejects a screw with no nut that does not end in a threaded part", () => {
    const robot = { ...sample, fasteners: sample.fasteners.map((fastener) => fastener.id === "screw-angle-front-1" ? { ...fastener, nutPartId: undefined } : fastener) };
    expect(errors(checkAssembly(robot), "physical").some((issue) => /no nut/.test(issue.message))).toBe(true);
  });

  it("rejects floating parts", () => {
    const robot = { ...sample, fasteners: sample.fasteners.filter((fastener) => fastener.id !== "screw-radio") };
    const issue = errors(checkAssembly(robot), "physical").find((entry) => /not connected/.test(entry.message));
    expect(issue?.instances).toEqual(["radio"]);
  });

  it("rejects overlapping parts", () => {
    const robot = move(sample, "battery", { x: -0.03 });
    expect(errors(checkAssembly(robot), "physical").some((issue) => /occupy the same space/.test(issue.message))).toBe(true);
  });

  it("rejects using more parts than the kit has, and flags parts not in the kit", () => {
    const extra = [6, 7].map((n) => ({ id: `motor-extra-${n}`, partId: "kit.v5-smart-motors", position_m: { x: 0, y: 0, z: 0.5 + n * 0.1 }, rotation: [0, 0, 0] as const, subsystem: 3 as const }));
    const report = checkAssembly(withInstances(sample, (list) => [...list, ...extra]));
    expect(errors(report, "kit").some((issue) => /7 × V5 Smart Motors used, but the kit has 6/.test(issue.message))).toBe(true);
    expect(issues(checkAssembly(sample), "kit")[0]!.message).toMatch(/not in the VEX V5 Classroom Super Kit/);
  });

  it("cuts structure on 0.5 in increments and scales mass; refuses to cut electronics (R28) or non-cuttable parts", () => {
    const angle = findPart("kit.2x2x20-steel-angles")!;
    const cut = partGeometry(angle, 13);
    expect(cut.mass_kg).toBeCloseTo((angle.mass_kg.value * 13) / 20, 12);
    expect(cut.boxes[0]!.max.x).toBeCloseTo(13 * holePitch_m, 12);
    expect(() => partGeometry(findPart("kit.4in-omni-directional-wheels")!, 3)).toThrow(/cannot be cut/);
    const report = checkAssembly(withInstances(sample, (list) => list.map((instance) => instance.id === "motor-lift" ? { ...instance, cutToHoles: 1 } : instance)));
    expect(report.buildable).toBe(false);
  });
});

describe("V5RC Override v2.1 robot rules (one test per rule)", () => {
  it("R3: starting size must fit an 18 in cube", () => {
    expect(errors(checkAssembly(sample), "R3")).toEqual([]);
    const tall = move(sample, "radio", { z: 0.4 });
    expect(errors(checkAssembly(tall), "R3")[0]!.message).toMatch(/must fit 18\.00 in/);
  });

  it("SG2: an expanded pose wider than 24 in fails; SG3: taller than 50 in fails", () => {
    const radio = sample.instances.find((instance) => instance.id === "radio")!;
    const wide = { ...sample, poses: [{ id: "reach", name: "Reach", overrides: [{ instance: "radio", position_m: { ...radio.position_m, x: radio.position_m.x + 0.4 }, rotation: radio.rotation }] }] };
    expect(errors(checkAssembly(wide), "SG2")[0]!.message).toMatch(/pose reach/);
    expect(errors(checkAssembly(wide), "R3")).toEqual([]);
    const tall = { ...sample, poses: [{ id: "lift", name: "Lift", overrides: [{ instance: "radio", position_m: { ...radio.position_m, z: 1.3 }, rotation: radio.rotation }] }] };
    expect(errors(checkAssembly(tall), "SG3")[0]!.message).toMatch(/limit is 50\.00 in/);
    expect(errors(checkAssembly(sample), "SG3")).toEqual([]);
  });

  it("R4: exactly two license plates on opposite sides", () => {
    const one = withInstances(sample, (list) => list.filter((instance) => instance.id !== "plate-back"));
    expect(errors(checkAssembly({ ...one, fasteners: one.fasteners.filter((fastener) => !fastener.id.startsWith("screw-plate-back")) }), "R4")[0]!.message).toMatch(/1 license plate/);
    const sameSide = move(sample, "plate-back", { x: -0.6 });
    expect(errors(checkAssembly(sameSide), "R4").some((issue) => /opposing sides/.test(issue.message))).toBe(true);
    expect(rules.rules.R4.customPlateWidth_m[1]).toBeCloseTo(4.5 * IN, 12);
  });

  it("R6: exactly one Brain", () => {
    const none = withInstances(sample, (list) => list.filter((instance) => instance.id !== "brain"));
    expect(errors(checkAssembly(none), "R6")[0]!.message).toMatch(/0 V5 Robot Brains/);
  });

  it("R7: power access is listed as a manual inspection item", () => {
    expect(issues(checkAssembly(sample), "R7")[0]!.message).toMatch(/Check by hand/);
  });

  it("R10: total motor power at most 88 W", () => {
    // Sample: 5 × 11 W = 55 W. Adding 4 more gives 9 × 11 = 99 W > 88 W.
    const more = withInstances(sample, (list) => [...list, ...[0, 1, 2, 3].map((n) => ({ id: `m${n}`, partId: "kit.v5-smart-motors", position_m: { x: 0, y: 0, z: 1 + n * 0.1 }, rotation: [0, 0, 0] as const, subsystem: 3 as const }))]);
    expect(errors(checkAssembly(more), "R10")[0]!.message).toMatch(/total 99 W; the limit is 88 W/);
  });

  it("R11: Subsystem 2 at most 55 W, and every motor needs a subsystem", () => {
    // 4 drive motors (44 W) + the mechanism motor moved to Subsystem 2 = 55 W: allowed.
    const at = withInstances(sample, (list) => list.map((instance) => instance.id === "motor-lift" ? { ...instance, subsystem: 2 } : instance));
    expect(errors(checkAssembly(at), "R11")).toEqual([]);
    const over = withInstances(at, (list) => [...list, { id: "m-extra", partId: "kit.v5-smart-motors", position_m: { x: 0, y: 0, z: 1 }, rotation: [0, 0, 0], subsystem: 2 }]);
    expect(errors(checkAssembly(over), "R11")[0]!.message).toMatch(/total 66 W; the limit is 55 W/);
    const untagged = withInstances(sample, (list) => list.map((instance) => instance.id === "motor-lift" ? { ...instance, subsystem: undefined } : instance));
    expect(errors(checkAssembly(untagged), "R11")[0]!.message).toMatch(/no subsystem/);
  });

  it("R12: exactly one battery", () => {
    const none = withInstances(sample, (list) => list.filter((instance) => instance.id !== "battery"));
    expect(errors(checkAssembly(none), "R12")[0]!.message).toMatch(/0 V5 Robot Batteries/);
  });

  it("R16: every library part is marked V5-legal with a source (data guard)", () => {
    expect(partLibrary.every((part) => part.v5Legal)).toBe(true);
  });

  it("R18: 3D printed parts fail in competition mode and warn in practice mode", () => {
    const printed = withCustom(sample, [sheet("printed", 0.05, 0.05, 0.003, "sample.pla", "3d-print")]);
    expect(errors(checkAssembly(printed), "R18")[0]!.message).toMatch(/3D printed Robot parts are not allowed/);
    const practice = checkAssembly({ ...printed, mode: "practice" });
    expect(issues(practice, "R18")[0]!.severity).toBe("warning");
    expect(practice.legal).toBe(true);
  });

  it("R22: kit fasteners and standoffs are within the non-VEX size limits (data guard)", () => {
    const limits = rules.rules.R22;
    for (const part of partLibrary) {
      if (part.family === "screw") expect(part.length_m!.value).toBeLessThanOrEqual(limits.maxScrewLength_m);
      if (part.family === "standoff") expect(part.length_m!.value).toBeLessThanOrEqual(limits.maxStandoffLength_m);
      if (part.family === "spacer") expect(part.length_m!.value).toBeLessThanOrEqual(limits.maxSpacerLength_m);
    }
  });

  it("R24: custom plastic thickness, sheet size, material, and piece count", () => {
    const ok = sheet("ok", 0.05, 0.08, 0.0015);
    expect(errors(checkAssembly(withCustom(sample, [ok])), "R24")).toEqual([]);
    expect(errors(checkAssembly(withCustom(sample, [sheet("thick", 0.05, 0.05, 0.002)])), "R24")[0]!.message).toMatch(/at most 0\.07 in/);
    expect(errors(checkAssembly(withCustom(sample, [sheet("big", 0.25, 0.05, 0.0015)])), "R24")[0]!.message).toMatch(/must fit 8\.00 in × 4\.00 in/);
    expect(errors(checkAssembly(withCustom(sample, [sheet("pla", 0.05, 0.05, 0.0015, "sample.pla")])), "R24")[0]!.message).toMatch(/not an R24 plastic/);
    const thirteen = Array.from({ length: 13 }, (_, index) => sheet(`s${index}`, 0.02, 0.02, 0.0015));
    expect(errors(checkAssembly(withCustom(sample, thirteen)), "R24").some((issue) => /13 custom plastic pieces/.test(issue.message))).toBe(true);
  });

  it("R28: electronic parts cannot be cut", () => {
    const report = checkAssembly(withInstances(sample, (list) => list.map((instance) => instance.id === "brain" ? { ...instance, cutToHoles: 1 } : instance)));
    expect(report.issues.some((issue) => /cannot be cut/.test(issue.message))).toBe(true);
  });
});

describe("robot document migration", () => {
  it("migrates a v1 robot with 90° rotations and keeps v1 connections for review", () => {
    const v1 = {
      schemaVersion: 1,
      id: "old.robot",
      partInstances: [{ instanceId: "base", partDefinitionId: "kit.15x30-base-plates", transform: { position_m: [0, 0, 0.1], rotation_xyz_rad: [0, 0, Math.PI / 2] } }],
      connections: [{ id: "c1" }],
      motors: [],
      battery: { outputMode: "regulated", nominalVoltage_V: 12.8, internalResistance_ohm: 0, currentLimit_A: 20, minimumVoltage_V: 12.8, voltageSolverIterations: 2 },
    };
    const migrated = loadRobotAssembly(v1);
    expect(migrated.schemaVersion).toBe(3);
    expect(migrated.kit).toBe("276-7120");
    expect(migrated.instances[0]).toEqual({ id: "base", partId: "kit.15x30-base-plates", position_m: { x: 0, y: 0, z: 0.1 }, rotation: [0, 0, 1] });
    expect(migrated.extensions).toEqual({ "evo.v1": { connections: [{ id: "c1" }], motors: [] } });
    expect(() => loadRobotAssembly({ ...v1, partInstances: [{ ...v1.partInstances[0]!, transform: { position_m: [0, 0, 0], rotation_xyz_rad: [0, 0, 0.3] } }] })).toThrow(/multiple of 90°/);
    expect(() => loadRobotAssembly({ ...sample, schemaVersion: 4 })).toThrow(/newer than supported/);
  });
});

describe("part library data", () => {
  it("every library part that names a kit item exists in an official kit list, with sourced provenance", () => {
    const kitIds = new Set([...kits, ...addOnKits].flatMap((kit) => kit.items.map((item) => item.partId)));
    for (const part of partLibrary) {
      if (part.notInKit !== true) expect(kitIds.has(part.id), part.id).toBe(true);
      for (const value of [part.mass_kg, part.thickness_m, part.length_m, part.diameter_m, ...(part.size_m ?? [])]) {
        if (value === undefined) continue;
        if (value.status === "published") expect(value.source, part.id).toMatch(/^https:\/\//);
        if (value.status !== "published") expect(value.note, part.id).toBeTruthy();
      }
    }
    expect(kitContents.sku).toBe("276-7120");
    expect(kitContents.items.find((item) => item.partId === "kit.v5-smart-motors")?.quantity).toBe(6);
  });

  it("derived channel mass matches the published 1x2x1x35 value when scaled back (method check)", () => {
    // 1x2x1x25 = 0.361 lb × 25/35 (276-2906 is 0.361 lb at 35 holes).
    expect(findPart("kit.1x2x1x25-steel-c-channels")!.mass_kg.value).toBeCloseTo((0.361 * 25) / 35 * LB, 12);
    // Areal-mass method applied to the published 2x2x25 angle: 0.485/(7·25) lb per pitch² × 4·25 = 0.277 lb vs 0.252 lb published (+10 %).
    const areal = 0.485 / (7 * 25);
    expect(Math.abs((areal * 4 * 25) / 0.252 - 1)).toBeLessThan(0.11);
  });
});

describe("attach helpers (keyboard attach path)", () => {
  it("finds the motor mount screw position and suggests the shortest kit screw", async () => {
    const { findAttachCandidates, findShaftCandidates } = await import("../src/index.js");
    // Remove the lift motor's screw, then ask for candidates on the motor.
    const robot = { ...sample, fasteners: sample.fasteners.filter((fastener) => fastener.id !== "screw-motor-lift") };
    const candidates = findAttachCandidates(robot, "motor-lift");
    const mount = candidates.find((candidate) => candidate.holes.some((ref) => ref.instance === "base" && ref.hole === "p8-5"));
    expect(mount).toBeDefined();
    // Head side is the base plate hole; the motor's threaded insert is the far end.
    expect(mount!.holes).toEqual([{ instance: "base", hole: "p8-5" }, { instance: "motor-lift", hole: "m0" }]);
    expect(mount!.threadedEnd).toBe(true);
    expect(mount!.screwPartId).toBe("kit.no8-32-x-1-4in-star-drive-screws");
    const fixed = { ...robot, fasteners: [...robot.fasteners, { id: "new", screwPartId: mount!.screwPartId!, holes: mount!.holes }] };
    expect(checkAssembly(fixed).buildable).toBe(true);
    // Shaft candidates: the front-right axle passes the motor socket and wheel hub.
    const shaftHoles = findShaftCandidates({ ...sample, shafts: [] }, "shaft-wheel-front-right").map((candidate) => `${candidate.hole.instance}:${candidate.hole.hole}`);
    expect(shaftHoles).toEqual(expect.arrayContaining(["motor-front-right:out", "wheel-front-right:hub"]));
  });
});

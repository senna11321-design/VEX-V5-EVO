import { describe, expect, it } from "vitest";
import pneumatics from "../data/pneumatics.json";
import { addOnKits, checkAssembly, findPart, kitQuantity, partGeometry, rules, sampleRobot, type AssemblyInstance, type RobotAssembly } from "../src/index.js";

const PSI = 6894.757;
const kit = addOnKits.find((entry) => entry.sku === "276-8750")!;

let next = 0;
const part = (partId: string): AssemblyInstance => ({ id: `p${next++}`, partId, position_m: { x: -0.6 - next * 0.2, y: 0.6, z: 0.05 }, rotation: [0, 0, 0] });
const withParts = (...ids: string[]): RobotAssembly => { const robot = sampleRobot(); return { ...robot, instances: [...robot.instances, ...ids.map(part)] }; };
const issues = (robot: RobotAssembly, source: string) => checkAssembly(robot).issues.filter((issue) => issue.source === source);

describe("V5 Pneumatics Kit (276-8750)", () => {
  it("is transcribed from the official Kit Contents and is an add-on, not a base kit", () => {
    expect(kit.source).toBe("https://www.vexrobotics.com/276-8750.html#attr-vex_kit_contents");
    expect(kit.items).toHaveLength(19);
    expect(kitQuantity(kit, "pneu.air-tank-200ml")).toBe(1);
    expect(kitQuantity(kit, "pneu.double-acting-solenoid")).toBe(2);
    expect(kitQuantity(kit, "pneu.4mm-tubing-m")).toBe(3);
  });

  it("published specs agree with each other: 100 psi on a 10 mm bore is the 54 N maximum force", () => {
    expect(pneumatics.systemPressure_Pa.value / PSI).toBeCloseTo(100, 0);
    const area = (Math.PI / 4) * pneumatics.cylinderBore_m.value ** 2;
    expect(area * pneumatics.systemPressure_Pa.value).toBeCloseTo(pneumatics.maxForce_N.value, 0);
    for (const cylinder of pneumatics.cylinders) {
      expect(cylinder.extendedLength_m - cylinder.compressedLength_m).toBeCloseTo(cylinder.stroke_m, 9);
      const definition = findPart(cylinder.partId)!;
      expect(definition.mass_kg.value).toBe(cylinder.mass_kg);
      expect(partGeometry(definition).boxes[0]!.max.x).toBe(cylinder.compressedLength_m);
    }
    expect(rules.rules.R25.maxPressure_psi).toBe(100);
  });

  it("R25 allows at most two Air Tanks, and R26 requires the Pressure Gauge", () => {
    expect(issues(withParts("pneu.air-tank-200ml", "pneu.cylinder-50mm", "pneu.pressure-gauge"), "R25")).toEqual([]);
    expect(issues(withParts("pneu.air-tank-200ml", "pneu.cylinder-50mm", "pneu.pressure-gauge"), "R26")).toEqual([]);
    expect(issues(withParts("pneu.air-tank-200ml", "pneu.cylinder-50mm"), "R26").map((issue) => issue.message)).toEqual(["A robot with pneumatics needs the VEX Pressure Gauge, readable without moving parts."]);
    expect(issues(withParts("pneu.air-tank-200ml", "pneu.air-tank-200ml", "pneu.air-tank-200ml", "pneu.pressure-gauge"), "R25").map((issue) => issue.message)).toContain("3 VEX Air Tanks on the robot; the limit is 2.");
    expect(issues(withParts("pneu.cylinder-25mm", "pneu.pressure-gauge"), "R25").map((issue) => issue.message)[0]).toMatch(/no Air Tank/);
  });

  it("counts pneumatic parts against the add-on kit, not the base kit", () => {
    const one = issues(withParts("pneu.air-tank-200ml", "pneu.cylinder-50mm", "pneu.pressure-gauge"), "kit").filter((issue) => issue.message.includes("276-8750"));
    expect(one.every((issue) => issue.severity === "warning")).toBe(true);
    expect(one.map((issue) => issue.message)).toContain("Air Tank 200mL comes from the V5 Pneumatics Kit (276-8750), an add-on kit not included in the VEX V5 Classroom Super Kit; 1 used.");
    const two = issues(withParts("pneu.air-tank-200ml", "pneu.air-tank-200ml", "pneu.pressure-gauge"), "kit");
    expect(two.filter((issue) => issue.severity === "error").map((issue) => issue.message)).toContain("2 × Air Tank 200mL used, but the V5 Pneumatics Kit (276-8750) has 1.");
  });
});

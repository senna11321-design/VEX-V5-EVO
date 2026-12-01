import { describe, expect, it } from "vitest";
import {
  billOfMaterials,
  checkAssembly,
  emptyAssembly,
  findKit,
  findPart,
  kitFor,
  kitNutId,
  kitQuantity,
  kits,
  partGeometry,
  quickBuild,
  sampleRobot,
  type RobotAssembly,
} from "../src/index.js";

const LB = 0.45359237;
const kitIssues = (robot: RobotAssembly) => checkAssembly(robot).issues.filter((issue) => issue.source === "kit");

describe("competition kits (276-7130, 276-7140)", () => {
  it("are transcribed from the official Kit Contents lists with a source and unique part ids", () => {
    expect(kits.map((kit) => kit.sku)).toEqual(["276-7120", "276-7130", "276-7140"]);
    for (const kit of kits) {
      expect(kit.source).toMatch(/^https:\/\/www\.vexrobotics\.com\/.*#attr-vex_kit_contents$/);
      const ids = kit.items.map((item) => item.partId);
      expect(new Set(ids).size, kit.sku).toBe(ids.length);
      for (const item of kit.items) expect(item.quantity, `${kit.sku} ${item.name}`).toBeGreaterThan(0);
    }
    const starter = findKit("276-7130")!;
    const superKit = findKit("276-7140")!;
    expect([starter.items.length, superKit.items.length]).toEqual([84, 93]);
    // Spot checks against the product pages (read 2026-12-01).
    expect(kitQuantity(starter, "kit.v5-smart-motors")).toBe(4);
    expect(kitQuantity(superKit, "kit.v5-smart-motors")).toBe(8);
    expect(kitQuantity(starter, "kit.2in-standoffs")).toBe(40);
    expect(kitQuantity(superKit, "kit.1x2x1x35-aluminum-c-channels")).toBe(24);
    expect(kitQuantity(superKit, "kit.no8-32-nylock-nuts")).toBe(700);
    expect(kitQuantity(starter, "kit.15x30-base-plates")).toBe(0);
    expect(kitQuantity(superKit, "kit.no32-rubber-bands")).toBe(0);
    expect(kitQuantity(superKit, "kit.no64-rubber-bands")).toBe(20);
  });

  it("aluminum structure uses the published 0.064 in sheet and published or length-scaled weights", () => {
    const channel = findPart("kit.1x2x1x25-aluminum-c-channels")!;
    expect(channel.material).toBe("aluminum");
    expect(channel.thickness_m!.value).toBeCloseTo(0.064 * 0.0254, 12);
    expect(channel.mass_kg).toMatchObject({ status: "published", value: 0.116 * LB });
    expect(findPart("kit.1x2x1x15-aluminum-c-channels")!.mass_kg.value).toBeCloseTo((0.157 * 15 / 35) * LB, 12);
    // Same hole pattern as the steel channel, so it mates the same way.
    const steel = partGeometry(findPart("kit.1x2x1x25-steel-c-channels")!);
    const aluminum = partGeometry(channel);
    expect([...aluminum.holes.keys()]).toEqual([...steel.holes.keys()]);
    expect(aluminum.mass_kg).toBeLessThan(steel.mass_kg);
  });

  it("checks and the bill of materials count parts against the robot's own kit", () => {
    const sample = sampleRobot();
    expect(kitFor(sample).sku).toBe("276-7120");
    const asStarter: RobotAssembly = { ...sample, kit: "276-7130" };
    expect(kitFor(asStarter).sku).toBe("276-7130");
    const messages = kitIssues(asStarter).map((issue) => issue.message);
    // The base plate is only in the Classroom Super Kit.
    expect(messages.some((message) => message.includes("15x30") && message.includes("276-7130"))).toBe(true);
    const base = billOfMaterials(asStarter).find((row) => row.partId === "kit.15x30-base-plates")!;
    expect(base).toMatchObject({ status: "not-in-kit", kitQuantity: null });
    const motors = billOfMaterials(asStarter).find((row) => row.partId === "kit.v5-smart-motors");
    if (motors !== undefined) expect(motors.kitQuantity).toBe(4);
  });

  it("a 5th motor is over the Competition Starter Kit's 4 but within the Super Kit's 8", () => {
    const motors = (kit: RobotAssembly["kit"]): RobotAssembly => ({
      ...emptyAssembly(),
      kit,
      instances: [0, 1, 2, 3, 4].map((i) => ({ id: `m${i}`, partId: "kit.v5-smart-motors", position_m: { x: i * 0.1, y: 0, z: 0.05 }, rotation: [0, 0, 0] as const })),
    });
    expect(kitIssues(motors("276-7130")).filter((issue) => issue.severity === "error").map((issue) => issue.message)).toContain("5 × V5 Smart Motors used, but the kit has 4.");
    expect(kitIssues(motors("276-7140")).filter((issue) => issue.message.includes("Smart Motor"))).toEqual([]);
  });

  it("screws in competition kits use Nylock nuts, the only #8-32 locking nut they have", () => {
    expect(kitNutId(findKit("276-7120")!)).toBe("kit.no8-32-keps-nuts");
    expect(kitNutId(findKit("276-7130")!)).toBe("kit.no8-32-nylock-nuts");
    expect(kitNutId(findKit("276-7140")!)).toBe("kit.no8-32-nylock-nuts");
  });

  it("Quick Build says why it cannot use a competition kit yet", () => {
    const result = quickBuild({ schemaVersion: 1, kit: "276-7140", base: "rectangular", arm: "none", flipper: "none", drive: { wheels: 4, wheel: "4in-omni", cartridge_rpm: 200 } });
    expect(result.status).toBe("unsupported");
    if (result.status === "unsupported") expect(result.reasons[0]).toMatch(/15x30 base plate.*276-7140/);
  });
});

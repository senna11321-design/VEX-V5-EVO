import { describe, expect, it } from "vitest";
import builderDefaults from "../data/builder-defaults.json";
import { applyTransform, checkAssembly, jointSweep, jointTransform, placeAssembly, sampleRobot, type Joint, type RobotAssembly } from "../src/index.js";

const sample = sampleRobot();
const inch = 0.0254;

/** Gear on the lift shaft turning about the shaft (+y) through the hub. */
const gearJoint: Joint = {
  id: "gear",
  kind: "revolute",
  moving: ["gear-lift"],
  on: { shaft: "axle-gear-lift" },
  axis: { x: 0, y: 1, z: 0 },
  origin_m: { x: 0.1386, y: 0.128755, z: 0.0508 },
  limits: [0, Math.PI / 2],
  drive: { motor: "motor-lift", ratio: 1 },
};

/** The deck with Brain and radio sliding straight up off the standoffs. */
const deckLift = (top_m: number): Joint => ({
  id: "lift",
  kind: "linear",
  moving: ["deck", "brain", "radio"],
  on: { track: "standoff-1" },
  axis: { x: 0, y: 0, z: 1 },
  origin_m: { x: 0, y: 0, z: 0 },
  limits: [0, top_m],
});

const withJoints = (joints: readonly Joint[]): RobotAssembly => ({ ...sample, joints });
const errors = (robot: RobotAssembly, source: string) => checkAssembly(robot).issues.filter((issue) => issue.source === source && issue.severity === "error");
/** Rule errors for the starting pose only (the sample robot also declares a pose). */
const atStart = (robot: RobotAssembly, source: string) => errors(robot, source).filter((issue) => issue.message.startsWith("In the starting pose"));

describe("joint kinematics (hand calculation)", () => {
  it("turns a point 90° about +z through an offset origin, and slides along an axis", () => {
    const turn: Joint = { ...gearJoint, axis: { x: 0, y: 0, z: 1 }, origin_m: { x: 1, y: 1, z: 0 }, limits: [0, Math.PI] };
    // (2,1,0) is 1 m along +x from the origin; a quarter turn about +z puts it 1 m along +y: (1,2,0).
    const p = applyTransform(jointTransform(turn, Math.PI / 2), { x: 2, y: 1, z: 0 });
    expect(p.x).toBeCloseTo(1, 12);
    expect(p.y).toBeCloseTo(2, 12);
    expect(p.z).toBeCloseTo(0, 12);
    const slide = applyTransform(jointTransform(deckLift(1), 0.25), { x: 0.1, y: 0.2, z: 0.3 });
    expect(slide).toEqual({ x: 0.1, y: 0.2, z: 0.55 });
  });

  it("a square gear box turned 45° about its hub grows to half-width 0.015·√2, and the hub does not move", () => {
    // Stored gear box: x ∈ [0.1236, 0.1536], z ∈ [0.0358, 0.0658] → half-width 0.015 m about the hub (0.1386, 0.0508).
    const robot = withJoints([gearJoint]);
    const gear = placeAssembly(robot, undefined, undefined, { gear: Math.PI / 4 }).find((item) => item.instance.id === "gear-lift")!;
    const box = gear.worldBoxes[0]!;
    expect((box.max.x - box.min.x) / 2).toBeCloseTo(0.015 * Math.SQRT2, 9);
    expect((box.max.z - box.min.z) / 2).toBeCloseTo(0.015 * Math.SQRT2, 9);
    const hub = gear.worldHoles.get("hub")!;
    expect(hub.center.x).toBeCloseTo(0.1386, 12);
    expect(hub.center.z).toBeCloseTo(0.0508, 12);
    expect(hub.axis.y).toBeCloseTo(1, 12);
  });

  it("nests joints: a gear on a shaft that rides a lift follows the lift", () => {
    const lift: Joint = { ...deckLift(0.3), moving: ["shaft-gear-lift"], on: { track: "base" } };
    const robot = withJoints([lift, gearJoint]);
    const gear = placeAssembly(robot, undefined, undefined, { lift: 0.1, gear: Math.PI / 4 }).find((item) => item.instance.id === "gear-lift")!;
    expect(gear.worldHoles.get("hub")!.center.z).toBeCloseTo(0.0508 + 0.1, 12);
  });

  it("refuses a joint position outside its limits or for an unknown joint", () => {
    const robot = withJoints([gearJoint]);
    expect(() => placeAssembly(robot, undefined, undefined, { gear: 2 })).toThrow(/outside its limits/);
    expect(() => placeAssembly(robot, undefined, undefined, { ghost: 0 })).toThrow(/joint ghost does not exist/);
  });
});

describe("expansion checks across joint ranges", () => {
  it("samples a revolute joint every 15° and a linear joint at its limits", () => {
    // Revolute [0, π/2] at π/12 steps: 0, 15°, 30°, 45°, 60°, 75°, 90° → 7. Linear [0, 0.3] → 0 and 0.3 → 2. 7 × 2 = 14.
    expect(builderDefaults.jointSampleStep_rad).toBeCloseTo(Math.PI / 12, 12);
    const lift: Joint = { ...deckLift(0.3), moving: ["shaft-gear-lift"], on: { track: "base" } };
    const sweep = jointSweep(withJoints([lift, gearJoint]));
    expect(sweep.complete).toBe(true);
    expect(sweep.states).toHaveLength(14);
  });

  it("SG3: a lift whose top travel reaches 1.3193 m (51.94 in) breaks the 50 in limit; 1.2193 m does not", () => {
    // Stored top of the robot (Brain) is 0.1192884 m. Raising it by 1.2 m: 0.1192884 + 1.2 = 1.3192884 m = 51.94 in > 50 in.
    const tooTall = atStart(withJoints([deckLift(1.2)]), "SG3");
    expect(tooTall).toHaveLength(1);
    expect(tooTall[0]!.message).toBe("In the starting pose with lift at 47.24 in the robot is 51.94 in tall; the limit is 50.00 in.");
    // 0.1192884 + 1.1 = 1.2192884 m = 48.00 in ≤ 50 in.
    expect(errors(withJoints([deckLift(1.1)]), "SG3")).toEqual([]);
    expect(1.1 + 0.1192884).toBeLessThan(50 * inch);
  });

  it("SG2: a deck that slides 0.5 m forward makes the footprint 29.81 in long", () => {
    // Stored x range: −0.00318 … 0.38418 m. The deck's front edge, 0.254 m (10 in), moves to 0.754 m:
    // length = 0.754 + 0.00318 = 0.75718 m = 29.81 in > 24 in.
    const slide: Joint = { ...deckLift(0.5), axis: { x: 1, y: 0, z: 0 } };
    const sg2 = atStart(withJoints([slide]), "SG2");
    expect(sg2).toHaveLength(1);
    expect(sg2[0]!.message).toContain("footprint is 29.81 in × 12.49 in");
  });

  it("reports parts screwed across a joint, since the joint could not move", () => {
    const physical = errors(withJoints([deckLift(0.1)]), "physical");
    expect(physical.map((issue) => issue.message)).toEqual([
      "Fastener screw-deck-1 screws together parts that move with different joints (deck, standoff-1), so the joint could not move.",
      "Fastener screw-deck-2 screws together parts that move with different joints (deck, standoff-2), so the joint could not move.",
    ]);
  });

  it("reports a joint driven by something that is not a motor", () => {
    const physical = errors(withJoints([{ ...gearJoint, drive: { motor: "battery", ratio: 1 } }]), "physical");
    expect(physical.map((issue) => issue.message)).toContain("Joint gear is driven by battery, which is not a V5 Smart Motor.");
  });

  it("falls back to per-joint sweeps above the state cap and says so", () => {
    // Five joints of [−π, π] at 15° → 25 samples each; 25⁵ ≫ the 4096-state cap.
    const wheels = ["front-right", "back-right", "front-left", "back-left"].map((side): Joint => ({
      ...gearJoint, id: `wheel-${side}`, moving: [`wheel-${side}`], on: { shaft: `axle-wheel-${side}` }, limits: [-Math.PI, Math.PI], drive: undefined,
    }));
    const robot = withJoints([...wheels, { ...gearJoint, limits: [-Math.PI, Math.PI] }]);
    const sweep = jointSweep(robot);
    expect(sweep.complete).toBe(false);
    expect(sweep.states.length).toBeLessThanOrEqual(builderDefaults.maxJointSweepStates);
    expect(checkAssembly(robot).issues.some((issue) => issue.severity === "info" && /too many combinations/.test(issue.message))).toBe(true);
  });
});

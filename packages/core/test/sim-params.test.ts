import { afterEach, describe, expect, it } from "vitest";
import { applySimOverrides, driveSpecFromAssembly, OverrideFieldSim, sampleRobot, SIM_PARAM_DEFAULTS, SIM_PARAMS, simParamStatus, simParamValue, validateSimOverrides } from "../src/index.js";

afterEach(() => { applySimOverrides({}); });

/** Drives straight at full command for 1 s and returns the distance (m). */
async function oneSecondDrive(): Promise<number> {
  const spec = driveSpecFromAssembly(sampleRobot());
  const field = await OverrideFieldSim.create([{ id: "r", alliance: "red", spec }], { layout: "empty" });
  const start = field.snapshot().robots[0]!.position_m.x;
  for (let i = 0; i < 240; i += 1) field.step({ r: { left: 1, right: 1, grab: false, release: false } });
  const d = field.snapshot().robots[0]!.position_m.x - start;
  field.dispose();
  return d;
}

describe("Expert physics parameters", () => {
  it("every listed parameter exists in override-sim.json and its default is inside its limits", () => {
    expect(SIM_PARAMS.length).toBeGreaterThanOrEqual(30);
    for (const p of SIM_PARAMS) {
      const v = SIM_PARAM_DEFAULTS[p.path]!;
      expect(v, p.path).toBeGreaterThanOrEqual(p.min);
      expect(v, p.path).toBeLessThanOrEqual(p.max);
    }
    expect(simParamStatus(SIM_PARAMS.find((p) => p.path === "motor.freeSpeed_rad_s")!)).toBe("derived");
  });

  it("validates: unknown paths, non-numbers and out-of-range values are rejected", () => {
    const { valid, errors } = validateSimOverrides({ "motor.freeSpeed_rad_s": 10, "motor.stallTorque_Nm": 99, "nope.x": 1, "friction.objectOnTile": "a" });
    expect(valid).toEqual({ "motor.freeSpeed_rad_s": 10 });
    expect(errors).toEqual(["Stall torque must be between 0.05 and 5 N·m.", "nope.x is not an editable parameter.", "Pin/Cup on tile must be a number."]);
  });

  it("halving the motor free speed roughly halves a 1 s full-power drive, and reset restores it", async () => {
    // Free speed 20.94 rad/s; at full command the wheels approach it, so the distance scales with it.
    const normal = await oneSecondDrive();
    applySimOverrides({ "motor.freeSpeed_rad_s": SIM_PARAM_DEFAULTS["motor.freeSpeed_rad_s"]! / 2 });
    expect(simParamValue("motor.freeSpeed_rad_s")).toBeCloseTo(10.472, 3);
    const slow = await oneSecondDrive();
    expect(slow / normal).toBeGreaterThan(0.4);
    expect(slow / normal).toBeLessThan(0.6);
    applySimOverrides({});
    expect(simParamValue("motor.freeSpeed_rad_s")).toBe(SIM_PARAM_DEFAULTS["motor.freeSpeed_rad_s"]);
    expect(await oneSecondDrive()).toBeCloseTo(normal, 6);
  });
});

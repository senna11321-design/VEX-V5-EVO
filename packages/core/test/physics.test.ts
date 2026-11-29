import { describe, expect, it } from "vitest";
import {
  FixedStepClock,
  RapierPhysicsWorld,
  assessConnectionDamage,
  assessPartDamage,
  beltTransmission,
  computeWheelContact,
  inputsAtTick,
  mecanumWheelSpeeds,
  nextRandom,
  readDistance,
  readEncoderTicks,
  readGyroRate,
  ReplayRecorder,
  toothCountTransmission,
  torqueAtSpeed,
  transmitMotorOutput,
  validateReplay,
  calculatePartMassProperties,
  createDefaultPartDesign,
  illustrativeMaterials,
  makeVexHalfInchPattern,
  PolygonExtrusionBackend,
  toPhysicsBodySpec,
  type BatteryModel,
  type DamagePreset,
  type FrictionCoefficients,
  type MotorModel,
  type PhysicsWorldConfig,
  type WheelModel,
} from "../src/index.js";
import { stepMotorBank } from "../src/physics/motor.js";
import demoData from "../data/physics-demo.json";

const worldConfig: PhysicsWorldConfig = {
  schemaVersion: 1,
  fixedTimestep_s: 1 / 240,
  gravity_m_s2: { x: 0, y: 0, z: 0 },
  solverIterations: 8,
  maxCcdSubsteps: 1,
};

const preset: DamagePreset = {
  id: "realistic",
  strengthMultiplier: 1,
  warningFraction: 0.8,
};

const motor: MotorModel = demoData.robot.motor;
const regulatedBattery: BatteryModel = {
  ...demoData.robot.battery,
  outputMode: "regulated",
};
const friction: FrictionCoefficients = {
  staticCoefficient: 0.8,
  kineticCoefficient: 0.6,
};
const standardWheel: WheelModel = {
  id: "wheel.synthetic",
  type: "standard",
  radius_m: 0.0508,
  tractionDirection: { x: 1, y: 0, z: 0 },
  lateralFrictionScale: 1,
};

describe("fixed-step physics timing", () => {
  it("turns 60 Hz frame durations into 240 Hz physics steps", () => {
    const clock = new FixedStepClock(1 / 240, 8);
    let tickCount = 0;

    const result = clock.advance(1 / 60, () => {
      tickCount += 1;
    });

    expect(tickCount).toBe(4);
    expect(result.steps).toBe(4);
    expect(result.interpolationAlpha).toBeCloseTo(0, 10);
  });

  it("retains accumulated time after the configured per-frame step cap", () => {
    const clock = new FixedStepClock(0.01, 2);
    const result = clock.advance(0.05, () => undefined);
    expect(result.steps).toBe(2);
    expect(result.interpolationAlpha).toBeCloseTo(3, 10);
  });
});

describe("V5-oriented motor and drivetrain models", () => {
  it("interpolates the configured torque-speed curve", () => {
    expect(torqueAtSpeed(motor, 0)).toBe(2.1);
    expect(torqueAtSpeed(motor, motor.freeSpeed_rad_s / 2)).toBeCloseTo(1.05);
    expect(torqueAtSpeed(motor, motor.freeSpeed_rad_s)).toBe(0);
  });

  it("models the V5 battery as regulated and enforces its current limit", () => {
    const output = stepMotorBank(
      Array.from({ length: 10 }, (_, index) => ({
        model: { ...motor, id: `motor-${index}` },
        speed_rad_s: 0,
        command: 1,
        temperature_K: 293.15,
      })),
      regulatedBattery,
      1 / 240,
      293.15,
    );

    expect(output.terminalVoltage_V).toBe(12.8);
    expect(output.totalCurrent_A).toBeCloseTo(20);
    expect(output.motors[0]!.torque_Nm).toBeCloseTo(1.68);
  });

  it("solves configurable Thevenin battery sag", () => {
    const output = stepMotorBank(
      [{ model: motor, speed_rad_s: 0, command: 1, temperature_K: 293.15 }],
      {
        outputMode: "thevenin",
        nominalVoltage_V: 12,
        internalResistance_ohm: 0.5,
        currentLimit_A: 20,
        minimumVoltage_V: 0,
        voltageSolverIterations: 12,
      },
      1 / 240,
      293.15,
    );

    expect(output.terminalVoltage_V).toBeLessThan(12);
    expect(output.terminalVoltage_V).toBeCloseTo(10.9324, 4);
  });

  it("updates motor temperature from configured current and thermal parameters", () => {
    const output = stepMotorBank(
      [{ model: motor, speed_rad_s: 0, command: 1, temperature_K: 293.15 }],
      regulatedBattery,
      1 / 240,
      293.15,
    );

    expect(output.motors[0]!.temperature_K).toBeGreaterThan(293.15);
  });

  it("applies the data-defined motor thermal current derating levels", () => {
    const output = stepMotorBank(
      [{ model: motor, speed_rad_s: 0, command: 1, temperature_K: 343.15 }],
      regulatedBattery,
      1 / 240,
      293.15,
    );

    expect(output.motors[0]!.current_A).toBeCloseTo(0.625);
    expect(output.motors[0]!.torque_Nm).toBeCloseTo(0.525);
  });

  it("calculates gear, chain, and belt ratios with torque efficiency", () => {
    const gears = toothCountTransmission("gear", 12, 60, 0.9);
    const chain = toothCountTransmission("chain", 12, 24, 0.95);
    const belt = beltTransmission(0.02, 0.06, 0.9);

    expect(transmitMotorOutput(gears, 60, 1)).toEqual({
      outputSpeed_rad_s: 12,
      outputTorque_Nm: 4.5,
    });
    expect(chain.motorToOutput).toBe(2);
    expect(belt.motorToOutput).toBe(3);
  });
});

describe("wheel contact and drive kinematics", () => {
  it("uses static and kinetic friction limits to report wheel slip", () => {
    const staticContact = computeWheelContact(standardWheel, {
      wheelAngularSpeed_rad_s: 0,
      groundSpeedAlongTraction_m_s: 0,
      normalLoad_N: 10,
      requestedTraction_N: 5,
      friction,
    });
    const slippingContact = computeWheelContact(standardWheel, {
      wheelAngularSpeed_rad_s: 20,
      groundSpeedAlongTraction_m_s: 0,
      normalLoad_N: 10,
      requestedTraction_N: 20,
      friction,
    });

    expect(staticContact.traction_N).toBe(5);
    expect(staticContact.slipping).toBe(false);
    expect(slippingContact.slipSpeed_m_s).toBeCloseTo(1.016);
    expect(slippingContact.traction_N).toBeCloseTo(6);
    expect(slippingContact.slipping).toBe(true);
  });

  it("maps chassis translation and rotation to four mecanum wheel speeds", () => {
    const geometry = {
      wheelRadius_m: 0.05,
      yawLeverArm_m: 0.3,
      rollerSigns: [-1, 1, 1, -1] as const,
      yawSigns: [-1, 1, -1, 1] as const,
    };

    expect(
      mecanumWheelSpeeds(
        { forwardSpeed_m_s: 1, lateralSpeed_m_s: 0, yawRate_rad_s: 0 },
        geometry,
      ),
    ).toEqual([20, 20, 20, 20]);
    expect(
      mecanumWheelSpeeds(
        { forwardSpeed_m_s: 0, lateralSpeed_m_s: 1, yawRate_rad_s: 0 },
        geometry,
      ),
    ).toEqual([-20, 20, 20, -20]);
    const yawSpeeds = mecanumWheelSpeeds(
      { forwardSpeed_m_s: 0, lateralSpeed_m_s: 0, yawRate_rad_s: 1 },
      geometry,
    );
    expect(yawSpeeds[0]).toBeCloseTo(-6);
    expect(yawSpeeds[1]).toBeCloseTo(6);
    expect(yawSpeeds[2]).toBeCloseTo(-6);
    expect(yawSpeeds[3]).toBeCloseTo(6);
  });
});

describe("connection and part damage", () => {
  it("breaks at the configured fastener load and warns below it", () => {
    const strength = { tension_N: 100, shear_N: 60, torque_Nm: 2 };
    expect(
      assessConnectionDamage(strength, { tension_N: 80 }, 0.01, preset).state,
    ).toBe("near-failure");
    expect(
      assessConnectionDamage(strength, { tension_N: 100 }, 0.01, preset),
    ).toMatchObject({ state: "broken", breakingChannel: "tension" });
  });

  it("converts impulse to average force over the fixed physics tick", () => {
    expect(
      assessConnectionDamage(
        { tension_N: 100, shear_N: 60, torque_Nm: 2 },
        { shearImpulse_Ns: 0.6 },
        0.01,
        preset,
      ),
    ).toMatchObject({ state: "broken", breakingChannel: "shear" });
  });

  it("marks material yielding and part breakage at their data thresholds", () => {
    const thresholds = {
      yieldStress_Pa: 100,
      breakStress_Pa: 200,
      bendMoment_Nm: 5,
    };
    expect(assessPartDamage(thresholds, 99, 4.9)).toBe("intact");
    expect(assessPartDamage(thresholds, 100, 0)).toBe("yielded");
    expect(assessPartDamage(thresholds, 200, 0)).toBe("broken");
  });
});

describe("sensor models and replay", () => {
  it("quantizes motor rotation with V5 cartridge encoder resolutions", () => {
    expect(readEncoderTicks(Math.PI, { ticksPerRevolution: 1800 })).toBe(900);
    expect(readEncoderTicks(Math.PI, { ticksPerRevolution: 900 })).toBe(450);
    expect(readEncoderTicks(Math.PI, { ticksPerRevolution: 300 })).toBe(150);
  });

  it("repeats gyro and distance noise from the same seed", () => {
    const gyroModel = {
      bias_rad_s: 0.01,
      driftRate_rad_s2: 0.001,
      noiseAmplitude_rad_s: 0.02,
    };
    const gyroState = { drift_rad_s: 0, randomState: 42 };
    expect(
      readGyroRate(1, gyroModel, gyroState, 1 / 240),
    ).toEqual(readGyroRate(1, gyroModel, gyroState, 1 / 240));

    const distanceModel = {
      minimumRange_m: 0.02,
      maximumRange_m: 2,
      noiseAmplitude_m: 0.01,
    };
    expect(readDistance(1, distanceModel, 42)).toEqual(
      readDistance(1, distanceModel, 42),
    );
    expect(readDistance(3, distanceModel, 42).distance_m).toBeNull();
    expect(nextRandom(42)).toEqual(nextRandom(42));
  });

  it("validates replay input order and returns the tick's recorded controls", () => {
    const replay = {
      schemaVersion: 1 as const,
      simulationVersion: "0.1.0",
      fixedTimestep_s: 1 / 240,
      randomSeed: 42,
      initialStateDocumentId: "sample.robot",
      inputs: [
        { tick: 0, controlId: "drive", value: 0 },
        { tick: 1, controlId: "drive", value: 0.5 },
        { tick: 1, controlId: "turn", value: -0.25 },
      ],
    };

    expect(validateReplay(replay)).toBeUndefined();
    expect(inputsAtTick(replay, 1)).toEqual(replay.inputs.slice(1));
    expect(() =>
      validateReplay({
        ...replay,
        inputs: [replay.inputs[1]!, replay.inputs[0]!],
      }),
    ).toThrow(/ordered by tick/);
  });

  it("records and freezes replay header and input data", () => {
    const recorder = new ReplayRecorder({
      simulationVersion: "0.1.0",
      fixedTimestep_s: 1 / 240,
      randomSeed: 42,
      initialStateDocumentId: "sample.robot",
    });
    recorder.record(0, "drive", 0.25);
    recorder.record(1, "turn", -0.5);
    expect(recorder.finish()).toEqual({
      schemaVersion: 1,
      simulationVersion: "0.1.0",
      fixedTimestep_s: 1 / 240,
      randomSeed: 42,
      initialStateDocumentId: "sample.robot",
      inputs: [
        { tick: 0, controlId: "drive", value: 0.25 },
        { tick: 1, controlId: "turn", value: -0.5 },
      ],
    });
  });
});

describe("Rapier WASM engine adapter", () => {
  it("keeps a two-block stack stable on a fixed floor", async () => {
    const world = await RapierPhysicsWorld.create({
      ...worldConfig,
      gravity_m_s2: { x: 0, y: 0, z: -9.80665 },
    });
    const shape = { type: "box" as const, halfExtents_m: { x: 0.1, y: 0.1, z: 0.1 } };
    world.createBody({
      id: "floor",
      motion: "fixed",
      position_m: { x: 0, y: 0, z: -0.1 },
      mass_kg: 0,
      shape: { type: "box", halfExtents_m: { x: 1, y: 1, z: 0.1 } },
      frictionCoefficient: 0.8,
      restitutionCoefficient: 0,
    });
    for (const [id, z] of [["lower", 0.1], ["upper", 0.3]] as const) {
      world.createBody({
        id,
        motion: "dynamic",
        position_m: { x: 0, y: 0, z },
        mass_kg: 1,
        shape,
        frictionCoefficient: 0.8,
        restitutionCoefficient: 0,
      });
    }
    for (let tick = 0; tick < 480; tick += 1) world.step();
    const lower = world.bodyState("lower").position_m;
    const upper = world.bodyState("upper").position_m;
    expect(lower.x).toBeCloseTo(0, 2);
    expect(upper.x).toBeCloseTo(0, 2);
    expect(lower.z).toBeCloseTo(0.1, 2);
    expect(upper.z).toBeCloseTo(0.3, 2);
    world.dispose();
  });

  it("topples a block when an off-center horizontal force exceeds restoring torque", async () => {
    const world = await RapierPhysicsWorld.create({
      ...worldConfig,
      gravity_m_s2: { x: 0, y: 0, z: -9.80665 },
    });
    world.createBody({
      id: "floor",
      motion: "fixed",
      position_m: { x: 0, y: 0, z: -0.1 },
      mass_kg: 0,
      shape: { type: "box", halfExtents_m: { x: 2, y: 2, z: 0.1 } },
      frictionCoefficient: 0.8,
      restitutionCoefficient: 0,
    });
    world.createBody({
      id: "block",
      motion: "dynamic",
      position_m: { x: 0, y: 0, z: 0.1 },
      mass_kg: 1,
      shape: { type: "box", halfExtents_m: { x: 0.1, y: 0.1, z: 0.1 } },
      frictionCoefficient: 0.8,
      restitutionCoefficient: 0,
    });
    for (let tick = 0; tick < 72; tick += 1) {
      world.applyBodyForceAtPoint(
        "block",
        { x: 20, y: 0, z: 0 },
        { x: 0, y: 0, z: 0.2 },
      );
      world.step();
    }
    const rotation = world.bodyState("block").rotationQuaternion;
    expect(Math.abs(rotation.y)).toBeGreaterThan(0.2);
    world.dispose();
  });

  it("advances a free-moving body by the hand-calculated 0.5 m in one second", async () => {
    const world = await RapierPhysicsWorld.create(worldConfig);
    world.createBody({
      id: "robot",
      motion: "dynamic",
      position_m: { x: 0, y: 0, z: 0 },
      mass_kg: 2,
      shape: { type: "box", halfExtents_m: { x: 0.1, y: 0.1, z: 0.1 } },
      frictionCoefficient: 0,
      restitutionCoefficient: 0,
    });
    world.setBodyLinearVelocity("robot", { x: 0.5, y: 0, z: 0 });

    for (let tick = 0; tick < 240; tick += 1) world.step();

    expect(world.bodyState("robot").position_m.x).toBeCloseTo(0.5, 5);
    world.dispose();
  });

  it("applies force for one tick only unless the caller reapplies it", async () => {
    const world = await RapierPhysicsWorld.create(worldConfig);
    world.createBody({
      id: "robot",
      motion: "dynamic",
      position_m: { x: 0, y: 0, z: 0 },
      mass_kg: 2,
      shape: { type: "box", halfExtents_m: { x: 0.1, y: 0.1, z: 0.1 } },
      frictionCoefficient: 0,
      restitutionCoefficient: 0,
    });
    world.applyBodyForce("robot", { x: 200, y: 0, z: 0 });
    for (let tick = 0; tick < 240; tick += 1) world.step();
    const state = world.bodyState("robot");
    expect(state.linearVelocity_m_s.x).toBeCloseTo(5 / 12, 5);
    expect(state.position_m.x).toBeGreaterThan(0.414);
    expect(state.position_m.x).toBeLessThan(0.417);
    world.dispose();
  });

  it("keeps a modeled part's geometric origin fixed while offsetting its center of mass", async () => {
    const world = await RapierPhysicsWorld.create(worldConfig);
    world.createBody({
      id: "asymmetric-part",
      motion: "dynamic",
      position_m: { x: 1, y: 2, z: 3 },
      mass_kg: 1,
      shape: { type: "box", halfExtents_m: { x: 0.1, y: 0.1, z: 0.1 } },
      centerOfMassOffset_m: { x: -0.02, y: 0, z: 0 },
      frictionCoefficient: 0,
      restitutionCoefficient: 0,
    });
    expect(world.bodyState("asymmetric-part").position_m.x).toBeCloseTo(1);
    expect(world.bodyState("asymmetric-part").centerOfMass_m.x).toBeCloseTo(0.98);
    world.dispose();
  });

  it("passes calculated part mass properties into Rapier without moving its geometry", async () => {
    const base = createDefaultPartDesign();
    const design = {
      ...base,
      features: [...base.features, {
        ...makeVexHalfInchPattern("one-offset-hole", 1, 1, 0.006),
        offsetX_m: 0.025,
      }],
    };
    const backend = new PolygonExtrusionBackend();
    const expected = calculatePartMassProperties(design, illustrativeMaterials[0]!, backend);
    const world = await RapierPhysicsWorld.create(worldConfig);
    // The plate is centred in x and y, so the body origin (bounding-box centre) is at x = 0 in part coordinates.
    world.createBody(toPhysicsBodySpec(
      design,
      illustrativeMaterials[0]!,
      backend,
      { x: 1, y: 0, z: 0 },
      0.4,
    ));
    const state = world.bodyState(design.id);
    expect(state.position_m.x).toBe(1);
    expect(state.centerOfMass_m.x).toBeCloseTo(1 + expected.centerOfMass_m.x, 6);
    expect(state.centerOfMass_m.x).toBeLessThan(1);
    world.dispose();
  });

  it("passes collision motion from a 2 kg robot into a pin with hand-calculated momentum", async () => {
    const world = await RapierPhysicsWorld.create(worldConfig);
    world.createBody({
      id: "robot",
      motion: "dynamic",
      position_m: { x: 0, y: 0, z: 0 },
      mass_kg: 2,
      shape: { type: "sphere", radius_m: 0.1 },
      frictionCoefficient: 0,
      restitutionCoefficient: 0,
    });
    world.createBody({
      id: "pin",
      motion: "dynamic",
      position_m: { x: 0.6, y: 0, z: 0 },
      mass_kg: 0.1,
      shape: { type: "sphere", radius_m: 0.1 },
      frictionCoefficient: 0,
      restitutionCoefficient: 0,
    });
    world.setBodyLinearVelocity("robot", { x: 0.5, y: 0, z: 0 });

    for (let tick = 0; tick < 240; tick += 1) world.step();

    const pinTravel_m = world.bodyState("pin").position_m.x - 0.6;
    const expectedSharedSpeed_m_s = (2 * 0.5) / (2 + 0.1);
    const expectedPostContactTravel_m = expectedSharedSpeed_m_s * 0.2;
    expect(pinTravel_m).toBeGreaterThan(0);
    expect(pinTravel_m).toBeCloseTo(expectedPostContactTravel_m, 1);
    world.dispose();
  });

  it("removes a fixed joint and leaves both bodies simulated when its fastener breaks", async () => {
    const world = await RapierPhysicsWorld.create(worldConfig);
    const box = { type: "box" as const, halfExtents_m: { x: 0.1, y: 0.1, z: 0.1 } };
    for (const [id, x] of [["base", 0], ["arm", 0.2]] as const) {
      world.createBody({
        id,
        motion: "dynamic",
        position_m: { x, y: 0, z: 0 },
        mass_kg: 1,
        shape: box,
        frictionCoefficient: 0,
        restitutionCoefficient: 0,
      });
    }
    world.createJoint({
      id: "fastened-arm",
      type: "fixed",
      bodyA: "base",
      bodyB: "arm",
      anchorA_m: { x: 0.1, y: 0, z: 0 },
      anchorB_m: { x: -0.1, y: 0, z: 0 },
      strength: { tension_N: 100, shear_N: 60, torque_Nm: 2 },
      damagePreset: preset,
    });
    world.recordConnectionLoad("fastened-arm", { tension_N: 100 });

    const report = world.step();

    expect(report.connectionsBroken).toHaveLength(1);
    expect(report.connectionsBroken[0]!.connectionId).toBe("fastened-arm");
    expect(world.bodyState("base")).toBeDefined();
    expect(world.bodyState("arm")).toBeDefined();
    world.dispose();
  });

  it("repeats the same snapshot for identical world construction and tick order", async () => {
    async function makeSnapshot(): Promise<Uint8Array> {
      const world = await RapierPhysicsWorld.create(worldConfig);
      world.createBody({
        id: "body",
        motion: "dynamic",
        position_m: { x: 0, y: 0, z: 1 },
        mass_kg: 1,
        shape: { type: "sphere", radius_m: 0.1 },
        frictionCoefficient: 0.4,
        restitutionCoefficient: 0,
      });
      for (let tick = 0; tick < 120; tick += 1) world.step();
      const result = world.snapshot();
      world.dispose();
      return result;
    }

    expect(Array.from(await makeSnapshot())).toEqual(
      Array.from(await makeSnapshot()),
    );
  });
});

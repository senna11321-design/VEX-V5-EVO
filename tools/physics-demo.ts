import demo from "../packages/core/data/physics-demo.json";
import kit from "../packages/core/data/v5-classroom-super-kit.json";
import {
  RapierPhysicsWorld,
  computeWheelContact,
  stepMotorBank,
  transmitMotorOutput,
  type BatteryModel,
  type MotorModel,
  type PhysicsWorldConfig,
  type TransmissionModel,
  type WheelModel,
} from "../packages/core/src/index.js";

const worldConfig: PhysicsWorldConfig = {
  schemaVersion: 1,
  fixedTimestep_s: demo.simulation.fixedTimestep_s,
  gravity_m_s2: demo.simulation.gravity_m_s2,
  solverIterations: demo.simulation.solverIterations,
  maxCcdSubsteps: demo.simulation.maxCcdSubsteps,
};
const world = await RapierPhysicsWorld.create(worldConfig);
const floor = demo.simulation.floor;
const robot = demo.robot;
const pin = demo.pin;
const motorModel: MotorModel = robot.motor;
const batteryModel: BatteryModel = {
  ...robot.battery,
  outputMode: "regulated",
};
const transmission: TransmissionModel = {
  ...robot.externalTransmission,
  kind: "gear",
};
const bodyContact = {
  restitutionCoefficient: 0,
  frictionCoefficient: robot.contactFrictionCoefficient,
};

world.createBody({
  id: "field.floor",
  motion: "fixed",
  position_m: floor.position_m,
  mass_kg: 0,
  shape: { type: "box", halfExtents_m: floor.halfExtents_m },
  frictionCoefficient: floor.frictionCoefficient,
  restitutionCoefficient: 0,
});
world.createBody({
  id: "robot.chassis",
  motion: "dynamic",
  position_m: robot.initialPosition_m,
  mass_kg: robot.mass_kg,
  shape: { type: "box", halfExtents_m: robot.chassisHalfExtents_m },
  ...bodyContact,
});
world.createBody({
  id: "game.pin.synthetic",
  motion: "dynamic",
  position_m: pin.initialPosition_m,
  mass_kg: pin.mass_kg,
  shape: { type: "sphere", radius_m: pin.radius_m },
  frictionCoefficient: pin.frictionCoefficient,
  restitutionCoefficient: pin.restitutionCoefficient,
});

const wheel: WheelModel = {
  id: "v5-demo.4-inch-wheel",
  type: "standard",
  radius_m: robot.wheelRadius_m,
  tractionDirection: { x: 1, y: 0, z: 0 },
  lateralFrictionScale: 1,
};
const tickCount = Math.round(
  demo.simulation.duration_s / demo.simulation.fixedTimestep_s,
);
let contactEventCount = 0;
let motorOutput = stepMotorBank(
  [],
  batteryModel,
  demo.simulation.fixedTimestep_s,
  demo.simulation.ambientTemperature_K,
);

for (let tick = 0; tick < tickCount; tick += 1) {
  const chassis = world.bodyState("robot.chassis");
  const motorSpeed_rad_s =
    (chassis.linearVelocity_m_s.x / wheel.radius_m) *
    transmission.motorToOutput;
  const motorInputs = Array.from({ length: robot.motorCount }, (_, index) => ({
    model: { ...motorModel, id: `v5-smart-motor-${index + 1}` },
    speed_rad_s: motorSpeed_rad_s,
    command: robot.motorCommand,
    temperature_K:
      motorOutput.motors[index]?.temperature_K ??
      demo.simulation.ambientTemperature_K,
  }));
  motorOutput = stepMotorBank(
    motorInputs,
    batteryModel,
    demo.simulation.fixedTimestep_s,
    demo.simulation.ambientTemperature_K,
  );

  const forcePerWheel_N = motorOutput.motors.reduce((total, motorResult) => {
    const output = transmitMotorOutput(
      transmission,
      motorSpeed_rad_s,
      motorResult.torque_Nm,
    );
    const contact = computeWheelContact(wheel, {
      wheelAngularSpeed_rad_s: output.outputSpeed_rad_s,
      groundSpeedAlongTraction_m_s: chassis.linearVelocity_m_s.x,
      normalLoad_N:
        (robot.mass_kg * Math.abs(demo.simulation.gravity_m_s2.z)) /
        robot.wheelCount,
      requestedTraction_N: output.outputTorque_Nm / wheel.radius_m,
      friction: robot.wheelFriction,
    });
    return total + contact.traction_N;
  }, 0);
  // APPROXIMATION: Drive wheel contact is represented by the sum of per-wheel
  // traction forces applied at the chassis center; wheel spin and chassis pitch
  // are not separate rigid bodies in this first runnable Super Kit scenario.
  world.applyBodyForce(
    "robot.chassis",
    { x: forcePerWheel_N, y: 0, z: 0 },
  );
  const report = world.step();
  contactEventCount += report.contacts.length;
}

const robotPosition = world.bodyState("robot.chassis").position_m;
const pinPosition = world.bodyState("game.pin.synthetic").position_m;
console.log(
  JSON.stringify(
    {
      scenario: demo.id,
      calibrationStatus: demo.calibrationStatus,
      kitProfile: kit.id,
      simulatedTicks: tickCount,
      robotTravel_m: robotPosition.x - robot.initialPosition_m.x,
      robotSpeed_m_s: world.bodyState("robot.chassis").linearVelocity_m_s.x,
      pinTravel_m: pinPosition.x - pin.initialPosition_m.x,
      batteryTerminalVoltage_V: motorOutput.terminalVoltage_V,
      batteryCurrent_A: motorOutput.totalCurrent_A,
      motorTemperature_K: motorOutput.motors.map((motorResult) => ({
        motorId: motorResult.id,
        temperature_K: motorResult.temperature_K,
      })),
      observedContactForceEvents: contactEventCount,
      notes: demo.modelNotes,
    },
    null,
    2,
  ),
);
world.dispose();

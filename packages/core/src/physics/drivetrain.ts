import { assertPositive } from "./types.js";

export type TransmissionKind = "gear" | "chain" | "belt";

export interface TransmissionModel {
  readonly kind: TransmissionKind;
  /** Motor speed divided by output speed. */
  readonly motorToOutput: number;
  readonly efficiency: number;
}

export interface TransmissionOutput {
  readonly outputSpeed_rad_s: number;
  readonly outputTorque_Nm: number;
}

/** Applies the configured speed ratio and power-transfer efficiency. */
export function transmitMotorOutput(
  model: TransmissionModel,
  motorSpeed_rad_s: number,
  motorTorque_Nm: number,
): TransmissionOutput {
  validateTransmission(model);
  if (!Number.isFinite(motorSpeed_rad_s) || !Number.isFinite(motorTorque_Nm)) {
    throw new RangeError("motor speed and torque must be finite");
  }
  return {
    outputSpeed_rad_s: motorSpeed_rad_s / model.motorToOutput,
    outputTorque_Nm: motorTorque_Nm * model.motorToOutput * model.efficiency,
  };
}

/** Gear or chain ratio from tooth counts: output speed = input / ratio. */
export function toothCountTransmission(
  kind: "gear" | "chain",
  drivingTeeth: number,
  drivenTeeth: number,
  efficiency: number,
): TransmissionModel {
  assertPositive(drivingTeeth, "drivingTeeth");
  assertPositive(drivenTeeth, "drivenTeeth");
  const model = {
    kind,
    motorToOutput: drivenTeeth / drivingTeeth,
    efficiency,
  } as const;
  validateTransmission(model);
  return model;
}

/** Belt ratio from pulley pitch diameters. */
export function beltTransmission(
  drivingPitchDiameter_m: number,
  drivenPitchDiameter_m: number,
  efficiency: number,
): TransmissionModel {
  assertPositive(drivingPitchDiameter_m, "drivingPitchDiameter_m");
  assertPositive(drivenPitchDiameter_m, "drivenPitchDiameter_m");
  const model = {
    kind: "belt",
    motorToOutput: drivenPitchDiameter_m / drivingPitchDiameter_m,
    efficiency,
  } as const;
  validateTransmission(model);
  return model;
}

function validateTransmission(model: TransmissionModel): void {
  assertPositive(model.motorToOutput, "motorToOutput");
  if (!Number.isFinite(model.efficiency) || model.efficiency <= 0 || model.efficiency > 1) {
    throw new RangeError("efficiency must be greater than zero and at most one");
  }
}

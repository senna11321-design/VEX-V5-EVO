import {
  assertNonNegative,
  assertPositive,
  assertPositiveInteger,
} from "./types.js";

export interface TorqueSpeedPoint {
  readonly speed_rad_s: number;
  readonly torque_Nm: number;
}

export interface MotorModel {
  readonly id: string;
  readonly nominalVoltage_V: number;
  readonly stallTorque_Nm: number;
  readonly stallCurrent_A: number;
  readonly freeSpeed_rad_s: number;
  readonly currentLimit_A: number;
  readonly windingResistance_ohm: number;
  readonly torqueSpeedCurve: readonly TorqueSpeedPoint[];
  readonly thermalParameters: {
    readonly capacity_J_per_K: number;
    readonly resistance_K_per_W: number;
    readonly currentDeratingLevels?: readonly {
      readonly temperature_K: number;
      readonly currentFraction: number;
    }[];
  };
}

export interface BatteryModel {
  readonly outputMode: "regulated" | "thevenin";
  readonly nominalVoltage_V: number;
  readonly internalResistance_ohm: number;
  readonly currentLimit_A: number;
  readonly minimumVoltage_V: number;
  readonly voltageSolverIterations: number;
}

export interface MotorInput {
  readonly model: MotorModel;
  readonly speed_rad_s: number;
  /** Motor command is a signed fraction in [-1, 1]. */
  readonly command: number;
  readonly temperature_K: number;
}

export interface MotorOutput {
  readonly id: string;
  readonly torque_Nm: number;
  readonly current_A: number;
  readonly temperature_K: number;
}

export interface MotorBankOutput {
  readonly terminalVoltage_V: number;
  readonly totalCurrent_A: number;
  readonly motors: readonly MotorOutput[];
}

/**
 * Interpolates between supplied points; outside the measured range it uses the
 * endpoint torque so the output stays bounded by the model data.
 */
export function torqueAtSpeed(
  model: MotorModel,
  speed_rad_s: number,
): number {
  assertMotorModel(model);
  if (!Number.isFinite(speed_rad_s)) {
    throw new RangeError("speed_rad_s must be finite");
  }
  const speed = Math.abs(speed_rad_s);
  const points = model.torqueSpeedCurve;
  if (speed <= points[0]!.speed_rad_s) return points[0]!.torque_Nm;

  // APPROXIMATION: Supplied motor-curve points are connected by straight segments.
  for (let index = 1; index < points.length; index += 1) {
    const right = points[index]!;
    if (speed <= right.speed_rad_s) {
      const left = points[index - 1]!;
      const proportion =
        (speed - left.speed_rad_s) / (right.speed_rad_s - left.speed_rad_s);
      return left.torque_Nm + proportion * (right.torque_Nm - left.torque_Nm);
    }
  }

  return points[points.length - 1]!.torque_Nm;
}

/**
 * Solves a shared battery bus for one fixed tick, applies the pack current
 * limit, then advances each motor's lumped thermal state once.
 */
export function stepMotorBank(
  inputs: readonly MotorInput[],
  battery: BatteryModel,
  timestep_s: number,
  ambientTemperature_K: number,
): MotorBankOutput {
  validateBattery(battery);
  assertPositive(timestep_s, "timestep_s");
  assertPositive(ambientTemperature_K, "ambientTemperature_K");
  for (const input of inputs) validateMotorInput(input);

  let terminalVoltage_V = battery.nominalVoltage_V;
  for (
    let iteration = 0;
    battery.outputMode === "thevenin" &&
    iteration < battery.voltageSolverIterations;
    iteration += 1
  ) {
    const predictedCurrent_A = inputs.reduce(
      (total, input) =>
        total + solveMotorAtVoltage(input, terminalVoltage_V).current_A,
      0,
    );
    const limitedCurrent_A = Math.min(
      predictedCurrent_A,
      battery.currentLimit_A,
    );
    terminalVoltage_V = Math.max(
      battery.minimumVoltage_V,
      battery.nominalVoltage_V -
        battery.internalResistance_ohm * limitedCurrent_A,
    );
  }

  const unscaled = inputs.map((input) =>
    solveMotorAtVoltage(input, terminalVoltage_V),
  );
  const requestedCurrent_A = unscaled.reduce(
    (total, output) => total + output.current_A,
    0,
  );
  const packScale =
    requestedCurrent_A > battery.currentLimit_A
      ? battery.currentLimit_A / requestedCurrent_A
      : 1;
  const motors = inputs.map((input, index) => {
    const output = unscaled[index]!;
    const torque_Nm = output.torque_Nm * packScale;
    const current_A = output.current_A * packScale;
    return {
      id: input.model.id,
      torque_Nm,
      current_A,
      temperature_K: advanceTemperature(
        input.model,
        input.temperature_K,
        ambientTemperature_K,
        current_A,
        timestep_s,
      ),
    };
  });
  const totalCurrent_A = motors.reduce(
    (total, output) => total + output.current_A,
    0,
  );

  return { terminalVoltage_V, totalCurrent_A, motors };
}

function solveMotorAtVoltage(
  input: MotorInput,
  terminalVoltage_V: number,
): Pick<MotorOutput, "torque_Nm" | "current_A"> {
  const model = input.model;
  const voltageFraction = Math.min(
    1,
    Math.max(0, terminalVoltage_V / model.nominalVoltage_V),
  );
  const requestedTorque_Nm =
    input.command * torqueAtSpeed(model, input.speed_rad_s) * voltageFraction;
  // APPROXIMATION: The V5 controller's exact current/speed curve is not
  // published as machine-readable points; current is scaled linearly from the
  // supplied stall-current and torque values.
  const currentPerTorque_A_per_Nm =
    model.stallCurrent_A / model.stallTorque_Nm;
  const requestedCurrent_A =
    Math.abs(requestedTorque_Nm) * currentPerTorque_A_per_Nm;
  const effectiveCurrentLimit_A =
    model.currentLimit_A * currentFractionAtTemperature(model, input.temperature_K);
  const limitedCurrent_A = Math.min(
    requestedCurrent_A,
    effectiveCurrentLimit_A,
  );
  const torqueScale =
    requestedCurrent_A === 0 ? 0 : limitedCurrent_A / requestedCurrent_A;

  return {
    torque_Nm: requestedTorque_Nm * torqueScale,
    current_A: limitedCurrent_A,
  };
}

/**
 * Advances a single-node thermal-capacity/resistance model with explicit Euler
 * integration. Temperatures are kelvin, time is seconds.
 */
function advanceTemperature(
  model: MotorModel,
  temperature_K: number,
  ambientTemperature_K: number,
  current_A: number,
  timestep_s: number,
): number {
  const { capacity_J_per_K, resistance_K_per_W } = model.thermalParameters;
  // APPROXIMATION: A single thermal node stands in for the motor's internal thermal management.
  const heatIn_W = current_A * current_A * model.windingResistance_ohm;
  const heatOut_W = (temperature_K - ambientTemperature_K) / resistance_K_per_W;
  return temperature_K +
    ((heatIn_W - heatOut_W) * timestep_s) / capacity_J_per_K;
}

function currentFractionAtTemperature(model: MotorModel, temperature_K: number): number {
  let fraction = 1;
  for (const level of model.thermalParameters.currentDeratingLevels ?? []) {
    if (temperature_K < level.temperature_K) break;
    fraction = level.currentFraction;
  }
  return fraction;
}

function validateMotorInput(input: MotorInput): void {
  assertMotorModel(input.model);
  if (!Number.isFinite(input.speed_rad_s)) {
    throw new RangeError("speed_rad_s must be finite");
  }
  if (!Number.isFinite(input.command) || Math.abs(input.command) > 1) {
    throw new RangeError("command must be between -1 and 1");
  }
  assertPositive(input.temperature_K, "temperature_K");
}

function assertMotorModel(model: MotorModel): void {
  if (model.id.length === 0) throw new RangeError("motor id must not be empty");
  assertPositive(model.nominalVoltage_V, "nominalVoltage_V");
  assertPositive(model.stallTorque_Nm, "stallTorque_Nm");
  assertPositive(model.stallCurrent_A, "stallCurrent_A");
  assertPositive(model.freeSpeed_rad_s, "freeSpeed_rad_s");
  assertPositive(model.currentLimit_A, "currentLimit_A");
  assertPositive(model.windingResistance_ohm, "windingResistance_ohm");
  assertPositive(model.thermalParameters.capacity_J_per_K, "capacity_J_per_K");
  assertPositive(
    model.thermalParameters.resistance_K_per_W,
    "resistance_K_per_W",
  );
  let previousTemperature = -Infinity;
  let previousCurrentFraction = 1;
  for (const level of model.thermalParameters.currentDeratingLevels ?? []) {
    assertPositive(level.temperature_K, "derating temperature_K");
    if (
      !Number.isFinite(level.currentFraction) ||
      level.currentFraction < 0 ||
      level.currentFraction > 1
    ) {
      throw new RangeError("derating currentFraction must be between zero and one");
    }
    if (
      level.temperature_K <= previousTemperature ||
      level.currentFraction > previousCurrentFraction
    ) {
      throw new RangeError("derating levels must rise in temperature and not increase current");
    }
    previousTemperature = level.temperature_K;
    previousCurrentFraction = level.currentFraction;
  }
  if (model.torqueSpeedCurve.length < 2) {
    throw new RangeError("torqueSpeedCurve must contain at least two points");
  }

  let previousSpeed = -1;
  for (const point of model.torqueSpeedCurve) {
    assertNonNegative(point.speed_rad_s, "curve speed_rad_s");
    assertNonNegative(point.torque_Nm, "curve torque_Nm");
    if (point.speed_rad_s <= previousSpeed) {
      throw new RangeError("torqueSpeedCurve speeds must be strictly increasing");
    }
    previousSpeed = point.speed_rad_s;
  }
}

function validateBattery(battery: BatteryModel): void {
  assertPositive(battery.nominalVoltage_V, "nominalVoltage_V");
  assertNonNegative(battery.internalResistance_ohm, "internalResistance_ohm");
  assertPositive(battery.currentLimit_A, "battery currentLimit_A");
  assertNonNegative(battery.minimumVoltage_V, "minimumVoltage_V");
  assertPositiveInteger(
    battery.voltageSolverIterations,
    "voltageSolverIterations",
  );
  if (battery.minimumVoltage_V > battery.nominalVoltage_V) {
    throw new RangeError("minimumVoltage_V cannot exceed nominalVoltage_V");
  }
  if (battery.outputMode === "regulated" && battery.internalResistance_ohm !== 0) {
    throw new RangeError("regulated batteries require zero modeled internal resistance");
  }
}

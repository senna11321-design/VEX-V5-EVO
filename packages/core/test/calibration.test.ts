import Ajv2020 from "ajv/dist/2020.js";
import { afterEach, describe, expect, it } from "vitest";
import schema from "../../../docs/schemas/calibration.schema.json";
import sim from "../data/games/override-sim.json";
import {
  applySimOverrides,
  CALIBRATION_FIELDS,
  calibrationField,
  checkCalibrationInput,
  emptyCalibration,
  loadCalibration,
  measuredRobotMass,
  measuredSimValues,
  MEASURED_STATUS,
  SIM_PARAM_DEFAULTS,
  SIM_PARAMS,
  setMeasuredSimValues,
  simParamBaseline,
  simParamStatus,
  simParamValue,
  withRobotMass,
  type CalibrationDocument,
  type RobotDriveSpec,
} from "../src/index.js";

const field = (id: string) => calibrationField(id)!;
const param = (path: string) => SIM_PARAMS.find((p) => p.path === path)!;

const sample: CalibrationDocument = {
  schemaVersion: 1,
  documentType: "evo-calibration",
  entries: {
    robotMass: { value: 4.2, measuredOn: "2026-12-01", note: "Kitchen scale, 3 weighings, ±0.01 kg" },
    // 190 rpm measured: 190 × 2π / 60 = 19.896753... rad/s
    motorFreeSpeed: { value: (190 * 2 * Math.PI) / 60 },
    wheelStaticFriction: { value: 0.92 },
    objectSlideFriction: { value: 0.41 },
  },
};

afterEach(() => {
  setMeasuredSimValues({});
  applySimOverrides({});
});

describe("calibration data", () => {
  it("covers robot weight, motor free speed and stall torque, wheel friction and Pin/Cup sliding", () => {
    expect(CALIBRATION_FIELDS.map((f) => f.id)).toEqual(["robotMass", "motorFreeSpeed", "motorStallTorque", "wheelStaticFriction", "wheelKineticFriction", "objectSlideFriction"]);
    expect(CALIBRATION_FIELDS.filter((f) => f.target.kind === "sim").map((f) => (f.target.kind === "sim" ? f.target.path : ""))).toEqual([
      "motor.freeSpeed_rad_s",
      "motor.stallTorque_Nm",
      "friction.wheelOnTile.staticCoefficient",
      "friction.wheelOnTile.kineticCoefficient",
      "friction.objectOnTile",
    ]);
  });

  it("the schema lists exactly the fields in calibration.json", () => {
    expect(schema.properties.entries.propertyNames.enum).toEqual(CALIBRATION_FIELDS.map((f) => f.id));
  });
});

describe("entering values", () => {
  it("converts rpm to rad/s: 200 rpm × 2π / 60 = 20.944 rad/s", () => {
    const result = checkCalibrationInput(field("motorFreeSpeed"), 200);
    expect("value" in result && result.value).toBeCloseTo(20.943951, 5);
  });

  it("keeps SI units as typed", () => {
    expect(checkCalibrationInput(field("robotMass"), 4.2)).toEqual({ value: 4.2 });
    expect(checkCalibrationInput(field("wheelStaticFriction"), 0.9)).toEqual({ value: 0.9 });
  });

  it("explains values out of range or not numbers, and how to fix them", () => {
    expect(checkCalibrationInput(field("robotMass"), 42)).toEqual({ error: "Robot weight must be between 0.5 and 30 kg. Check the unit and the measurement (docs/CALIBRATION.md)." });
    expect(checkCalibrationInput(field("wheelKineticFriction"), Number.NaN)).toEqual({ error: "Wheel on tile, sliding friction: enter a number." });
  });
});

describe("stored document", () => {
  it("validates against the JSON schema (Ajv 2020 strict) and loads unchanged", () => {
    const validate = new Ajv2020({ strict: true, allErrors: true }).compile(schema);
    expect(validate(sample), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(emptyCalibration())).toBe(true);
    expect(loadCalibration(JSON.parse(JSON.stringify(sample)))).toEqual({ document: sample, problems: [] });
  });

  it("keeps the good values and reports unknown or out-of-range ones", () => {
    const { document, problems } = loadCalibration({ ...sample, entries: { ...sample.entries, wheelKineticFriction: { value: 9 }, batteryVoltage: { value: 12 } } });
    expect(document.entries).toEqual(sample.entries);
    expect(problems).toEqual([
      "Wheel on tile, sliding friction must be between 0.05 and 2. Check the unit and the measurement (docs/CALIBRATION.md). The saved value was ignored.",
      '"batteryVoltage" is not a calibration value in this version and was ignored.',
    ]);
  });

  it("accepts values at the limits after the unit round trip (10 rpm)", () => {
    const { problems } = loadCalibration({ ...emptyCalibration(), entries: { motorFreeSpeed: { value: (10 * 2 * Math.PI) / 60 } } });
    expect(problems).toEqual([]);
  });

  it("refuses unusable documents with a fix", () => {
    expect(() => loadCalibration({ ...sample, schemaVersion: 2 })).toThrow(/newer version of EVO Simulator\. Update the app/);
    expect(() => loadCalibration("nonsense")).toThrow(/Clear them and enter them again/);
    expect(() => loadCalibration({ schemaVersion: 1, documentType: "evo-run", entries: {} })).toThrow(/not a calibration file/);
  });
});

describe("measured values replace the data-file defaults", () => {
  it("splits the document into simulation values and robot mass", () => {
    expect(measuredSimValues(sample)).toEqual({
      "motor.freeSpeed_rad_s": (190 * 2 * Math.PI) / 60,
      "friction.wheelOnTile.staticCoefficient": 0.92,
      "friction.objectOnTile": 0.41,
    });
    expect(measuredRobotMass(sample)).toBe(4.2);
    expect(measuredRobotMass(emptyCalibration())).toBeUndefined();
  });

  it("measured values become the defaults with the status 'measured by user'; expert overrides still win", () => {
    const placeholder = sim.friction.objectOnTile;
    expect(simParamStatus(param("friction.objectOnTile"))).toBe("placeholder");
    expect(setMeasuredSimValues(measuredSimValues(sample))).toEqual([]);
    applySimOverrides({});
    expect(simParamValue("friction.objectOnTile")).toBe(0.41);
    expect(simParamBaseline("friction.objectOnTile")).toBe(0.41);
    expect(simParamStatus(param("friction.objectOnTile"))).toBe(MEASURED_STATUS);
    expect(MEASURED_STATUS).toBe("measured by user");
    // A value not measured keeps its data-file default and status.
    expect(simParamValue("motor.stallTorque_Nm")).toBe(SIM_PARAM_DEFAULTS["motor.stallTorque_Nm"]);
    expect(simParamStatus(param("motor.stallTorque_Nm"))).toBe("derived");
    // Expert override on top of a measured value.
    applySimOverrides({ "friction.objectOnTile": 0.3 });
    expect(simParamValue("friction.objectOnTile")).toBe(0.3);
    // Clearing the calibration brings back the data file's value.
    setMeasuredSimValues({});
    applySimOverrides({});
    expect(simParamValue("friction.objectOnTile")).toBe(placeholder);
  });

  it("replaces the robot's summed part mass only when a weight was measured", () => {
    const spec: RobotDriveSpec = { mass_kg: 3, halfExtents_m: { x: 0.2, y: 0.2, z: 0.1 }, wheels: [], assemblyOffset_m: { x: 0, y: 0, z: 0 } };
    expect(withRobotMass(spec, 4.2)).toEqual({ ...spec, mass_kg: 4.2 });
    expect(withRobotMass(spec, undefined)).toBe(spec);
  });
});

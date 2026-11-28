import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import formatsSchema from "../../../docs/schemas/formats.schema.json";

const ajv = new Ajv2020({ strict: true });
ajv.addSchema(formatsSchema);

const examples = {
  part: {
    schemaVersion: 1,
    id: "sample.bracket",
    name: "Sample bracket",
    dimensions_m: { length_m: 0.1, width_m: 0.02, height_m: 0.01 },
    mass_kg: 0.05,
    material: {
      id: "sample.aluminium",
      density_kg_m3: 2700,
      yieldStrength_Pa: 200000000,
      ultimateTensileStrength_Pa: 250000000,
      ultimateShearStrength_Pa: 145000000,
    },
    damageThresholds: {
      yieldStress_Pa: 200000000,
      breakStress_Pa: 250000000,
      bendMoment_Nm: 4,
    },
  },
  fastener: {
    schemaVersion: 1,
    id: "sample.screw",
    kind: "screw",
    dimensions_m: { diameter_m: 0.003, length_m: 0.01 },
    mass_kg: 0.001,
    material: {
      id: "sample.steel",
      density_kg_m3: 7850,
      yieldStrength_Pa: 250000000,
      ultimateTensileStrength_Pa: 400000000,
      ultimateShearStrength_Pa: 230000000,
    },
    strengthThresholds: { tension_N: 1000, shear_N: 600, torque_Nm: 2 },
  },
  robot: {
    schemaVersion: 1,
    id: "sample.robot",
    partInstances: [
      {
        instanceId: "base",
        partDefinitionId: "sample.base",
        transform: {
          position_m: [0, 0, 0],
          rotation_xyz_rad: [0, 0, 0],
        },
      },
    ],
    connections: [],
    motors: [
      {
        id: "drive",
        mountedPartInstanceId: "base",
        model: {
          stallTorque_Nm: 2,
          stallCurrent_A: 2,
          freeSpeed_rad_s: 100,
          nominalVoltage_V: 12,
          currentLimit_A: 2,
          windingResistance_ohm: 0.5,
          torqueSpeedCurve: [
            { speed_rad_s: 0, torque_Nm: 2 },
            { speed_rad_s: 100, torque_Nm: 0 },
          ],
          thermalParameters: {
            capacity_J_per_K: 10,
            resistance_K_per_W: 5,
          },
        },
        gearRatio: { motorToOutput: 5 },
      },
    ],
    battery: {
      outputMode: "regulated",
      nominalVoltage_V: 12,
      internalResistance_ohm: 0,
      currentLimit_A: 20,
      minimumVoltage_V: 12,
      voltageSolverIterations: 2,
    },
  },
  field: {
    schemaVersion: 1,
    id: "sample.field",
    dimensions_m: { length_m: 3, width_m: 3 },
    surfaces: [{ id: "floor", materialId: "floor.material" }],
    fixtures: [],
    frictionPairs: [
      {
        materialIdA: "robot.material",
        materialIdB: "floor.material",
        coefficients: { staticCoefficient: 0.6, kineticCoefficient: 0.4 },
      },
    ],
  },
  game: {
    schemaVersion: 1,
    id: "sample.game",
    fieldDefinitionId: "sample.field",
    objects: [],
    matchPhases: [],
    scoringRules: [],
  },
  replay: {
    schemaVersion: 1,
    simulationVersion: "0.1.0",
    fixedTimestep_s: 1 / 240,
    randomSeed: 1,
    initialStateDocumentId: "sample.robot",
    inputs: [{ tick: 0, controlId: "left-axis", value: 0.5 }],
  },
};

describe("versioned document schemas", () => {
  for (const [format, example] of Object.entries(examples)) {
    it(`accepts a valid ${format} document`, () => {
      const validate = ajv.compile({
        $ref: `${formatsSchema.$id}#/$defs/${format}`,
      });

      expect(validate(example), ajv.errorsText(validate.errors)).toBe(true);
    });
  }

  it("rejects a part missing its physical damage thresholds", () => {
    const validate = ajv.compile({
      $ref: `${formatsSchema.$id}#/$defs/part`,
    });
    const { damageThresholds, ...invalidPart } = examples.part;
    void damageThresholds;

    expect(validate(invalidPart)).toBe(false);
  });
});

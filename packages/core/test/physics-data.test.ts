import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import physicsSchema from "../../../docs/schemas/physics.schema.json";
import damagePresets from "../data/damage-presets.json";
import demo from "../data/physics-demo.json";
import kitProfile from "../data/v5-classroom-super-kit.json";

const ajv = new Ajv2020({ strict: true });
ajv.addSchema(physicsSchema);

describe("physics data documents", () => {
  it("validates the sourced V5 Classroom Super Kit profile", () => {
    const validate = ajv.compile({
      $ref: `${physicsSchema.$id}#/$defs/kitProfile`,
    });
    expect(validate(kitProfile), ajv.errorsText(validate.errors)).toBe(true);
  });

  it("validates the clearly labeled synthetic runnable demo", () => {
    const validate = ajv.compile({
      $ref: `${physicsSchema.$id}#/$defs/physicsDemo`,
    });
    expect(validate(demo), ajv.errorsText(validate.errors)).toBe(true);
  });

  it("validates data-driven arcade and realistic damage presets", () => {
    const validate = ajv.compile({
      $ref: `${physicsSchema.$id}#/$defs/damagePresets`,
    });
    expect(validate(damagePresets), ajv.errorsText(validate.errors)).toBe(true);
  });
});

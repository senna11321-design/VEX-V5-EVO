import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import gameSchema from "../../../docs/schemas/game.schema.json";
import simSchema from "../../../docs/schemas/game-sim.schema.json";
import game from "../data/games/override-v2.1.json";
import sim from "../data/games/override-sim.json";

/** Deep copy of JSON data (core has no DOM or Node globals such as structuredClone). */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const compile = (schema: object) => new Ajv2020({ strict: true, allErrors: true }).compile(schema);

describe("game data files match their schemas", () => {
  it("override-v2.1.json is a valid game definition", () => {
    const validate = compile(gameSchema);
    expect(validate(game), JSON.stringify(validate.errors)).toBe(true);
  });

  it("override-sim.json is valid simulation data", () => {
    const validate = compile(simSchema);
    expect(validate(sim), JSON.stringify(validate.errors)).toBe(true);
  });

  it("rejects broken game data with a useful path", () => {
    const validate = compile(gameSchema);
    const broken = clone(game) as { startingLayout: { objects: Record<string, unknown>[] }; points: Record<string, unknown> };
    broken.startingLayout.objects[3] = { ...broken.startingLayout.objects[3], type: "cone" };
    broken.points.yellowHalf = -10;
    expect(validate(broken)).toBe(false);
    const paths = (validate.errors ?? []).map((e) => e.instancePath);
    expect(paths).toContain("/startingLayout/objects/3/type");
    expect(paths).toContain("/points/yellowHalf");
  });

  it("rejects a Pin without halves and an unknown orientation", () => {
    const validate = compile(gameSchema);
    const broken = clone(game) as { startingLayout: { objects: Record<string, unknown>[] } };
    const pinIndex = broken.startingLayout.objects.findIndex((o) => o.type === "pin");
    const pin: Record<string, unknown> = { ...broken.startingLayout.objects[pinIndex]!, orientation: "sideways" };
    delete pin.halves;
    broken.startingLayout.objects[pinIndex] = pin;
    expect(validate(broken)).toBe(false);
    const messages = (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`).join("\n");
    expect(messages).toMatch(/must have required property 'halves'/);
    expect(messages).toMatch(/orientation must match pattern/);
  });

  it("rejects simulation data with an impossible omni grip or a bad status", () => {
    const validate = compile(simSchema);
    const broken = clone(sim) as { friction: Record<string, unknown>; objects: { pin: Record<string, unknown> } };
    broken.friction.omniLateralScale = 1.5;
    broken.objects.pin.status = "guess";
    expect(validate(broken)).toBe(false);
    const paths = (validate.errors ?? []).map((e) => e.instancePath);
    expect(paths).toEqual(expect.arrayContaining(["/friction/omniLateralScale", "/objects/pin/status"]));
  });
});

describe("Quadrant data", () => {
  it("rejects a Quadrant with an unknown Alliance", () => {
    const validate = compile(gameSchema);
    const broken = clone(game) as { field: { quadrants: Record<string, Record<string, unknown>> } };
    broken.field.quadrants.red1!.alliance = "green";
    expect(validate(broken)).toBe(false);
    expect((validate.errors ?? []).map((e) => e.instancePath)).toContain("/field/quadrants/red1/alliance");
  });
});

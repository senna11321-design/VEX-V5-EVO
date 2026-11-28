import { describe, expect, it } from "vitest";
import {
  createWebPlatform,
  type WebGamepadSource,
  type WebStorage,
} from "../src/index.js";

describe("web platform adapter", () => {
  it("maps browser storage and gamepad values to platform ports", async () => {
    const values = new Map<string, string>();
    const storage: WebStorage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => {
        values.delete(key);
      },
    };
    const gamepadSource: WebGamepadSource = {
      getGamepads: () => [
        {
          id: "test-pad",
          axes: [0.25, -0.5],
          buttons: [{ value: 0 }, { value: 1 }],
        },
        null,
      ],
    };
    const platform = createWebPlatform(storage, gamepadSource);

    await platform.storage.write("robot", "saved");

    await expect(platform.storage.read("robot")).resolves.toBe("saved");
    await expect(platform.input.readGamepads()).resolves.toEqual([
      { id: "test-pad", axes: [0.25, -0.5], buttons: [0, 1] },
    ]);

    await platform.storage.remove("robot");
    await expect(platform.storage.read("robot")).resolves.toBeNull();
  });
});

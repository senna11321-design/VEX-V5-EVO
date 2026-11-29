import { describe, expect, it, vi } from "vitest";
import { createDesktopPlatform, type DesktopBridge } from "../src/desktop.js";

describe("desktop platform bridge", () => {
  it("forwards storage and input operations to the host bridge", async () => {
    const bridge: DesktopBridge = {
      storage: {
        read: vi.fn(async () => "saved"),
        write: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
      },
      input: {
        readGamepads: vi.fn(async () => [
          { id: "test-pad", axes: [0], buttons: [1] },
        ]),
      },
      files: {
        open: vi.fn(async () => null),
        save: vi.fn(async () => undefined),
      },
    };
    const platform = createDesktopPlatform(bridge);

    await expect(platform.storage.read("robot")).resolves.toBe("saved");
    await expect(platform.input.readGamepads()).resolves.toEqual([
      { id: "test-pad", axes: [0], buttons: [1] },
    ]);
    expect(bridge.storage.read).toHaveBeenCalledWith("robot");
    expect(bridge.input.readGamepads).toHaveBeenCalledOnce();
    await expect(platform.files.open({ accept: [".json"] })).resolves.toBeNull();
    expect(bridge.files.open).toHaveBeenCalledWith({ accept: [".json"] });
  });
});

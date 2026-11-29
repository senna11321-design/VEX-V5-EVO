import type { GamepadState, PlatformServices } from "./index.js";

/**
 * Contract exposed by a future desktop preload. The host implementation is
 * intentionally outside this package and must not expose unrestricted IPC.
 */
export interface DesktopBridge {
  readonly storage: PlatformServices["storage"];
  readonly input: {
    readGamepads(): Promise<readonly GamepadState[]>;
  };
  readonly files: PlatformServices["files"];
}

export function createDesktopPlatform(bridge: DesktopBridge): PlatformServices {
  return {
    storage: bridge.storage,
    input: bridge.input,
    files: bridge.files,
  };
}

export interface StoragePort {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface GamepadState {
  readonly id: string;
  readonly axes: readonly number[];
  readonly buttons: readonly number[];
}

export interface InputPort {
  readGamepads(): Promise<readonly GamepadState[]>;
}

export interface PlatformServices {
  readonly storage: StoragePort;
  readonly input: InputPort;
}

export interface WebStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WebGamepadSource {
  getGamepads(): ArrayLike<WebGamepad | null>;
}

export interface WebGamepad {
  readonly id: string;
  readonly axes: ArrayLike<number>;
  readonly buttons: ArrayLike<{ readonly value: number }>;
}

export function createWebPlatform(
  storage: WebStorage = window.localStorage,
  gamepadSource: WebGamepadSource = navigator,
): PlatformServices {
  return {
    storage: {
      async read(key) {
        return storage.getItem(key);
      },
      async write(key, value) {
        storage.setItem(key, value);
      },
      async remove(key) {
        storage.removeItem(key);
      },
    },
    input: {
      async readGamepads() {
        return Array.from(gamepadSource.getGamepads())
          .filter((gamepad): gamepad is WebGamepad => gamepad !== null)
          .map((gamepad) => ({
            id: gamepad.id,
            axes: Array.from(gamepad.axes),
            buttons: Array.from(gamepad.buttons, (button) => button.value),
          }));
      },
    },
  };
}

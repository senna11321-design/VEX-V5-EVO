import { loadRobotAssembly, sampleRobot, type RobotAssembly } from "@evo/core";
import type { StoragePort } from "@evo/platform";

export const BUILDER_AUTOSAVE_KEY = "evo.builder.autosave.v1";
/** Delay (ms) after the last edit before the robot is written to storage. */
const AUTOSAVE_DELAY_MS = 400;

/** The autosaved robot, or the sample robot when there is none or it cannot be read (the bad copy is removed). */
export async function loadAutosave(storage: StoragePort): Promise<RobotAssembly> {
  try {
    const stored = await storage.read(BUILDER_AUTOSAVE_KEY);
    if (stored !== null) return loadRobotAssembly(JSON.parse(stored));
  } catch {
    await storage.remove(BUILDER_AUTOSAVE_KEY);
  }
  return sampleRobot();
}

export interface Autosaver {
  /** Saves `read()` shortly after the last call. */
  queue(): void;
  /** Writes any queued save now and waits for it. */
  flush(): Promise<void>;
}

/** Debounced autosave through the storage port; `status` receives the text for the save indicator. */
export function createAutosaver(storage: StoragePort, read: () => RobotAssembly, status: (text: string) => void): Autosaver {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> = Promise.resolve();
  return {
    queue() {
      clearTimeout(timer);
      status("Saving…");
      timer = setTimeout(() => {
        timer = undefined;
        pending = storage.write(BUILDER_AUTOSAVE_KEY, JSON.stringify(read())).then(
          () => status("Saved locally"),
          () => status("Not saved: browser storage is full or blocked. Use Save to keep a file."),
        );
      }, AUTOSAVE_DELAY_MS);
    },
    async flush() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
        pending = storage.write(BUILDER_AUTOSAVE_KEY, JSON.stringify(read()));
      }
      await pending;
    },
  };
}

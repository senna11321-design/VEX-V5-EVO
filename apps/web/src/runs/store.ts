import { loadRunRecord, type RunRecord } from "@evo/core";
import type { StoragePort } from "@evo/platform";

/**
 * Saved runs live in the StoragePort: one key per run plus an index of ids
 * (the port cannot list keys). Broken or unreadable runs are reported, not
 * silently dropped from the index.
 */
export const RUNS_INDEX_KEY = "evo.runs.v1.index";
export const RUNS_BASELINE_KEY = "evo.runs.v1.baseline";
export const runKey = (id: string) => `evo.runs.v1.run.${id}`;

async function readIndex(storage: StoragePort): Promise<string[]> {
  const raw = await storage.read(RUNS_INDEX_KEY);
  if (raw === null) return [];
  try {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export interface StoredRuns {
  readonly runs: RunRecord[];
  /** Ids whose stored record is missing or could not be loaded, with the reason. */
  readonly broken: { readonly id: string; readonly reason: string }[];
}

/** All saved runs in the order they were saved. */
export async function listRuns(storage: StoragePort): Promise<StoredRuns> {
  const runs: RunRecord[] = [];
  const broken: { id: string; reason: string }[] = [];
  for (const id of await readIndex(storage)) {
    const raw = await storage.read(runKey(id));
    if (raw === null) {
      broken.push({ id, reason: "the saved data is missing" });
      continue;
    }
    try {
      runs.push(loadRunRecord(JSON.parse(raw)));
    } catch (error) {
      broken.push({ id, reason: error instanceof Error ? error.message : "it could not be read" });
    }
  }
  return { runs, broken };
}

/** Saves a new run or replaces a saved one with the same id. */
export async function saveRun(storage: StoragePort, record: RunRecord): Promise<void> {
  await storage.write(runKey(record.id), JSON.stringify(record));
  const ids = await readIndex(storage);
  if (!ids.includes(record.id)) await storage.write(RUNS_INDEX_KEY, JSON.stringify([...ids, record.id]));
}

export async function deleteRun(storage: StoragePort, id: string): Promise<void> {
  await storage.remove(runKey(id));
  await storage.write(RUNS_INDEX_KEY, JSON.stringify((await readIndex(storage)).filter((other) => other !== id)));
  if ((await storage.read(RUNS_BASELINE_KEY)) === id) await storage.remove(RUNS_BASELINE_KEY);
}

export async function readPinnedBaseline(storage: StoragePort): Promise<string | null> {
  return storage.read(RUNS_BASELINE_KEY);
}

export async function writePinnedBaseline(storage: StoragePort, id: string | null): Promise<void> {
  if (id === null) await storage.remove(RUNS_BASELINE_KEY);
  else await storage.write(RUNS_BASELINE_KEY, id);
}

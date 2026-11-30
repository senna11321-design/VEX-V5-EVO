import type { StoragePort } from "@evo/platform";
import { RunRecorder } from "@evo/core";
import { describe, expect, it } from "vitest";
import { deleteRun, listRuns, readPinnedBaseline, runKey, RUNS_INDEX_KEY, saveRun, writePinnedBaseline } from "../src/runs/store.js";

function memoryStorage(): StoragePort & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } };
}

const record = (id: string, label = "Run") =>
  new RunRecorder({ id, label, kind: "free", robot: { assemblyId: "a", assemblyName: "A", hash: "0" }, seed: 0 }).finish({ duration_ms: 1000, completed: false, createdAt: "2026-11-30T12:00:00.000Z" });

describe("run store (StoragePort)", () => {
  it("saves, lists in order, replaces on re-save and deletes (clearing a pinned baseline)", async () => {
    const storage = memoryStorage();
    await saveRun(storage, record("a"));
    await saveRun(storage, record("b"));
    await saveRun(storage, record("a", "Renamed"));
    expect((await listRuns(storage)).runs.map((r) => [r.id, r.label])).toEqual([["a", "Renamed"], ["b", "Run"]]);
    await writePinnedBaseline(storage, "a");
    expect(await readPinnedBaseline(storage)).toBe("a");
    await deleteRun(storage, "a");
    expect((await listRuns(storage)).runs.map((r) => r.id)).toEqual(["b"]);
    expect(await readPinnedBaseline(storage)).toBeNull();
  });

  it("reports missing or broken runs instead of dropping them silently", async () => {
    const storage = memoryStorage();
    await saveRun(storage, record("good"));
    storage.values.set(RUNS_INDEX_KEY, JSON.stringify(["good", "gone", "bad"]));
    storage.values.set(runKey("bad"), JSON.stringify({ schemaVersion: 1, documentType: "evo-run", id: "bad", events: [] }));
    const { runs, broken } = await listRuns(storage);
    expect(runs.map((r) => r.id)).toEqual(["good"]);
    expect(broken.map((b) => b.id)).toEqual(["gone", "bad"]);
    expect(broken[0]!.reason).toMatch(/missing/);
  });
});

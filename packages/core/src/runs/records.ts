import { migrateDocument, type MigrationTable } from "../migrations.js";

/**
 * Run records: one saved attempt (an autonomous routine, a driven match, a
 * skills run...) with its splits and a sorted event log. Times are simulated
 * milliseconds from the start of the run, never wall-clock time; the only
 * wall-clock value is `createdAt`, which the host supplies (core never reads
 * clocks). See docs/RUNS.md.
 */

export const currentRunSchemaVersion = 1;
export const runDocumentType = "evo-run";

/** Reserved split id for the virtual split at the end of a completed run. */
export const finishSplitId = "evo.finish";

export const runKinds = ["autonomous", "program", "replay", "head-to-head", "driving-skills", "coding-skills", "free"] as const;
export type RunKind = (typeof runKinds)[number];

export const runActions = ["grab", "release", "stack", "toggle", "intake", "flipper", "drive-start", "drive-stop", "turn"] as const;
export type RunAction = (typeof runActions)[number];

export interface RunSplit {
  /** Stable id used to align runs (for example "first-stack"). */
  readonly id: string;
  /** Editable display name. */
  readonly label: string;
  /** Simulated time of the split, ms from run start. */
  readonly t_ms: number;
}

export type RunEvent =
  | { readonly t_ms: number; readonly kind: "phase"; readonly phase: string }
  /** Input events are thinned: one event per change of a control's value. */
  | { readonly t_ms: number; readonly kind: "input"; readonly control: string; readonly value: number }
  | { readonly t_ms: number; readonly kind: "action"; readonly action: RunAction; readonly target?: string }
  | { readonly t_ms: number; readonly kind: "score"; readonly red: number; readonly blue: number }
  | { readonly t_ms: number; readonly kind: "fault"; readonly ruleId: string; readonly severity: string };

export interface RunRecord {
  readonly schemaVersion: 1;
  readonly documentType: typeof runDocumentType;
  /** Immutable id (host-generated). Never shown as a name. */
  readonly id: string;
  /** Editable label. */
  readonly label: string;
  /** Editable team snapshot; separate from the immutable ids. */
  readonly team?: { readonly number?: string; readonly name?: string };
  readonly robot: { readonly assemblyId: string; readonly assemblyName: string; readonly hash: string };
  readonly kind: RunKind;
  /** ISO 8601 time supplied by the host when the run was saved. */
  readonly createdAt: string;
  /** Seed of the simulation that produced the run. */
  readonly seed: number;
  /** Simulated length of the run, ms. */
  readonly duration_ms: number;
  /** True when the run reached its end condition (match end, program end, finish split). */
  readonly completed: boolean;
  readonly score?: { readonly red: number; readonly blue: number };
  /** Named splits, in time order. */
  readonly splits: readonly RunSplit[];
  /** Event log, sorted by t_ms (ties keep recording order). */
  readonly events: readonly RunEvent[];
}

const runMigrations: MigrationTable = {};

/** Migrates (none yet) and validates a stored run record. */
export function loadRunRecord(input: unknown): RunRecord {
  const record = migrateDocument(input, currentRunSchemaVersion, runMigrations) as unknown as RunRecord;
  validateRunRecord(record);
  return record;
}

function checkTime(t: number, where: string, duration: number): void {
  if (!Number.isFinite(t) || t < 0) throw new RangeError(`${where} needs a time of 0 ms or more`);
  if (t > duration) throw new RangeError(`${where} at ${t} ms is after the end of the run (${duration} ms); shorten it or fix duration_ms`);
}

/** Structural and ordering checks that JSON Schema cannot express. */
export function validateRunRecord(record: RunRecord): void {
  if (record.schemaVersion !== currentRunSchemaVersion || record.documentType !== runDocumentType) {
    throw new RangeError("unsupported run document; open it with loadRunRecord to upgrade older files");
  }
  if (!record.id.trim()) throw new RangeError("a run needs a non-empty id");
  if (!(runKinds as readonly string[]).includes(record.kind)) throw new RangeError(`unknown run kind ${record.kind}; use one of ${runKinds.join(", ")}`);
  if (!Number.isFinite(record.duration_ms) || record.duration_ms < 0) throw new RangeError("duration_ms must be 0 or more");
  const splitIds = new Set<string>();
  let previousSplit = 0;
  for (const split of record.splits) {
    if (!split.id.trim()) throw new RangeError("every split needs an id");
    if (split.id === finishSplitId) throw new RangeError(`split id ${finishSplitId} is reserved for the finish; pick another id`);
    if (splitIds.has(split.id)) throw new RangeError(`split id ${split.id} is used twice; give each split its own id`);
    splitIds.add(split.id);
    checkTime(split.t_ms, `split ${split.id}`, record.duration_ms);
    if (split.t_ms < previousSplit) throw new RangeError(`split ${split.id} is earlier than the split before it; splits must be in time order`);
    previousSplit = split.t_ms;
  }
  let previousEvent = 0;
  record.events.forEach((event, index) => {
    checkTime(event.t_ms, `event ${index}`, record.duration_ms);
    if (event.t_ms < previousEvent) throw new RangeError(`event ${index} (${event.t_ms} ms) is earlier than the event before it; events must be sorted by t_ms`);
    previousEvent = event.t_ms;
    if (event.kind === "action" && !(runActions as readonly string[]).includes(event.action)) {
      throw new RangeError(`event ${index} has unknown action ${event.action}`);
    }
  });
}

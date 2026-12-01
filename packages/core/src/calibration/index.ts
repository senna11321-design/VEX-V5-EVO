import data from "../../data/calibration.json";
import type { RobotDriveSpec } from "../game/field-sim.js";
import { migrateDocument } from "../migrations.js";
import { SIM_PARAMS } from "../code/sim-params.js";

/**
 * Calibration mode (Step 6): values a user measured on their own robot and
 * field. They replace the data-file values (placeholders, derived values) as
 * the defaults, with the status "measured by user". The list of fields, their
 * entry units and sanity limits are data/calibration.json; the measurement
 * procedure is docs/CALIBRATION.md.
 *
 * Stored document (StoragePort, JSON): `{ schemaVersion, documentType:
 * "evo-calibration", entries: { [fieldId]: { value, measuredOn?, note? } } }`
 * with `value` in SI units (kg, rad/s, N·m, or a plain coefficient).
 * Schema: docs/schemas/calibration.schema.json.
 */

export const CALIBRATION_SCHEMA_VERSION = 1;
export const CALIBRATION_DOCUMENT_TYPE = "evo-calibration";
/** Provenance shown for a measured value. */
export const MEASURED_STATUS: string = data.measuredStatus;

export type CalibrationTarget =
  | { readonly kind: "sim"; readonly path: string }
  | { readonly kind: "robot"; readonly property: "mass_kg" };

export interface CalibrationField {
  readonly id: string;
  readonly label: string;
  /** Unit the user types in. */
  readonly unit: string;
  readonly target: CalibrationTarget;
  /** Sanity limits in the entry unit. */
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Section id in docs/CALIBRATION.md. */
  readonly procedure: string;
  readonly help: string;
}

export interface CalibrationEntry {
  /** SI value: kg, rad/s, N·m, or a dimensionless coefficient. */
  readonly value: number;
  /** Date of the measurement, as the user typed it (e.g. 2026-12-01). */
  readonly measuredOn?: string;
  readonly note?: string;
}

export interface CalibrationDocument {
  readonly schemaVersion: 1;
  readonly documentType: typeof CALIBRATION_DOCUMENT_TYPE;
  readonly entries: Readonly<Record<string, CalibrationEntry>>;
}

export const CALIBRATION_FIELDS: readonly CalibrationField[] = data.fields as readonly CalibrationField[];

/**
 * Entry-unit → SI conversions. Pure unit arithmetic (1 rev = 2π rad,
 * 1 min = 60 s), not physical values.
 */
const TO_SI: Readonly<Record<string, number>> = { rpm: (2 * Math.PI) / 60 };
const factor = (field: CalibrationField) => TO_SI[field.unit] ?? 1;
export const toSI = (field: CalibrationField, entered: number) => entered * factor(field);
export const fromSI = (field: CalibrationField, si: number) => si / factor(field);

export function calibrationField(id: string): CalibrationField | undefined {
  return CALIBRATION_FIELDS.find((field) => field.id === id);
}

export function emptyCalibration(): CalibrationDocument {
  return { schemaVersion: 1, documentType: CALIBRATION_DOCUMENT_TYPE, entries: {} };
}

const unitText = (field: CalibrationField) => (field.unit === "" ? "" : ` ${field.unit}`);

/**
 * Checks a value as typed in the entry unit. Returns the SI value or a
 * message that says what is wrong and how to fix it.
 */
export function checkCalibrationInput(field: CalibrationField, entered: number): { readonly value: number } | { readonly error: string } {
  if (!Number.isFinite(entered)) return { error: `${field.label}: enter a number${unitText(field)}.` };
  if (entered < field.min || entered > field.max) {
    return { error: `${field.label} must be between ${field.min} and ${field.max}${unitText(field)}. Check the unit and the measurement (docs/CALIBRATION.md).` };
  }
  return { value: toSI(field, entered) };
}

/**
 * Reads a stored calibration document. Unknown fields and out-of-range values
 * are dropped and reported, so one bad value never blocks the others.
 * Throws (with a fix) only when the whole document cannot be used.
 */
export function loadCalibration(input: unknown): { readonly document: CalibrationDocument; readonly problems: readonly string[] } {
  let migrated: Readonly<Record<string, unknown>>;
  try {
    migrated = migrateDocument(input, CALIBRATION_SCHEMA_VERSION);
  } catch (error) {
    if (error instanceof RangeError) throw new Error("These calibration values were saved by a newer version of EVO Simulator. Update the app, or clear the values and enter them again.", { cause: error });
    throw new Error("The saved calibration values are not readable. Clear them and enter them again.", { cause: error });
  }
  if (migrated.documentType !== CALIBRATION_DOCUMENT_TYPE || typeof migrated.entries !== "object" || migrated.entries === null || Array.isArray(migrated.entries)) {
    throw new Error("The saved calibration values are not a calibration file. Clear them and enter them again.");
  }
  const entries: Record<string, CalibrationEntry> = {};
  const problems: string[] = [];
  for (const [id, raw] of Object.entries(migrated.entries as Record<string, unknown>)) {
    const field = calibrationField(id);
    if (field === undefined) { problems.push(`"${id}" is not a calibration value in this version and was ignored.`); continue; }
    const entry = raw as Partial<CalibrationEntry> | null;
    const value = typeof entry?.value === "number" ? entry.value : Number.NaN;
    // Round away floating-point noise from the unit conversion before checking the limits.
    const check = checkCalibrationInput(field, Math.round(fromSI(field, value) * 1e9) / 1e9);
    if ("error" in check) { problems.push(`${check.error} The saved value was ignored.`); continue; }
    entries[id] = {
      value,
      ...(typeof entry?.measuredOn === "string" && entry.measuredOn !== "" ? { measuredOn: entry.measuredOn } : {}),
      ...(typeof entry?.note === "string" && entry.note !== "" ? { note: entry.note } : {}),
    };
  }
  return { document: { schemaVersion: 1, documentType: CALIBRATION_DOCUMENT_TYPE, entries }, problems };
}

/** Measured simulation values, by path into data/games/override-sim.json (SI). */
export function measuredSimValues(document: CalibrationDocument): Record<string, number> {
  const values: Record<string, number> = {};
  for (const field of CALIBRATION_FIELDS) {
    const entry = document.entries[field.id];
    if (entry !== undefined && field.target.kind === "sim") values[field.target.path] = entry.value;
  }
  return values;
}

/** The measured weight of the user's robot, kg, if entered. */
export function measuredRobotMass(document: CalibrationDocument): number | undefined {
  const field = CALIBRATION_FIELDS.find((f) => f.target.kind === "robot");
  return field === undefined ? undefined : document.entries[field.id]?.value;
}

/** A drive spec with the robot's mass replaced by a measured one (no change when undefined). */
export function withRobotMass(spec: RobotDriveSpec, mass_kg: number | undefined): RobotDriveSpec {
  return mass_kg === undefined ? spec : { ...spec, mass_kg };
}

/** Every sim target must be an editable expert parameter, so calibration and expert mode stay one system. */
for (const field of CALIBRATION_FIELDS) {
  if (field.target.kind !== "sim") continue;
  const path = field.target.path;
  const param = SIM_PARAMS.find((p) => p.path === path);
  if (param === undefined) throw new Error(`calibration.json: ${field.id} targets ${path}, which is not in expert-params.json`);
  if (toSI(field, field.min) < param.min || toSI(field, field.max) > param.max) throw new Error(`calibration.json: ${field.id} limits fall outside the expert limits for ${path}`);
}

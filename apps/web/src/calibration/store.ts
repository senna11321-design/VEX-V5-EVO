import {
  applySimOverrides,
  emptyCalibration,
  loadCalibration,
  measuredRobotMass,
  measuredSimValues,
  setMeasuredSimValues,
  type CalibrationDocument,
} from "@evo/core";
import type { StoragePort } from "@evo/platform";

/** StoragePort key of the user's measured values (docs/CALIBRATION.md). */
export const CALIBRATION_KEY = "evo.calibration.v1";

export interface StoredCalibration {
  readonly document: CalibrationDocument;
  /** Messages about saved values that could not be used, each saying how to fix it. */
  readonly problems: readonly string[];
}

/** Reads the saved calibration; anything unreadable becomes a problem message, never an exception. */
export async function readCalibration(storage: StoragePort): Promise<StoredCalibration> {
  let text: string | null;
  try {
    text = await storage.read(CALIBRATION_KEY);
  } catch {
    return { document: emptyCalibration(), problems: ["Your measured values could not be read from browser storage. Check that site data is allowed for this page, then reload."] };
  }
  if (text === null) return { document: emptyCalibration(), problems: [] };
  try {
    return loadCalibration(JSON.parse(text));
  } catch (error) {
    const message = error instanceof SyntaxError ? "The saved calibration values are damaged. Clear them on the Calibrate page and enter them again." : error instanceof Error ? error.message : String(error);
    return { document: emptyCalibration(), problems: [message] };
  }
}

export async function writeCalibration(storage: StoragePort, document: CalibrationDocument): Promise<void> {
  if (Object.keys(document.entries).length === 0) await storage.remove(CALIBRATION_KEY);
  else await storage.write(CALIBRATION_KEY, JSON.stringify(document));
}

export interface AppliedCalibration extends StoredCalibration {
  /** Measured robot weight (kg) for the user's builder robot, if entered. */
  readonly robotMass_kg: number | undefined;
  /** Measured simulation values by override-sim.json path (SI), for a program worker. */
  readonly simValues: Readonly<Record<string, number>>;
}

/**
 * Makes the measured values the simulation defaults in this context (the play
 * page's field, or the code page's panel). Expert overrides, if any, are
 * applied on top by the caller.
 */
export async function applyCalibration(storage: StoragePort): Promise<AppliedCalibration> {
  const stored = await readCalibration(storage);
  const simValues = measuredSimValues(stored.document);
  const problems = [...stored.problems, ...setMeasuredSimValues(simValues)];
  applySimOverrides({});
  return { ...stored, problems, simValues, robotMass_kg: measuredRobotMass(stored.document) };
}

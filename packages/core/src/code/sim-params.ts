import calibration from "../../data/calibration.json";
import expert from "../../data/expert-params.json";
import sim from "../../data/games/override-sim.json";

/**
 * Expert mode (Step 5): change the field simulation's physics parameters.
 * The list (paths, units, limits) is data/expert-params.json; values live in
 * data/games/override-sim.json. applySimOverrides() writes into that data
 * object, which the simulation reads at use time, so call it in the context
 * that runs the simulation (the program worker) before creating a field.
 *
 * Layers, lowest first: the data file's value; a value the user measured
 * (calibration mode, setMeasuredSimValues); an expert override.
 */
export interface SimParam {
  readonly path: string;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly statusPath?: string;
}

export const SIM_PARAM_GROUPS: readonly { readonly title: string; readonly params: readonly SimParam[] }[] = expert.groups;
export const SIM_PARAMS: readonly SimParam[] = SIM_PARAM_GROUPS.flatMap((g) => g.params);

type Tree = Record<string, unknown>;
const get = (path: string): unknown => path.split(".").reduce<unknown>((node, key) => (node as Tree | undefined)?.[key], sim);
function set(path: string, value: number): void {
  const keys = path.split(".");
  const parent = keys.slice(0, -1).reduce<Tree>((node, key) => node[key] as Tree, sim as unknown as Tree);
  parent[keys[keys.length - 1]!] = value;
}

/** The data file's values, captured before any override. */
export const SIM_PARAM_DEFAULTS: Readonly<Record<string, number>> = Object.fromEntries(SIM_PARAMS.map((p) => {
  const v = get(p.path);
  if (typeof v !== "number") throw new Error(`expert parameter ${p.path} is not a number in override-sim.json`);
  return [p.path, v];
}));

/** Status shown for a value the user measured (calibration mode, data/calibration.json). */
const MEASURED = calibration.measuredStatus;
let measured: Record<string, number> = {};

/**
 * Sets the values the user measured (calibration mode), which replace the
 * data file's values as the defaults until changed again. Invalid ones are
 * skipped and reported. Call applySimOverrides afterwards to use them.
 */
export function setMeasuredSimValues(values: Readonly<Record<string, unknown>>): readonly string[] {
  const { valid, errors } = validateSimOverrides(values);
  measured = valid;
  return errors;
}

/** The default for a parameter: the measured value if there is one, else the data file's. */
export function simParamBaseline(path: string): number | undefined {
  return measured[path] ?? SIM_PARAM_DEFAULTS[path];
}

/** Provenance: "measured by user", or from the data ("placeholder", "derived", "published", …), if recorded. */
export function simParamStatus(param: SimParam): string | undefined {
  if (measured[param.path] !== undefined) return MEASURED;
  const s = param.statusPath === undefined ? undefined : get(param.statusPath);
  return typeof s === "string" ? s : undefined;
}

/** Keeps known paths with finite values inside their limits; reports the rest. */
export function validateSimOverrides(overrides: Readonly<Record<string, unknown>>): { readonly valid: Record<string, number>; readonly errors: readonly string[] } {
  const valid: Record<string, number> = {};
  const errors: string[] = [];
  for (const [path, value] of Object.entries(overrides)) {
    const param = SIM_PARAMS.find((p) => p.path === path);
    if (param === undefined) { errors.push(`${path} is not an editable parameter.`); continue; }
    if (typeof value !== "number" || !Number.isFinite(value)) { errors.push(`${param.label} must be a number.`); continue; }
    if (value < param.min || value > param.max) { errors.push(`${param.label} must be between ${param.min} and ${param.max}${param.unit === "" ? "" : ` ${param.unit}`}.`); continue; }
    valid[path] = value;
  }
  return { valid, errors };
}

/**
 * Sets every editable parameter to its default (measured value, else data
 * file), then applies the valid overrides. Returns the problems with any it skipped.
 */
export function applySimOverrides(overrides: Readonly<Record<string, unknown>>): readonly string[] {
  const { valid, errors } = validateSimOverrides(overrides);
  for (const p of SIM_PARAMS) set(p.path, valid[p.path] ?? simParamBaseline(p.path)!);
  return errors;
}

/** The value the simulation currently uses. */
export function simParamValue(path: string): number | undefined {
  const v = get(path);
  return typeof v === "number" ? v : undefined;
}

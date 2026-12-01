import presetData from "../../data/arm-presets.json";
import type { RobotAssembly } from "./assembly.js";
import type { MechanismRequest, ParamValue } from "./mechanisms.js";
import { autoPlaceMechanism } from "./quickbuild.js";

export interface ArmPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly mechanisms: readonly {
    readonly kind: MechanismRequest["kind"];
    readonly label: string;
    readonly direction: "+x" | "-x";
    readonly params: Readonly<Record<string, ParamValue>>;
  }[];
}

/** One-click arms (data/arm-presets.json). */
export const armPresets = presetData.presets as readonly ArmPreset[];

export interface ArmPresetResult {
  readonly assembly: RobotAssembly;
  /** Labels of the mechanisms that were added. */
  readonly added: readonly string[];
  /** Mechanisms that fit nowhere, with the reason. */
  readonly skipped: readonly { readonly label: string; readonly why: string }[];
}

/**
 * Adds a preset's mechanisms to the current robot, each at the first mount spot that fits
 * (see autoPlaceMechanism). Pure: the same robot and preset always give the same result.
 */
export function addArmPreset(robot: RobotAssembly, presetId: string): ArmPresetResult {
  const preset = armPresets.find((entry) => entry.id === presetId);
  if (preset === undefined) throw new RangeError(`unknown arm preset ${presetId}`);
  let assembly = robot;
  const added: string[] = [];
  const skipped: { label: string; why: string }[] = [];
  for (const mechanism of preset.mechanisms) {
    const next = autoPlaceMechanism(assembly, mechanism, mechanism.direction);
    if (next === null) {
      skipped.push({ label: mechanism.label, why: "No plate hole on the robot gives it room without overlapping other parts, breaking the 18 in starting size (R3), or using more parts than the kit has." });
      continue;
    }
    assembly = next;
    added.push(mechanism.label);
  }
  return { assembly, added, skipped };
}

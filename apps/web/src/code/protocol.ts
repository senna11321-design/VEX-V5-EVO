import type { ControllerScreen, FieldSnapshot, PortMap, Recording, RobotAssembly, RunRecord, ScreenOp, ThreeWireMap, TrialResult } from "@evo/core";
import type { ProgramResult } from "./runtime.js";

/**
 * Messages between the code page and the program worker, and the layout of
 * the shared control memory (Int32 slots) the page writes and the worker
 * reads synchronously while Python runs.
 */
export const CONTROL = {
  /** Why Python was interrupted: 0 none, 1 Stop, 2 end of a match period. */
  reason: 0,
  /** Controller axes 1–4, percent. */
  axis1: 1,
  /** Pressed-button bit mask in CONTROLLER_BUTTONS order. */
  buttons: 5,
  /** Spare slot used only as an Atomics.wait target for real-time pacing. */
  pace: 6,
  /** Brain screen touch: 1 while pressed, and the x (0–479) and y (0–239) pixel. */
  touchPressing: 7,
  touchX: 8,
  touchY: 9,
  /** 1 while the Record button is on (the worker samples the program's motor commands). */
  record: 10,
  length: 12,
} as const;

export const REASON = { none: 0, stop: 1, periodEnd: 2 } as const;

export type ToWorker =
  | { readonly type: "init"; readonly assembly: RobotAssembly; readonly ports: PortMap; readonly threeWire: ThreeWireMap; readonly indexURL: string; readonly control: SharedArrayBuffer; readonly interrupt: SharedArrayBuffer; readonly simOverrides: Readonly<Record<string, number>>; readonly measured?: { readonly sim: Readonly<Record<string, number>>; readonly robotMass_kg?: number } }
  /** While a lesson is loaded: `layout` "empty" (clear floor, Goals kept) and the lesson `start` pose in open floor. */
  | { readonly type: "run"; readonly code: string; readonly mode: "free" | "match"; readonly layout?: "headToHead" | "empty"; readonly start?: { readonly x_m: number; readonly y_m: number; readonly heading_rad: number } }
  /** Expert mode: physics overrides (path → value) for the next runs. */
  | { readonly type: "physics"; readonly overrides: Readonly<Record<string, number>> }
  /** Monte Carlo test: `runs` autonomous trials with seeded variations. */
  | { readonly type: "montecarlo"; readonly code: string; readonly runs: number; readonly seed: number };

export interface Frame {
  readonly type: "frame";
  readonly snapshot: FieldSnapshot;
  readonly time_s: number;
  readonly screen: readonly ScreenOp[];
  readonly controllerScreen: ControllerScreen;
  readonly phase: string;
  readonly timeLeft_s: number;
  readonly score: { readonly red: number; readonly blue: number };
}

export type FromWorker =
  | { readonly type: "ready" }
  /** The field before any program runs, so the robot is drawn at its start pose. */
  | { readonly type: "pose"; readonly snapshot: FieldSnapshot }
  | Frame
  /** `run`: the recorded run (Delta System), saved only when the user presses Save run. */
  | { readonly type: "done"; readonly result: ProgramResult; readonly run?: RunRecord; readonly final?: { readonly red: number; readonly blue: number; readonly summary: string } }
  | { readonly type: "failed"; readonly message: string }
  /** A finished recording (Record turned off, or the program ended while recording). */
  | { readonly type: "recording"; readonly recording: Recording }
  /** One Monte Carlo trial finished. */
  | { readonly type: "trial"; readonly result: TrialResult; readonly done: number; readonly runs: number }
  | { readonly type: "montecarloDone"; readonly results: readonly TrialResult[]; readonly cancelled: boolean };

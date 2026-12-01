import data from "../../data/tutorials.json";
import type { Pose2 } from "./monte-carlo.js";
import { datan2, dcos, dsin } from "../physics/det-math.js";

/** Beginner tutorials (Step 5): short lessons, each with a goal the page checks after a run. */
export type TutorialCheck =
  | { readonly kind: "forward"; readonly min_mm: number; readonly max_mm: number }
  | { readonly kind: "turn"; readonly right_deg: number; readonly tolerance_deg: number }
  | { readonly kind: "loop"; readonly sourceIncludes: string; readonly minTravel_mm: number; readonly returnWithin_mm: number; readonly headingWithin_deg: number }
  | { readonly kind: "travel"; readonly minTravel_mm: number }
  | { readonly kind: "print"; readonly sourceIncludes: string };

export interface Tutorial {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly steps: readonly string[];
  readonly program: string;
  readonly check: TutorialCheck;
}

export const TUTORIALS: readonly Tutorial[] = data.tutorials as Tutorial[];

/** What happened in a run, as the page saw it. */
export interface RunOutcome {
  readonly status: "finished" | "stopped" | "error";
  readonly start: Pose2;
  readonly end: Pose2;
  /** Furthest the robot got from its start during the run. */
  readonly maxTravel_mm: number;
  readonly source: string;
  readonly screenText: readonly string[];
}

const wrapDeg = (rad: number) => (datan2(dsin(rad), dcos(rad)) * 180) / Math.PI;

/** Whether the run reached the tutorial's goal, with a plain-words reason. */
export function checkTutorial(tutorial: Tutorial, run: RunOutcome): { readonly passed: boolean; readonly message: string } {
  if (run.status === "error") return { passed: false, message: "The program stopped with an error. Fix the line shown in the Console, then try again." };
  const c = tutorial.check;
  const dx = run.end.x_m - run.start.x_m;
  const dy = run.end.y_m - run.start.y_m;
  const forward_mm = (dx * dcos(run.start.heading_rad) + dy * dsin(run.start.heading_rad)) * 1000;
  // Heading is counter-clockwise positive, so a right turn is negative.
  const right_deg = -wrapDeg(run.end.heading_rad - run.start.heading_rad);
  const needs = (text: string) => run.source.includes(text);
  switch (c.kind) {
    case "forward":
      if (forward_mm < c.min_mm) return { passed: false, message: `The robot went ${Math.round(forward_mm)} mm forward; the goal is at least ${c.min_mm} mm.` };
      if (forward_mm > c.max_mm) return { passed: false, message: `The robot went ${Math.round(forward_mm)} mm forward; the goal is at most ${c.max_mm} mm.` };
      return { passed: true, message: `The robot drove ${Math.round(forward_mm)} mm forward.` };
    case "turn":
      if (Math.abs(right_deg - c.right_deg) > c.tolerance_deg) return { passed: false, message: `The robot turned ${Math.round(Math.abs(right_deg))}° ${right_deg >= 0 ? "right" : "left"}; the goal is ${c.right_deg}° right.` };
      return { passed: true, message: `The robot turned ${Math.round(right_deg)}° right.` };
    case "loop": {
      if (!needs(c.sourceIncludes)) return { passed: false, message: `Use a for loop (the program has no "${c.sourceIncludes.trim()}").` };
      if (run.maxTravel_mm < c.minTravel_mm) return { passed: false, message: `The robot only got ${Math.round(run.maxTravel_mm)} mm from its start; drive the sides of the square.` };
      const back_mm = Math.hypot(dx, dy) * 1000;
      if (back_mm > c.returnWithin_mm) return { passed: false, message: `The robot ended ${Math.round(back_mm)} mm from where it started; a square ends where it began (within ${c.returnWithin_mm} mm).` };
      if (Math.abs(right_deg) > c.headingWithin_deg) return { passed: false, message: `The robot ended facing ${Math.round(Math.abs(right_deg))}° away from its start direction; four right turns of 90° face the start again.` };
      return { passed: true, message: `Square done: the robot ended ${Math.round(back_mm)} mm from its start.` };
    }
    case "travel":
      if (run.maxTravel_mm < c.minTravel_mm) return { passed: false, message: `The robot got ${Math.round(run.maxTravel_mm)} mm from its start; drive at least ${c.minTravel_mm} mm.` };
      return { passed: true, message: `You drove ${Math.round(run.maxTravel_mm)} mm from the start.` };
    case "print":
      if (!needs(c.sourceIncludes)) return { passed: false, message: `Use ${c.sourceIncludes}(...) to show text.` };
      if (run.screenText.every((t) => t.trim() === "")) return { passed: false, message: "Nothing was printed on the Brain screen." };
      return { passed: true, message: `The Brain shows "${run.screenText.filter((t) => t.trim() !== "").join(" ")}".` };
  }
}

/** The robot setup lines of a starter program (everything before its first def), then the tutorial's code. */
export function tutorialProgram(starter: string, tutorial: Tutorial): string {
  const lines = starter.split("\n");
  const firstDef = lines.findIndex((l) => /^def /.test(l));
  const setup = (firstDef < 0 ? lines : lines.slice(0, firstDef)).join("\n").trimEnd();
  return `${setup}\n\n# Tutorial: ${tutorial.title}\n${tutorial.program}`;
}

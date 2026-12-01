// @vitest-environment node
import { checkTutorial, driveSpecFromAssembly, LESSON_START, OverrideFieldSim, sampleRobot, TUTORIALS, tutorialProgram, V5Bridge, type ControllerState, type PortMap, type RunOutcome } from "@evo/core";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { defaultPorts, starterProgram } from "../src/code/app.js";
import { PythonRuntime, type InterruptReason } from "../src/code/runtime.js";

/** Step 5 beginner mode: every tutorial's own program reaches its goal on real Python. */
const spec = driveSpecFromAssembly(sampleRobot());
const assignment = defaultPorts(spec);
const ports: PortMap = Object.fromEntries(Object.entries(assignment).map(([instance, port]) => [port, { kind: "motor" as const, instance }]));
const starter = starterProgram(spec, assignment);

let runtime: PythonRuntime;
beforeAll(async () => {
  runtime = await PythonRuntime.create(() => loadPyodide());
}, 60_000);

async function run(source: string, stopAt_s: number, controller: (t: number) => ControllerState = () => ({ axes: [0, 0, 0, 0], buttons: new Set() })): Promise<RunOutcome> {
  // Lessons run on clear floor from the lesson start (the page sends both while a lesson is loaded).
  const field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec, start: LESSON_START }], { layout: "empty" });
  let pending: InterruptReason | null = null;
  let now = 0;
  let maxTravel_mm = 0;
  const pose = () => { const r = field.snapshot().robots[0]!; return { x_m: r.position_m.x, y_m: r.position_m.y, heading_rad: r.heading_rad }; };
  const bridge = new V5Bridge(field, "red1", ports, {
    controller: () => controller(now),
    afterStep: (t) => {
      now = t;
      const p = pose();
      maxTravel_mm = Math.max(maxTravel_mm, Math.hypot(p.x_m - LESSON_START.x_m, p.y_m - LESSON_START.y_m) * 1000);
      if (pending === null && t >= stopAt_s) { pending = "stop"; runtime.interrupt(); }
    },
    checkInterrupt: () => runtime.checkInterrupt(),
  });
  const result = await runtime.run(source, bridge, { mode: "free", takeInterrupt: () => { const r = pending; pending = null; return r; } });
  const outcome: RunOutcome = { status: result.status, start: LESSON_START, end: pose(), maxTravel_mm, source, screenText: bridge.screenOps().filter((o) => o.op === "text").map((o) => (o as { text: string }).text) };
  field.dispose();
  return outcome;
}

describe("Beginner tutorials", () => {
  for (const tutorial of TUTORIALS) {
    it(`${tutorial.title}: the tutorial's own program reaches its goal`, async () => {
      const source = tutorialProgram(starter, tutorial);
      expect(source).toContain("drivetrain = ");
      expect(source).not.toContain("def autonomous");
      // Tutorial 4 is driven: left stick forward for 1.5 s, then the page's Stop.
      const outcome = tutorial.check.kind === "travel"
        ? await run(source, 2, (t) => ({ axes: [0, 0, t < 1.5 ? 100 : 0, 0], buttons: new Set() }))
        : await run(source, 30);
      const verdict = checkTutorial(tutorial, outcome);
      expect(verdict, verdict.message).toMatchObject({ passed: true });
    }, 120_000);
  }

  it("explains a miss in plain words (square without a loop, and a program error)", async () => {
    const square = TUTORIALS.find((t) => t.id === "square")!;
    const noLoop = await run(tutorialProgram(starter, { ...square, program: "drivetrain.drive_for(FORWARD, 300, MM)\n" }), 30);
    expect(checkTutorial(square, noLoop).message).toBe('Use a for loop (the program has no "for").');
    const first = TUTORIALS[0]!;
    const broken = await run(tutorialProgram(starter, { ...first, program: "drivetrain.drive_for(FORWARD, 100, MM)\nundefined_thing()\n" }), 30);
    expect(checkTutorial(first, broken)).toEqual({ passed: false, message: "The program stopped with an error. Fix the line shown in the Console, then try again." });
    const short = await run(tutorialProgram(starter, { ...first, program: "drivetrain.drive_for(FORWARD, 200, MM)\n" }), 30);
    expect(checkTutorial(first, short).message).toMatch(/^The robot went 19\d|20\d mm forward; the goal is at least 400 mm\.$/);
  }, 120_000);
});

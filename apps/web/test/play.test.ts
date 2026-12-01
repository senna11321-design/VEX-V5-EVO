// @vitest-environment jsdom
import axe from "axe-core";
import type { PlatformServices } from "@evo/platform";
import { describe, expect, it } from "vitest";
import { addArmPreset, autoPlaceMechanism, quickBuild } from "@evo/core";
import { BUILDER_AUTOSAVE_KEY } from "../src/builder/app.js";
import { mountPlay } from "../src/play/app.js";
import { listRuns } from "../src/runs/store.js";

function platform(): PlatformServices {
  const values = new Map<string, string>();
  return {
    storage: { read: async (key) => values.get(key) ?? null, write: async (key, value) => { values.set(key, value); }, remove: async (key) => { values.delete(key); } },
    input: { readGamepads: async () => [] },
    files: { open: async () => null, save: async () => undefined },
  };
}

/** Mounts the field with a manual frame clock (no WebGL view in jsdom). */
async function mount(createView?: Parameters<typeof mountPlay>[0]["createView"]) {
  document.body.innerHTML = `<main id="app"></main>`;
  const root = document.querySelector<HTMLElement>("#app")!;
  const frames: ((t: number) => void)[] = [];
  const services = platform();
  let runCount = 0;
  const handle = await mountPlay({ root, platform: services, schedule: (cb) => frames.push(cb), createView, newRunId: () => `run-${++runCount}`, now: () => "2026-11-30T12:00:00.000Z" });
  let now = 0;
  /** Advances simulated wall time in 1/60 s frames. */
  const run = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 60); i += 1) {
      now += 1000 / 60;
      frames.shift()?.(now);
    }
  };
  return { root, handle, run, services, frames };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Override field page", () => {
  it("2 v 2: you drive red1 beside a scripted red partner against two scripted blue robots", async () => {
    const { root, handle, run } = await mount();
    const choice = root.querySelector<HTMLSelectElement>("#p-opponent")!;
    choice.value = "alliances";
    choice.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 10; i += 1) await flush();
    expect(handle.field!.snapshot().robots.map((r) => `${r.id}:${r.alliance}`)).toEqual(["red1:red", "red2:red", "blue1:blue", "blue2:blue"]);
    const at = () => Object.fromEntries(handle.field!.snapshot().robots.map((r) => [r.id, r.position_m]));
    const before = at();
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    run(3);
    const after = at();
    for (const id of ["red2", "blue1", "blue2"]) expect(Math.hypot(after[id]!.x - before[id]!.x, after[id]!.y - before[id]!.y), id).toBeGreaterThan(0.1);
    // red1 is yours: no keys pressed, and Autonomous ignores the keyboard, so it stays put.
    expect(Math.hypot(after.red1!.x - before.red1!.x, after.red1!.y - before.red1!.y)).toBeLessThan(0.01);
    handle.dispose();
  }, 120_000);

  it("the scripted blue opponent waits before the Match and plays once it starts", async () => {
    const { root, handle, run } = await mount();
    const choice = root.querySelector<HTMLSelectElement>("#p-opponent")!;
    choice.value = "scripted";
    choice.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 10; i += 1) await flush();
    const blue = () => handle.field!.snapshot().robots.find((robot) => robot.id === "blue1")!;
    const start = blue().position_m;
    run(1);
    expect(Math.hypot(blue().position_m.x - start.x, blue().position_m.y - start.y)).toBeLessThan(0.01);
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    run(3);
    expect(Math.hypot(blue().position_m.x - start.x, blue().position_m.y - start.y)).toBeGreaterThan(0.2);
    handle.dispose();
  }, 120_000);

  it("replay: after a Match the panel plays it back at a chosen speed, scrubs, and returns to the live field", async () => {
    const renders: { x: number; t: number }[] = [];
    const createView = async () => ({ render: (snapshot: { robots: readonly { position_m: { x: number } }[] }) => renders.push({ x: snapshot.robots[0]!.position_m.x, t: renders.length }), dispose: () => undefined });
    const { root, handle, run } = await mount(createView as never);
    const type = root.querySelector<HTMLSelectElement>("#p-type")!;
    type.value = "drivingSkills";
    type.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 10; i += 1) await flush();
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    // Drive forward for the first 3 s, so the robot's x changes over the recording.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(3);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    run(58.5);
    expect(handle.match.phase).toBe("ended");
    const panel = root.querySelector<HTMLElement>("#p-replay")!;
    expect(panel.hidden).toBe(false);
    const recording = handle.replay.recording!;
    expect(recording.duration_s).toBeGreaterThan(59);
    const liveX = handle.field!.snapshot().robots[0]!.position_m.x;
    // Play at 2×: 1 s of wall time shows 2 s of the Match.
    const speed = root.querySelector<HTMLSelectElement>("#p-replay-speed")!;
    speed.value = "2";
    root.querySelector<HTMLButtonElement>("#p-replay-play")!.click();
    expect(root.querySelector("#p-replay-play")!.textContent).toBe("Pause replay");
    run(1);
    expect(handle.replay.time_s!).toBeGreaterThan(1.8);
    expect(handle.replay.time_s!).toBeLessThan(2.2);
    // The view shows the recorded robot, not the live one.
    expect(renders.at(-1)!.x).toBeCloseTo(recording.at(handle.replay.time_s!).robots[0]!.position_m.x, 3);
    expect(renders.at(-1)!.x).toBeLessThan(liveX);
    // Scrub to 10 s: pauses there.
    const slider = root.querySelector<HTMLInputElement>("#p-replay-time")!;
    slider.value = "10";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    expect(handle.replay).toMatchObject({ time_s: 10, playing: false });
    expect(slider.getAttribute("aria-valuetext")).toMatch(/^10\.0 s of 6\d\.\d s$/);
    run(0.1);
    expect(renders.at(-1)!.x).toBeCloseTo(recording.at(10).robots[0]!.position_m.x, 3);
    root.querySelector<HTMLButtonElement>("#p-replay-live")!.click();
    run(0.1);
    expect(handle.replay.time_s).toBeNull();
    expect(renders.at(-1)!.x).toBeCloseTo(handle.field!.snapshot().robots[0]!.position_m.x, 3);
    expect((await axe.run(panel, { resultTypes: ["violations"] })).violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  }, 180_000);

  it("a Driving Skills Match uses the Skills field (Goals empty) and ends with an RSC3 score", async () => {
    const { root, handle, run } = await mount();
    const type = root.querySelector<HTMLSelectElement>("#p-type")!;
    type.value = "drivingSkills";
    type.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 10; i += 1) await flush();
    expect(handle.field!.snapshot().objects.some((o) => o.goal !== null)).toBe(false);
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    run(61);
    expect(handle.match.phase).toBe("ended");
    expect(root.querySelector("#p-status")!.textContent).toMatch(/^Skills Match over\. Score 0 \(RSC3\)/);
    expect(handle.run?.record?.score).toEqual({ red: 0, blue: 0 });
    // Match statistics: shown at the end, with a labelled chart and the per-robot table.
    const panel = root.querySelector<HTMLElement>("#p-stats")!;
    expect(panel.hidden).toBe(false);
    expect(root.querySelector("#p-stats-summary")!.textContent).toMatch(/^Final field score red 0, blue 0\./);
    expect(root.querySelector(".stats-chart")!.getAttribute("aria-labelledby")).toBe("p-stats-summary");
    expect([...root.querySelectorAll(".stats-table tbody th")].map((th) => th.textContent)).toEqual(["red1"]);
    expect((await axe.run(panel, { resultTypes: ["violations"] })).violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  }, 120_000);

  it("referee: lowering a long lift in Driver Control flags SG2; Confirm counts it, and the panel stays accessible", async () => {
    const built = quickBuild({ schemaVersion: 1, kit: "276-7120", base: "rectangular", arm: "none", flipper: "none", drive: { wheels: 4, wheel: "4in-omni", cartridge_rpm: 200 } });
    if (built.status !== "built") throw new Error("chassis");
    const robot = autoPlaceMechanism(built.assembly, { kind: "lift", label: "Lift", params: { start: "vertical", upper_rad: 1.9, lengthHoles: 25, tower: "kit.2in-standoffs" } }, "+x")!;
    const { root, handle, run, services } = await mount();
    await services.storage.write(BUILDER_AUTOSAVE_KEY, JSON.stringify(robot));
    const select = root.querySelector<HTMLSelectElement>("#p-robot")!;
    select.value = "builder";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 10; i += 1) await flush();
    expect(root.querySelector("#p-faults")!.textContent).toBe("No faults.");
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    run(15.5); // Autonomous ends; Driver Control begins
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "f" }));
    run(1);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "f" }));
    const flagged = handle.referee!.faults.filter((f) => f.ruleId === "SG2");
    expect(flagged).toHaveLength(1);
    expect(root.querySelector("#p-faults")!.textContent).toMatch(/SG2 · red1 \(red\) · minor · flagged/);
    root.querySelector<HTMLButtonElement>(`[data-fault="${flagged[0]!.id}"][data-verdict="confirm"]`)!.click();
    expect(handle.referee!.violations()).toEqual([expect.objectContaining({ ruleId: "SG2", alliance: "red" })]);
    expect(root.querySelector("#p-faults")!.textContent).toMatch(/minor · confirmed/);
    expect((await axe.run(root.querySelector<HTMLElement>("#p-referee")!, { resultTypes: ["violations"] })).violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  }, 120_000);

  it("R/F move the builder robot's lift and Q fires its pneumatic arm, and the view gets the joint positions", async () => {
    const built = quickBuild({ schemaVersion: 1, kit: "276-7120", base: "rectangular", arm: "none", flipper: "none", drive: { wheels: 4, wheel: "4in-omni", cartridge_rpm: 200 } });
    if (built.status !== "built") throw new Error("chassis");
    const robot = addArmPreset(addArmPreset(built.assembly, "pneumatic-arm").assembly, "height-arm").assembly;
    const views: Record<string, number>[] = [];
    const createView = async () => ({ render: (snapshot: { robots: readonly { joints: Record<string, number> }[] }) => views.push(snapshot.robots[0]!.joints), dispose: () => undefined });
    const { root, handle, run, services } = await mount(createView as never);
    await services.storage.write(BUILDER_AUTOSAVE_KEY, JSON.stringify(robot));
    const select = root.querySelector<HTMLSelectElement>("#p-robot")!;
    select.value = "builder";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 10; i += 1) await flush();
    run(0.1);
    const joints = () => handle.field!.snapshot().robots[0]!.joints;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "f" }));
    run(0.2);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "f" }));
    expect(joints()["lift.pivot"]).toBeLessThan(-0.5);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "q" }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "q" }));
    run(0.5);
    expect(joints()["pneumatic-arm.rod"]).toBeCloseTo(0.05, 6);
    expect(root.querySelector("#p-status")!.textContent).toBe("Pneumatics fired.");
    expect(views.at(-1)!["pneumatic-arm.rod"]).toBeCloseTo(0.05, 6);
    handle.dispose();
  }, 120_000);

  it("Reset field keeps the loop running and draws the full starting layout with the robot at its start pose", async () => {
    const renders: { objects: number; robot: { x: number; y: number } }[] = [];
    // The 3D view loads slowly (as WebGL setup does), so frames arrive while a reset is half done.
    let views = 0;
    const createView = async () => {
      if (views++ > 0) for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      return view();
    };
    const view = () => ({
      render: (snapshot: { objects: readonly unknown[]; robots: readonly { position_m: { x: number; y: number } }[] }) => renders.push({ objects: snapshot.objects.length, robot: snapshot.robots[0]!.position_m }),
      dispose: () => undefined,
    });
    const { root, handle, run, frames } = await mount(createView as never);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(1);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    // Frames keep arriving while the new field loads (this used to throw in the run recorder and stop the loop).
    root.querySelector<HTMLButtonElement>("#p-reset")!.click();
    for (let i = 0; i < 40; i += 1) {
      run(0.02);
      await flush();
    }
    console.error = original;
    expect(errors).toEqual([]);
    expect(frames.length).toBeGreaterThan(0);
    const last = renders.at(-1)!;
    expect(last.objects).toBe(73);
    // Red start pose (override-sim.json startPoses.red), not the field corner.
    expect(last.robot.x).toBeCloseTo(0.35, 2);
    expect(last.robot.y).toBeCloseTo(0.9, 2);
    expect(root.querySelector("#p-status, [role=status]")?.textContent ?? "").not.toMatch(/Simulation error/);
    handle.dispose();
  });

  it("drives the robot forward while W is held", async () => {
    const { handle, run } = await mount();
    run(0.1);
    const start = handle.field!.snapshot().robots[0]!.position_m.x;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(1);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    expect(handle.field!.snapshot().robots[0]!.position_m.x - start).toBeGreaterThan(0.3);
    handle.dispose();
  });

  it("runs the match phases and announces them, ignoring the keyboard in Autonomous", async () => {
    const { root, handle, run } = await mount();
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    expect(handle.match.phase).toBe("autonomous");
    expect(root.querySelector("#p-time")!.textContent).toBe("0:15");
    const start = handle.field!.snapshot().robots[0]!.position_m.x;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(1);
    expect(Math.abs(handle.field!.snapshot().robots[0]!.position_m.x - start)).toBeLessThan(0.01);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    run(14.5);
    expect(handle.match.phase).toBe("driver");
    expect(root.querySelector("#p-status")!.textContent).toBe("Driver Control.");
    handle.dispose();
  });

  it("the debug overlay toggle shows robot speed, wheel forces and wheel-mount loads", async () => {
    const { root, handle, run } = await mount();
    const toggle = root.querySelector<HTMLInputElement>("#p-debug-toggle")!;
    const panel = root.querySelector<HTMLElement>("#p-debug")!;
    expect(panel.hidden).toBe(true);
    toggle.click();
    expect(toggle.checked).toBe(true);
    expect(panel.hidden).toBe(false);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(1);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    const info = handle.field!.debugInfo("red1");
    expect(info.speed_m_s).toBeGreaterThan(0.3);
    expect(panel.textContent).toMatch(/Robot speed \d+\.\d\d m\/s/);
    // One table row per wheel, with drive and sideways forces.
    expect(panel.querySelectorAll(".debug-table tbody tr")).toHaveLength(info.wheels.length);
    expect(info.wheels.length).toBeGreaterThan(0);
    // Every wheel mount is listed with its share of the limit; cruising is far from failure.
    expect(panel.querySelectorAll(".debug-mounts li")).toHaveLength(info.mounts.length);
    expect(panel.textContent).toContain("Fasteners near failure: none");
    expect((await axe.run(root, { resultTypes: ["violations"] })).violations.map((v) => v.id)).toEqual([]);
    toggle.click();
    expect(panel.hidden).toBe(true);
    handle.dispose();
  }, 60000);

  it("shows scores as text with labels and has no axe violations", async () => {
    const { root, handle, run } = await mount();
    run(0.1);
    expect(root.querySelector(".red-score")!.textContent).toMatch(/Red\s*0/);
    expect(root.querySelector("#p-toggles")!.textContent).toContain("red1 neutral");
    const result = await axe.run(root, { resultTypes: ["violations"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    handle.dispose();
  });

  it("records the run: T marks a split and announces it in the live region", async () => {
    const { root, handle, run } = await mount();
    run(0.5);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "t" }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "t" }));
    expect(handle.run!.splits).toHaveLength(1);
    expect(handle.run!.splits[0]!.id).toBe("split-1");
    expect(root.querySelector("#p-status")!.textContent).toMatch(/^Split 1 at \d+\.\d\d s\.$/);
    handle.dispose();
  });

  it("saves a run stopped mid-match as incomplete through the StoragePort", async () => {
    const { root, handle, run, services } = await mount();
    root.querySelector<HTMLSelectElement>("#p-type")!.value = "drivingSkills";
    root.querySelector<HTMLSelectElement>("#p-type")!.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(1);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "t" }));
    run(0.5);
    root.querySelector<HTMLButtonElement>("#p-save")!.click();
    await flush();
    const { runs, broken } = await listRuns(services.storage);
    expect(broken).toEqual([]);
    expect(runs).toHaveLength(1);
    const saved = runs[0]!;
    // run-1: field loaded, run-2: match type changed (field reset), run-3: match started.
    expect(saved).toMatchObject({ id: "run-3", kind: "driving-skills", completed: false, createdAt: "2026-11-30T12:00:00.000Z", label: "Driving Skills 12:00:00" });
    expect(saved.duration_ms).toBeGreaterThan(1400);
    expect(saved.splits.map((s) => s.id)).toEqual(["split-1"]);
    expect(saved.events.some((e) => e.kind === "input" && e.control === "left" && e.value === 1)).toBe(true);
    expect(root.querySelector("#p-status")!.textContent).toMatch(/Run saved: Driving Skills 12:00:00, incomplete/);
    root.querySelector<HTMLButtonElement>("#p-save")!.click();
    await flush();
    expect(root.querySelector("#p-status")!.textContent).toMatch(/already saved/);
    handle.dispose();
  });

  it("finishes a Driving Skills run as complete when the clock runs out (60 s, excluding the settling delay)", async () => {
    const { root, handle, run, services } = await mount();
    root.querySelector<HTMLSelectElement>("#p-type")!.value = "drivingSkills";
    root.querySelector<HTMLSelectElement>("#p-type")!.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    run(66);
    expect(handle.match.phase).toBe("ended");
    root.querySelector<HTMLButtonElement>("#p-save")!.click();
    await flush();
    const saved = (await listRuns(services.storage)).runs[0]!;
    expect(saved.completed).toBe(true);
    // 60 s × 240 steps/s = 14400 steps of 1/240 s.
    expect(saved.duration_ms).toBeCloseTo(60000, 6);
    expect(saved.events.filter((e) => e.kind === "phase").map((e) => e.kind === "phase" && e.phase)).toEqual(["driver", "scoring"]);
    // The saved score is the official final score the page shows.
    expect(saved.score).toEqual({ red: Number(root.querySelector("#p-red")!.textContent), blue: Number(root.querySelector("#p-blue")!.textContent) });
    handle.dispose();
  }, 60000);

  it("adds an automatic split when Driver Control starts (15 s into Head-to-Head) and logs drive actions", async () => {
    const { root, handle, run, services } = await mount();
    root.querySelector<HTMLButtonElement>("#p-start")!.click();
    run(15.5);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "w" }));
    run(0.5);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    run(0.2);
    root.querySelector<HTMLButtonElement>("#p-save")!.click();
    await flush();
    const saved = (await listRuns(services.storage)).runs[0]!;
    expect(saved.kind).toBe("head-to-head");
    // Autonomous lasts 15 s = 3600 steps of 1/240 s.
    expect(saved.splits).toEqual([{ id: "phase-driver", label: "Driver Control starts", t_ms: expect.closeTo(15000, 6) }]);
    expect(saved.events.filter((e) => e.kind === "action").map((e) => e.kind === "action" && e.action)).toEqual(["drive-start", "drive-stop"]);
    handle.dispose();
  }, 60000);
});

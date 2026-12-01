import {
  createMatch,
  driveSpecFromAssembly,
  evaluateField,
  scoreSkills,
  hashText,
  loadRobotAssembly,
  OverrideFieldSim,
  ScriptedOpponent,
  MatchStatsRecorder,
  FaultDetector,
  MatchReplay,
  SIM_START_POSES,
  RunRecorder,
  runTime_ms,
  sampleRobot,
  scoreMatch,
  startMatch,
  stepMatch,
  timeRemaining_s,
  withRobotMass,
  type FieldState,
  type MatchScore,
  type MatchState,
  type MatchType,
  type RobotDriveSpec,
  type RobotAssembly,
  type RobotInput,
  type RunKind,
  type RunRecord,
} from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { BUILDER_AUTOSAVE_KEY } from "../builder/autosave.js";
import { applyCalibration } from "../calibration/store.js";
import { saveRun } from "../runs/store.js";
import { statsHtml } from "./stats-view.js";
import type { FieldView, ViewRobot } from "./field-view.js";
import { installTour, tourSteps } from "../help/tour.js";

export interface PlayOptions {
  readonly root: HTMLElement;
  readonly platform: PlatformServices;
  readonly createView?: (container: HTMLElement, robots: readonly ViewRobot[]) => Promise<FieldView | null>;
  /** Override for tests: called instead of requestAnimationFrame. */
  readonly schedule?: (callback: (time_ms: number) => void) => void;
  /** Immutable id for a new run (default: a random UUID from the browser). */
  readonly newRunId?: () => string;
  /** ISO time stamped on saved runs (default: the browser clock). */
  readonly now?: () => string;
}

const STEP_S = 1 / 240;
const MAX_STEPS_PER_FRAME = 24;
const PHASE_NAMES: Record<MatchState["phase"], string> = { "pre-match": "Practice (match not started)", autonomous: "Autonomous", driver: "Driver Control", scoring: "Scoring (objects settling)", ended: "Match over" };

/** The playable field has no random elements; runs record this seed for replay. */
const FIELD_SEED = 0;
const MS_PER_S = 1000;
/** HH:MM:SS inside an ISO 8601 time stamp. */
const ISO_TIME_START = 11;
const ISO_TIME_END = 19;
const SECONDS_DECIMALS = 2;
const RUN_KIND: Record<MatchType, RunKind> = { headToHead: "head-to-head", drivingSkills: "driving-skills", autonomousCodingSkills: "coding-skills" };
const KIND_LABEL: Record<RunKind, string> = { autonomous: "Autonomous", program: "Program", replay: "Replay", "head-to-head": "Head-to-Head", "driving-skills": "Driving Skills", "coding-skills": "Coding Skills", free: "Practice" };
const seconds = (ms: number) => `${(ms / MS_PER_S).toFixed(SECONDS_DECIMALS)} s`;

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.ceil(s % 60) === 60 ? 0 : Math.ceil(s % 60)).padStart(2, "0")}`;

/**
 * Playable V5RC Override field (Step 4b): one red robot driven from the
 * keyboard or a gamepad, the match timer and phases, and live scoring with
 * a reason for every point.
 */
export async function mountPlay(options: PlayOptions) {
  const { root, platform } = options;
  // Calibration mode (Step 6): measured values replace the data-file defaults for this page's field.
  const calibration = await applyCalibration(platform.storage);
  root.innerHTML = `
  <header class="app-header builder-header">
    <a class="brand" href="#/">EVO SIMULATOR</a>
    <h1 class="builder-title">Override field</h1>
    <div class="builder-actions" role="group" aria-label="Match">
      <label class="mode-label">Match <select id="p-type">
        <option value="headToHead">Head-to-Head (0:15 + 1:45)</option>
        <option value="drivingSkills">Driving Skills (1:00)</option>
      </select></label>
      <label class="mode-label">Robot <select id="p-robot">
        <option value="sample">Sample drive base</option>
        <option value="builder">My robot from the builder</option>
      </select></label>
      <label class="mode-label">Opponents <select id="p-opponent">
        <option value="none">None</option>
        <option value="scripted">1 v 1: scripted blue robot</option>
        <option value="alliances">2 v 2: scripted red partner and two blue robots</option>
      </select></label>
      <button type="button" id="p-start" class="button primary">Start match</button>
      <button type="button" id="p-reset">Reset field</button>
      <button type="button" id="p-save">Save run</button>
      <a href="#/runs" class="button secondary">Compare runs</a>
    </div>
  </header>
  <div class="play-layout">
    <div id="p-view" class="builder-viewport play-viewport" role="img" aria-label="3D view of the Override field. The score panel and lists describe everything shown."><p class="viewport-fallback">3D field loading…</p></div>
    <aside class="play-panel" aria-label="Match status">
      <p class="play-clock"><span id="p-phase">Practice</span> <strong id="p-time">–</strong> <span id="p-endgame" class="endgame-badge" hidden>ENDGAME</span></p>
      <p class="play-score"><span class="score red-score">Red <strong id="p-red">0</strong></span> <span class="score blue-score">Blue <strong id="p-blue">0</strong></span></p>
      <p id="p-toggles" class="play-note"></p>
      <p id="p-holding" class="play-note"></p>
      <label class="debug-toggle"><input type="checkbox" id="p-debug-toggle" aria-controls="p-debug"> Debug overlay</label>
      <section id="p-debug" class="debug-overlay" aria-label="Debug overlay" hidden></section>
      <div id="p-status" class="visually-hidden" role="status" aria-live="polite"></div>
      <details class="play-help" open><summary>Controls</summary>
        <ul>
          <li><kbd>W</kbd>/<kbd>S</kbd> or <kbd>↑</kbd>/<kbd>↓</kbd>: drive forward / back</li>
          <li><kbd>A</kbd>/<kbd>D</kbd> or <kbd>←</kbd>/<kbd>→</kbd>: turn</li>
          <li><kbd>Space</kbd>: grab the Pin or Cup in front, or set a Toggle you're next to</li>
          <li><kbd>E</kbd>: release (over a Goal it stacks there)</li>
          <li><kbd>R</kbd>/<kbd>F</kbd>: raise / lower the robot's arms, lifts and flippers (Driver Control)</li>
          <li><kbd>Q</kbd>: fire / retract the pneumatics</li>
          <li><kbd>T</kbd>: mark a split (a numbered checkpoint for comparing runs)</li>
          <li>Every run is recorded. <strong>Save run</strong> keeps it for comparison; a run saved before the match ends is marked incomplete.</li>
          <li>Gamepad: left stick drive, right stick turn, A grab, B release</li>
          <li>Driving works in practice and in Driver Control; Autonomous needs code (coming next).</li>
        </ul>
      </details>
      <details class="play-help"><summary>Why each point scored</summary><ol id="p-explain" class="explain-list"></ol></details>
      <section id="p-referee" class="play-referee" aria-labelledby="p-referee-title"><h2 id="p-referee-title">Referee</h2><p class="muted-note">Faults the simulator sees. Applied faults count at once; flagged ones are a referee's call: confirm or dismiss them. Counted faults feed the Autonomous Bonus (SC7) and Win Point (SC8).</p><ol id="p-faults" class="fault-list"><li>No faults.</li></ol></section>
      <section id="p-replay" class="play-replay" hidden aria-labelledby="p-replay-title"><h2 id="p-replay-title">Replay</h2>
        <p class="muted-note">Watch the Match again. Drag or scroll the 3D view to move the camera while it plays.</p>
        <div class="replay-controls" role="group" aria-label="Replay controls">
          <button type="button" id="p-replay-play">Play replay</button>
          <label class="mode-label">Speed <select id="p-replay-speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></label>
          <label class="replay-time">Time <input id="p-replay-time" type="range" min="0" max="0" step="0.1" value="0" aria-valuetext="0.0 s" /></label>
          <output id="p-replay-clock" aria-hidden="true">0.0 s</output>
          <button type="button" id="p-replay-live">Back to live</button>
        </div>
      </section>
      <section id="p-stats" class="play-stats" hidden aria-labelledby="p-stats-title"><h2 id="p-stats-title">Match statistics</h2><div id="p-stats-body"></div></section>
    </aside>
  </div>`;
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const status = (text: string) => { $("#p-status").textContent = text; };

  const pressed = new Set<string>();
  const onKey = (event: KeyboardEvent, down: boolean) => {
    const target = event.target as HTMLElement | null;
    if (target !== null && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === "t") {
      event.preventDefault();
      if (down && !event.repeat) markSplit();
      return;
    }
    if (key === "q") {
      event.preventDefault();
      if (down && !event.repeat) firePneumatics();
      return;
    }
    if (["w", "a", "s", "d", "e", "r", "f", " ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) {
      event.preventDefault();
      if (down) pressed.add(key);
      else pressed.delete(key);
    }
  };
  const keydown = (e: KeyboardEvent) => onKey(e, true);
  const keyup = (e: KeyboardEvent) => onKey(e, false);
  window.addEventListener("keydown", keydown);
  window.addEventListener("keyup", keyup);

  let gamepad: { forward: number; turn: number; grab: boolean; release: boolean } | null = null;
  const pollGamepad = () => {
    void platform.input.readGamepads().then((pads) => {
      const pad = pads[0];
      const dz = (v: number | undefined) => (v === undefined || Math.abs(v) < 0.08 ? 0 : v);
      gamepad = pad === undefined ? null : { forward: -dz(pad.axes[1]), turn: dz(pad.axes[2]), grab: (pad.buttons[0] ?? 0) > 0.5, release: (pad.buttons[1] ?? 0) > 0.5 };
    }).catch(() => { gamepad = null; });
  };

  // ---------- Mechanisms ----------
  let mechanismMotors: readonly string[] = [];
  let cylinders: readonly string[] = [];
  let pneumaticsExtended = false;
  /** Sent on the next step only (cylinders keep their state). */
  let pneumaticCommand: Record<string, boolean> | null = null;
  const firePneumatics = () => {
    if (cylinders.length === 0) {
      status("This robot has no pneumatic cylinder. Add a pneumatic arm in the Robot builder.");
      return;
    }
    pneumaticsExtended = !pneumaticsExtended;
    pneumaticCommand = Object.fromEntries(cylinders.map((id) => [id, pneumaticsExtended]));
    status(pneumaticsExtended ? "Pneumatics fired." : "Pneumatics retracted.");
  };

  /** Arcade to tank: left = forward + turn, right = forward − turn. */
  const driverInput = (): RobotInput => {
    const key = (k: string) => (pressed.has(k) ? 1 : 0);
    let forward = key("w") + key("ArrowUp") - key("s") - key("ArrowDown");
    let turn = key("d") + key("ArrowRight") - key("a") - key("ArrowLeft");
    if (gamepad !== null && (gamepad.forward !== 0 || gamepad.turn !== 0)) {
      forward = gamepad.forward;
      turn = gamepad.turn;
    }
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    // R / F: every mechanism motor that drives a joint, up / down (positive joint angle raises a tip).
    const arm = key("r") - key("f");
    const motors = Object.fromEntries(mechanismMotors.map((id) => [id, arm]));
    return { left: clamp(forward + turn), right: clamp(forward - turn), grab: pressed.has(" ") || (gamepad?.grab ?? false), release: pressed.has("e") || (gamepad?.release ?? false), ...(mechanismMotors.length > 0 ? { motors } : {}), ...(pneumaticCommand === null ? {} : { pneumatics: pneumaticCommand }) };
  };

  let assembly: RobotAssembly = sampleRobot();
  /** True when `assembly` is the user's builder robot, which a measured weight applies to. */
  let builderRobot = false;
  let field: OverrideFieldSim | null = null;
  let view: FieldView | null = null;
  let match: MatchState = createMatch("headToHead");
  let autoState: FieldState | null = null;
  let final: MatchScore | null = null;
  let opponents: { readonly id: string; readonly alliance: "red" | "blue"; readonly spec: RobotDriveSpec; readonly driver: ScriptedOpponent }[] = [];
  let stats: MatchStatsRecorder | null = null;
  let referee: FaultDetector | null = null;
  // ---------- Replay ----------
  let matchReplay: MatchReplay | null = null;
  let matchStartTick = 0;
  /** Replay time being shown (null: showing the live field). */
  let replayTime: number | null = null;
  let replayPlaying = false;
  let replayLast_ms: number | null = null;
  const syncReplaySlider = () => {
    const slider = $<HTMLInputElement>("#p-replay-time");
    const t = replayTime ?? 0;
    slider.value = t.toFixed(1);
    slider.setAttribute("aria-valuetext", `${t.toFixed(1)} s of ${(matchReplay?.duration_s ?? 0).toFixed(1)} s`);
    $("#p-replay-clock").textContent = `${t.toFixed(1)} s`;
  };
  const setReplayPlaying = (on: boolean) => {
    replayPlaying = on;
    replayLast_ms = null;
    $("#p-replay-play").textContent = on ? "Pause replay" : "Play replay";
  };
  const showReplay = () => {
    if (matchReplay === null || matchReplay.frameCount === 0) return;
    $<HTMLInputElement>("#p-replay-time").max = matchReplay.duration_s.toFixed(1);
    $("#p-replay").hidden = false;
  };
  let currentSpec: RobotDriveSpec | null = null;
  const renderFaults = () => {
    const faults = referee?.faults ?? [];
    $("#p-faults").innerHTML = faults.length === 0 ? "<li>No faults.</li>" : faults.map((f) => `<li class="fault-${f.status}"><span class="fault-head">${f.t_s.toFixed(1)} s · <a href="${esc(f.url)}" target="_blank" rel="noreferrer">${esc(f.ruleId)}</a> · ${esc(f.robotId)} (${f.alliance}) · ${f.severity} · ${f.status}</span> ${esc(f.note)}${f.status === "flagged" ? ` <button type="button" data-fault="${esc(f.id)}" data-verdict="confirm">Confirm ${esc(f.ruleId)} for ${esc(f.robotId)}</button> <button type="button" data-fault="${esc(f.id)}" data-verdict="dismiss">Dismiss</button>` : ""}</li>`).join("");
  };
  const showStats = () => {
    if (stats === null || field === null) return;
    $("#p-stats-body").innerHTML = statsHtml(stats.statistics(field));
    $("#p-stats").hidden = false;
  };
  /** Robot Skills Matches score by RSC3 (one Team, colour limits by Quadrant); Head-to-Head by SC2–SC6. */
  const rules = (): "headToHead" | "skills" => (match.type === "headToHead" ? "headToHead" : "skills");
  let last_ms: number | null = null;
  let accumulator = 0;
  let disposed = false;

  // ---------- Run capture (Delta System) ----------
  let recorder: RunRecorder | null = null;
  let runStartTick = 0;
  /** Run time at which the match clock ran out; nothing is recorded after it. */
  let runEnd_ms: number | null = null;
  let saved = false;
  const runNow = () => (field === null ? 0 : runTime_ms(field.ticks - runStartTick, field.step_s));
  const recording = () => recorder !== null && !recorder.isFinished && runEnd_ms === null;

  const startRecording = (kind: RunKind, phase: string) => {
    if (field === null) return;
    recorder = new RunRecorder({
      id: (options.newRunId ?? (() => crypto.randomUUID()))(),
      // Default label: kind and start time (UTC, HH:MM:SS), so saved runs are told apart; renamed on the Runs page.
      label: `${KIND_LABEL[kind]} ${(options.now ?? (() => new Date().toISOString()))().slice(ISO_TIME_START, ISO_TIME_END)}`,
      kind,
      robot: { assemblyId: assembly.id, assemblyName: assembly.name, hash: hashText(JSON.stringify(assembly)) },
      seed: FIELD_SEED,
      robotId: "red1",
      alliance: "red",
    });
    recorder.skipFieldActions(field.actions);
    runStartTick = field.ticks;
    runEnd_ms = null;
    saved = false;
    recorder.phase(0, phase);
  };

  function markSplit() {
    if (recorder === null || !recording()) {
      status("No run is being recorded. Reset the field or start a match to record a new run.");
      return;
    }
    const split = recorder.split(runNow());
    status(`${split.label} at ${seconds(split.t_ms)}.`);
  }

  const finishRun = (completed: boolean, score?: { red: number; blue: number }): RunRecord | null => {
    if (recorder === null) return null;
    if (recorder.record !== null) return recorder.record;
    const createdAt = (options.now ?? (() => new Date().toISOString()))();
    return recorder.finish({ duration_ms: runEnd_ms ?? runNow(), completed, createdAt, ...(score === undefined ? {} : { score }) });
  };

  const saveCurrentRun = async () => {
    if (recorder === null) {
      status("There is no run to save yet. Drive or start a match first.");
      return;
    }
    if (saved) {
      status("This run is already saved. Reset the field or start a match to record a new run.");
      return;
    }
    // Saved during the match: incomplete. After the clock ran out: complete.
    const record = finishRun(runEnd_ms !== null);
    if (record === null) return;
    try {
      await saveRun(platform.storage, record);
      saved = true;
      status(`Run saved: ${record.label}, ${record.completed ? "complete" : "incomplete"}, ${seconds(record.duration_ms)}, ${record.splits.length} split${record.splits.length === 1 ? "" : "s"}.${record.completed ? "" : " Recording stopped; reset the field or start a match to record again."}`);
    } catch (error) {
      status(`The run could not be saved (${error instanceof Error ? error.message : "storage error"}). Free some browser storage and try again.`);
    }
  };

  const loadRobot = async (): Promise<boolean> => {
    builderRobot = false;
    if ($<HTMLSelectElement>("#p-robot").value === "sample") {
      assembly = sampleRobot();
      return true;
    }
    const saved = await platform.storage.read(BUILDER_AUTOSAVE_KEY);
    if (saved === null) {
      status("No builder robot is saved yet. Build one in the Robot builder, or choose the sample drive base.");
      return false;
    }
    try {
      assembly = loadRobotAssembly(JSON.parse(saved));
      builderRobot = true;
      return true;
    } catch (error) {
      status(`Your builder robot could not be loaded (${error instanceof Error ? error.message : "unknown error"}). Using the sample drive base.`);
      assembly = sampleRobot();
      return true;
    }
  };

  let resetToken = 0;
  /**
   * Rebuilds the field and view. Nothing is stepped or drawn while the new
   * field loads (the old field and recorder are dropped first), and a newer
   * reset supersedes an older one that is still loading.
   */
  const reset = async () => {
    const token = ++resetToken;
    if (!(await loadRobot()) || token !== resetToken) return;
    field?.dispose();
    view?.dispose();
    field = null;
    view = null;
    recorder = null;
    accumulator = 0;
    last_ms = null;
    const spec = withRobotMass(driveSpecFromAssembly(assembly), builderRobot ? calibration.robotMass_kg : undefined);
    mechanismMotors = (spec.joints ?? []).flatMap((joint) => (joint.motor === undefined ? [] : [joint.motor]));
    cylinders = (spec.joints ?? []).flatMap((joint) => (joint.cylinder === undefined ? [] : [joint.cylinder]));
    pneumaticsExtended = false;
    pneumaticCommand = null;
    stats = null;
    $("#p-stats").hidden = true;
    matchReplay = null;
    replayTime = null;
    replayPlaying = false;
    $("#p-replay").hidden = true;
    if (spec.wheels.filter((w) => w.powered).length === 0) status("This robot has no motor-driven wheels, so it cannot drive. Link a wheel to a motor with a shaft in the builder.");
    // Skills Matches use the Skills field: every Goal starts empty (RSC4), and only one Robot plays (RSC2).
    const skillsType = $<HTMLSelectElement>("#p-type").value !== "headToHead";
    // Opponent (Audit P5): the sample drive base on the blue start pose, driven by ScriptedOpponent in a Head-to-Head Match.
    const choice = skillsType ? "none" : $<HTMLSelectElement>("#p-opponent").value;
    const sampleSpec = driveSpecFromAssembly(sampleRobot());
    // Scripted robots: the sample drive base, each driven by a ScriptedOpponent once a Match starts.
    const scripted: { id: string; alliance: "red" | "blue"; start?: { x_m: number; y_m: number; heading_rad: number } }[] =
      choice === "scripted" ? [{ id: "blue1", alliance: "blue" }]
      : choice === "alliances" ? [{ id: "red2", alliance: "red", start: SIM_START_POSES.red2 }, { id: "blue1", alliance: "blue" }, { id: "blue2", alliance: "blue", start: SIM_START_POSES.blue2 }]
      : [];
    const nextField = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec }, ...scripted.map((r) => ({ id: r.id, alliance: r.alliance, spec: sampleSpec, ...(r.start === undefined ? {} : { start: r.start }) }))], { layout: skillsType ? "skills" : "headToHead" });
    opponents = scripted.map((r) => ({ id: r.id, alliance: r.alliance, spec: sampleSpec, driver: new ScriptedOpponent(r.id, r.alliance) }));
    currentSpec = spec;
    referee = null;
    if (token !== resetToken || disposed) {
      nextField.dispose();
      return;
    }
    const container = $("#p-view");
    container.querySelector("canvas")?.remove();
    const nextView = options.createView === undefined ? null : await options.createView(container, [{ id: "red1", assembly, spec }, ...scripted.map((r) => ({ id: r.id, assembly: sampleRobot(), spec: sampleSpec }))]).catch(() => null);
    if (token !== resetToken || disposed) {
      nextField.dispose();
      nextView?.dispose();
      return;
    }
    container.querySelector(".viewport-fallback")!.textContent = nextView === null && options.createView !== undefined ? "3D view unavailable (WebGL is off). The score panel still updates as you drive." : "";
    field = nextField;
    view = nextView;
    match = createMatch($<HTMLSelectElement>("#p-type").value as MatchType);
    autoState = null;
    final = null;
    startRecording("free", "pre-match");
    // Draw the starting layout now, not on the next frame.
    view?.render(field.snapshot());
    update();
  };

  const update = () => {
    if (field === null) return;
    const phase = match.phase;
    $("#p-phase").textContent = PHASE_NAMES[phase];
    $("#p-time").textContent = phase === "pre-match" || phase === "ended" ? "–" : clock(timeRemaining_s(match));
    $("#p-endgame").hidden = !match.endgame;
    const state = field.fieldState();
    const score = final ?? null;
    const live = evaluateField(state, "final", rules());
    $("#p-red").textContent = String(score?.red ?? live.red);
    $("#p-blue").textContent = String(score?.blue ?? live.blue);
    $("#p-toggles").textContent = `Toggles: ${Object.entries(state.toggles).map(([q, s]) => `${q} ${s}`).join(", ")}`;
    const robot = field.snapshot().robots[0];
    $("#p-holding").textContent = robot?.holding ? `Holding ${robot.holding.replace(/^unit\./, "")}` : "Holding nothing";
    const explanations = (score?.final ?? live).explanations.filter((e) => e.points > 0 || e.status === "not-owned");
    $("#p-explain").innerHTML = explanations.length === 0 ? "<li>No points yet.</li>" : explanations.map((e) => `<li>${esc(e.objectId)}${e.half === undefined ? "" : ` half ${e.half}`}: ${e.points} ${e.alliance ?? ""} — ${esc(e.ruleId)}: ${esc(e.reason)}</li>`).join("");
    renderDebug();
    if (score !== null && phase === "ended") $("#p-explain").insertAdjacentHTML("afterbegin", `<li><strong>Autonomous bonus:</strong> ${esc(score.bonus.reason)} AWP: red ${score.awp.red ? "yes" : "no"}, blue ${score.awp.blue ? "yes" : "no"}.</li>`);
  };

  /**
   * Debug overlay (Step 1 "debug overlay data"): the red robot's speed, each wheel's force on the chassis, and each
   * wheel mount's load against its (placeholder) strength from assessConnectionDamage. Not a live region: it changes
   * every frame and would flood a screen reader; it is plain text and a table, readable on demand.
   */
  const renderDebug = () => {
    const panel = $("#p-debug");
    if (panel.hidden || field === null) return;
    const info = field.debugInfo("red1");
    const n = (value: number) => value.toFixed(1);
    const pct = (ratio: number) => `${Math.round(ratio * 100)}%`;
    const near = info.mounts.filter((m) => m.damage.state !== "intact");
    const channel = (m: (typeof info.mounts)[number]) => (m.damage.shearRatio >= m.damage.torqueRatio && m.damage.shearRatio >= m.damage.tensionRatio ? "shear" : m.damage.torqueRatio >= m.damage.tensionRatio ? "torque" : "tension");
    panel.innerHTML = `
      <p class="play-note">Robot speed <strong>${info.speed_m_s.toFixed(2)} m/s</strong></p>
      <table class="debug-table"><caption>Wheel forces on the chassis, N</caption>
        <thead><tr><th scope="col">Wheel</th><th scope="col">Drive</th><th scope="col">Sideways</th></tr></thead>
        <tbody>${info.wheels.map((w) => `<tr><th scope="row">${esc(w.wheelId)} (${w.side}${w.powered ? "" : ", free"})</th><td>${n(w.traction_N)}</td><td>${n(w.lateral_N)}</td></tr>`).join("") || `<tr><td colspan="3">No wheels.</td></tr>`}</tbody>
      </table>
      <p class="play-note"><strong>Fasteners near failure:</strong> ${near.length === 0 ? "none" : near.map((m) => `${esc(m.connectionId)} (${m.damage.state === "broken" ? "BROKEN" : "NEAR FAILURE"}, ${pct(m.worstRatio)} ${channel(m)})`).join(", ")}</p>
      <ul class="debug-mounts">${info.mounts.map((m) => `<li>${esc(m.connectionId)}: ${pct(m.worstRatio)} of limit (${channel(m)})${m.damage.state === "intact" ? "" : ` <strong class="debug-warn">⚠ ${m.damage.state === "broken" ? "BROKEN" : "NEAR FAILURE"}</strong>`}</li>`).join("")}</ul>
      <p class="play-note">Wheel-mount strength is a placeholder, not a measured value; the field robot is one rigid body, so nothing breaks.</p>`;
  };

  const frame = (time_ms: number) => {
    if (disposed) return;
    try {
      if (field !== null) {
        if (last_ms !== null) accumulator = Math.min(accumulator + (time_ms - last_ms) / 1000, MAX_STEPS_PER_FRAME * STEP_S);
        last_ms = time_ms;
        pollGamepad();
        let steps = 0;
        while (accumulator >= STEP_S && steps < MAX_STEPS_PER_FRAME) {
          const drive = match.phase === "pre-match" || match.phase === "driver";
          const input = drive ? driverInput() : { left: 0, right: 0, grab: false, release: false };
          if (recording()) {
            recorder!.input(runNow(), { left: input.left, right: input.right, grab: input.grab ? 1 : 0, release: input.release ? 1 : 0 });
            recorder!.drive(runNow(), input.left, input.right);
          }
          // Scripted robots play only once a Match has started (Autonomous and Driver Control).
          const scriptedPlay = match.phase === "autonomous" || match.phase === "driver";
          const current = field;
          field.step({ red1: input, ...(scriptedPlay ? Object.fromEntries(opponents.map((o) => [o.id, o.driver.input(current)])) : {}) });
          if (scriptedPlay) stats?.step(field, rules());
          const newFaults = referee?.step(field, match.phase) ?? [];
          if (newFaults.length > 0) {
            renderFaults();
            status(newFaults.map((f) => `${f.status === "applied" ? "Violation" : "Referee check"}: ${f.ruleId} ${f.robotId}. ${f.note}`).join(" "));
          }
          if (input.pneumatics !== undefined) pneumaticCommand = null;
          if (recording()) recorder!.fieldActions(field.actions, runStartTick, field.step_s);
          const before = match.phase;
          const result = stepMatch(match, STEP_S, field.atRest());
          match = result.state;
          for (const event of result.events) {
            if (event.kind === "endgame") status("Endgame: last 10 seconds.");
            if (event.kind === "phase" && before === "autonomous") autoState = field.fieldState();
            if (event.kind === "phase") status(`${PHASE_NAMES[event.phase]}.`);
            if (event.kind === "phase" && recording()) {
              // The run ends when the match clock runs out; the SC1 settling delay is not part of its time.
              const ends = event.phase === "scoring" || event.phase === "ended";
              // A new period (Driver Control after Autonomous) becomes an automatic split.
              recorder!.phase(runNow(), event.phase, { split: !ends, label: `${PHASE_NAMES[event.phase]} starts` });
              if (ends) runEnd_ms = runNow();
            }
            if (event.kind === "phase" && event.phase === "ended" && rules() === "skills") {
              const skillsScore = scoreSkills(field.fieldState()).score;
              if (!saved) finishRun(true, { red: skillsScore, blue: 0 });
              status(`Skills Match over. Score ${skillsScore} (RSC3).${saved ? "" : " Press Save run to keep this run."}`);
              showStats();
              showReplay();
            } else if (event.kind === "phase" && event.phase === "ended") {
              final = scoreMatch(autoState ?? field.fieldState(), field.fieldState(), referee?.violations() ?? []);
              if (!saved) finishRun(true, { red: final.red, blue: final.blue });
              status(`Match over. Red ${final.red}, blue ${final.blue}.${saved ? "" : " Press Save run to keep this run."}`);
              showStats();
              showReplay();
            }
          }
          accumulator -= STEP_S;
          steps += 1;
        }
        if (recording()) {
          const live = evaluateField(field.fieldState(), "final", rules());
          recorder!.score(runNow(), live.red, live.blue);
        }
        const live = field.snapshot();
        if (matchReplay !== null && (match.phase === "autonomous" || match.phase === "driver")) matchReplay.record((field.ticks - matchStartTick) * field.step_s, live);
        if (replayTime !== null && matchReplay !== null && matchReplay.frameCount > 0) {
          if (replayPlaying && replayLast_ms !== null) {
            replayTime = Math.min(matchReplay.duration_s, replayTime + ((time_ms - replayLast_ms) / 1000) * Number($<HTMLSelectElement>("#p-replay-speed").value));
            if (replayTime >= matchReplay.duration_s) setReplayPlaying(false);
            syncReplaySlider();
          }
          replayLast_ms = time_ms;
          view?.render(matchReplay.at(replayTime));
        } else {
          view?.render(live);
        }
        update();
      }
    } catch (error) {
      // One failing frame must not stop the loop (the field would freeze and the next reset would never draw).
      console.error(error);
      status(`Simulation error: ${error instanceof Error ? error.message : String(error)}. Reset the field to continue.`);
      recorder = null;
    } finally {
      (options.schedule ?? requestAnimationFrame)(frame);
    }
  };

  root.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest("button");
    if (target?.id === "p-start") {
      match = startMatch(createMatch($<HTMLSelectElement>("#p-type").value as MatchType));
      autoState = null;
      final = null;
      startRecording(RUN_KIND[match.type], match.phase);
      stats = field === null ? null : new MatchStatsRecorder(field);
      matchReplay = field === null ? null : new MatchReplay();
      matchStartTick = field?.ticks ?? 0;
      replayTime = null;
      setReplayPlaying(false);
      $("#p-replay").hidden = true;
      referee = field === null ? null : new FaultDetector([{ id: "red1", alliance: "red", spec: currentSpec!, assembly }, ...opponents.map((o) => ({ id: o.id, alliance: o.alliance, spec: o.spec, assembly: sampleRobot() }))], field);
      renderFaults();
      $("#p-stats").hidden = true;
      status(`${PHASE_NAMES[match.phase]} started.`);
      update();
    }
    if (target?.dataset.fault !== undefined && referee !== null) {
      const id = target.dataset.fault;
      if (target.dataset.verdict === "confirm") referee.confirm(id);
      else referee.dismiss(id);
      renderFaults();
      status(`Fault ${target.dataset.verdict === "confirm" ? "confirmed" : "dismissed"}.`);
      return;
    }
    if (target?.id === "p-replay-play" && matchReplay !== null) {
      if (replayTime === null || replayTime >= matchReplay.duration_s) replayTime = 0;
      setReplayPlaying(!replayPlaying);
      syncReplaySlider();
      status(replayPlaying ? "Replay playing." : `Replay paused at ${replayTime.toFixed(1)} s.`);
      return;
    }
    if (target?.id === "p-replay-live") {
      replayTime = null;
      setReplayPlaying(false);
      status("Showing the live field.");
      return;
    }
    if (target?.id === "p-reset") void reset().then(() => status("Field reset."));
    if (target?.id === "p-save") void saveCurrentRun();
  });
  root.addEventListener("input", (event) => {
    if ((event.target as HTMLElement).id !== "p-replay-time" || matchReplay === null) return;
    replayTime = Number((event.target as HTMLInputElement).value);
    setReplayPlaying(false);
    syncReplaySlider();
  });
  root.addEventListener("change", (event) => {
    const id = (event.target as HTMLElement).id;
    if (id === "p-debug-toggle") {
      $("#p-debug").hidden = !$<HTMLInputElement>("#p-debug-toggle").checked;
      update();
      return;
    }
    if (id === "p-robot" || id === "p-type" || id === "p-opponent") void reset();
  });

  await reset();
  if (calibration.problems.length > 0) status(`Some measured values were not used: ${calibration.problems.join(" ")}`);
  (options.schedule ?? requestAnimationFrame)(frame);
  await installTour({ root, storage: platform.storage, page: "play", buttonHost: $(".builder-header"), steps: tourSteps.play });
  return {
    get match() { return match; },
    get field() { return field; },
    /** The automatic referee for the current Match (null before a Match starts). */
    get referee() { return referee; },
    /** The current Match recording and the replay time shown (null: live). */
    get replay() { return { recording: matchReplay, time_s: replayTime, playing: replayPlaying }; },
    /** The run being recorded or just finished (null before the field loads). */
    get run() { return recorder; },
    dispose() {
      disposed = true;
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      field?.dispose();
      view?.dispose();
    },
  };
}

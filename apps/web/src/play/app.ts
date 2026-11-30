import {
  createMatch,
  driveSpecFromAssembly,
  evaluateField,
  loadRobotAssembly,
  OverrideFieldSim,
  sampleRobot,
  scoreMatch,
  startMatch,
  stepMatch,
  timeRemaining_s,
  type FieldState,
  type MatchScore,
  type MatchState,
  type MatchType,
  type RobotAssembly,
  type RobotInput,
} from "@evo/core";
import type { PlatformServices } from "@evo/platform";
import { BUILDER_AUTOSAVE_KEY } from "../builder/app.js";
import type { FieldView, ViewRobot } from "./field-view.js";

export interface PlayOptions {
  readonly root: HTMLElement;
  readonly platform: PlatformServices;
  readonly createView?: (container: HTMLElement, robots: readonly ViewRobot[]) => Promise<FieldView | null>;
  /** Override for tests: called instead of requestAnimationFrame. */
  readonly schedule?: (callback: (time_ms: number) => void) => void;
}

const STEP_S = 1 / 240;
const MAX_STEPS_PER_FRAME = 24;
const PHASE_NAMES: Record<MatchState["phase"], string> = { "pre-match": "Practice (match not started)", autonomous: "Autonomous", driver: "Driver Control", scoring: "Scoring (objects settling)", ended: "Match over" };

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.ceil(s % 60) === 60 ? 0 : Math.ceil(s % 60)).padStart(2, "0")}`;

/**
 * Playable V5RC Override field (Step 4b): one red robot driven from the
 * keyboard or a gamepad, the match timer and phases, and live scoring with
 * a reason for every point.
 */
export async function mountPlay(options: PlayOptions) {
  const { root, platform } = options;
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
      <button type="button" id="p-start" class="button primary">Start match</button>
      <button type="button" id="p-reset">Reset field</button>
    </div>
  </header>
  <div class="play-layout">
    <div id="p-view" class="builder-viewport play-viewport" role="img" aria-label="3D view of the Override field. The score panel and lists describe everything shown."><p class="viewport-fallback">3D field loading…</p></div>
    <aside class="play-panel" aria-label="Match status">
      <p class="play-clock"><span id="p-phase">Practice</span> <strong id="p-time">–</strong> <span id="p-endgame" class="endgame-badge" hidden>ENDGAME</span></p>
      <p class="play-score"><span class="score red-score">Red <strong id="p-red">0</strong></span> <span class="score blue-score">Blue <strong id="p-blue">0</strong></span></p>
      <p id="p-toggles" class="play-note"></p>
      <p id="p-holding" class="play-note"></p>
      <div id="p-status" class="visually-hidden" role="status" aria-live="polite"></div>
      <details class="play-help" open><summary>Controls</summary>
        <ul>
          <li><kbd>W</kbd>/<kbd>S</kbd> or <kbd>↑</kbd>/<kbd>↓</kbd>: drive forward / back</li>
          <li><kbd>A</kbd>/<kbd>D</kbd> or <kbd>←</kbd>/<kbd>→</kbd>: turn</li>
          <li><kbd>Space</kbd>: grab the Pin or Cup in front, or set a Toggle you're next to</li>
          <li><kbd>E</kbd>: release (over a Goal it stacks there)</li>
          <li>Gamepad: left stick drive, right stick turn, A grab, B release</li>
          <li>Driving works in practice and in Driver Control; Autonomous needs code (coming next).</li>
        </ul>
      </details>
      <details class="play-help"><summary>Why each point scored</summary><ol id="p-explain" class="explain-list"></ol></details>
    </aside>
  </div>`;
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const status = (text: string) => { $("#p-status").textContent = text; };

  const pressed = new Set<string>();
  const onKey = (event: KeyboardEvent, down: boolean) => {
    const target = event.target as HTMLElement | null;
    if (target !== null && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (["w", "a", "s", "d", "e", " ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) {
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
    return { left: clamp(forward + turn), right: clamp(forward - turn), grab: pressed.has(" ") || (gamepad?.grab ?? false), release: pressed.has("e") || (gamepad?.release ?? false) };
  };

  let assembly: RobotAssembly = sampleRobot();
  let field: OverrideFieldSim | null = null;
  let view: FieldView | null = null;
  let match: MatchState = createMatch("headToHead");
  let autoState: FieldState | null = null;
  let final: MatchScore | null = null;
  let last_ms: number | null = null;
  let accumulator = 0;
  let disposed = false;

  const loadRobot = async (): Promise<boolean> => {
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
      return true;
    } catch (error) {
      status(`Your builder robot could not be loaded (${error instanceof Error ? error.message : "unknown error"}). Using the sample drive base.`);
      assembly = sampleRobot();
      return true;
    }
  };

  const reset = async () => {
    if (!(await loadRobot())) return;
    field?.dispose();
    view?.dispose();
    const spec = driveSpecFromAssembly(assembly);
    if (spec.wheels.filter((w) => w.powered).length === 0) status("This robot has no motor-driven wheels, so it cannot drive. Link a wheel to a motor with a shaft in the builder.");
    field = await OverrideFieldSim.create([{ id: "red1", alliance: "red", spec }]);
    const container = $("#p-view");
    container.querySelector("canvas")?.remove();
    view = options.createView === undefined ? null : await options.createView(container, [{ id: "red1", assembly, spec }]).catch(() => null);
    container.querySelector(".viewport-fallback")!.textContent = view === null && options.createView !== undefined ? "3D view unavailable (WebGL is off). The score panel still updates as you drive." : "";
    match = createMatch($<HTMLSelectElement>("#p-type").value as MatchType);
    autoState = null;
    final = null;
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
    const live = evaluateField(state, "final");
    $("#p-red").textContent = String(score?.red ?? live.red);
    $("#p-blue").textContent = String(score?.blue ?? live.blue);
    $("#p-toggles").textContent = `Toggles: ${Object.entries(state.toggles).map(([q, s]) => `${q} ${s}`).join(", ")}`;
    const robot = field.snapshot().robots[0];
    $("#p-holding").textContent = robot?.holding ? `Holding ${robot.holding.replace(/^unit\./, "")}` : "Holding nothing";
    const explanations = (score?.final ?? live).explanations.filter((e) => e.points > 0 || e.status === "not-owned");
    $("#p-explain").innerHTML = explanations.length === 0 ? "<li>No points yet.</li>" : explanations.map((e) => `<li>${esc(e.objectId)}${e.half === undefined ? "" : ` half ${e.half}`}: ${e.points} ${e.alliance ?? ""} — ${esc(e.ruleId)}: ${esc(e.reason)}</li>`).join("");
    if (score !== null && phase === "ended") $("#p-explain").insertAdjacentHTML("afterbegin", `<li><strong>Autonomous bonus:</strong> ${esc(score.bonus.reason)} AWP: red ${score.awp.red ? "yes" : "no"}, blue ${score.awp.blue ? "yes" : "no"}.</li>`);
  };

  const frame = (time_ms: number) => {
    if (disposed) return;
    if (field !== null) {
      if (last_ms !== null) accumulator = Math.min(accumulator + (time_ms - last_ms) / 1000, MAX_STEPS_PER_FRAME * STEP_S);
      last_ms = time_ms;
      pollGamepad();
      let steps = 0;
      while (accumulator >= STEP_S && steps < MAX_STEPS_PER_FRAME) {
        const drive = match.phase === "pre-match" || match.phase === "driver";
        field.step({ red1: drive ? driverInput() : { left: 0, right: 0, grab: false, release: false } });
        const before = match.phase;
        const result = stepMatch(match, STEP_S, field.atRest());
        match = result.state;
        for (const event of result.events) {
          if (event.kind === "endgame") status("Endgame: last 10 seconds.");
          if (event.kind === "phase" && before === "autonomous") autoState = field.fieldState();
          if (event.kind === "phase") status(`${PHASE_NAMES[event.phase]}.`);
          if (event.kind === "phase" && event.phase === "ended") {
            final = scoreMatch(autoState ?? field.fieldState(), field.fieldState());
            status(`Match over. Red ${final.red}, blue ${final.blue}.`);
          }
        }
        accumulator -= STEP_S;
        steps += 1;
      }
      view?.render(field.snapshot());
      update();
    }
    (options.schedule ?? requestAnimationFrame)(frame);
  };

  root.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest("button");
    if (target?.id === "p-start") {
      match = startMatch(createMatch($<HTMLSelectElement>("#p-type").value as MatchType));
      autoState = null;
      final = null;
      status(`${PHASE_NAMES[match.phase]} started.`);
      update();
    }
    if (target?.id === "p-reset") void reset().then(() => status("Field reset."));
  });
  root.addEventListener("change", (event) => {
    const id = (event.target as HTMLElement).id;
    if (id === "p-robot" || id === "p-type") void reset();
  });

  await reset();
  (options.schedule ?? requestAnimationFrame)(frame);
  return {
    get match() { return match; },
    get field() { return field; },
    dispose() {
      disposed = true;
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      field?.dispose();
      view?.dispose();
    },
  };
}

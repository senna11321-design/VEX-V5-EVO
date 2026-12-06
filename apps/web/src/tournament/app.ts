import {
  driveSpecFromAssembly,
  FULL_MATCH,
  QualificationMatchRunner,
  qualificationSchedule,
  sampleRobot,
  teamStrengths,
  tournamentRankings,
  type MatchLength,
  type QualificationMatchResult,
  type ScheduledMatch,
} from "@evo/core";

export interface TournamentOptions {
  readonly root: HTMLElement;
  /** Waits between slices so the page stays responsive (tests pass an immediate one). */
  readonly yieldToPage?: () => Promise<void>;
  /** Fixed steps per slice (240 = 1 s of Match time). */
  readonly stepsPerSlice?: number;
}

export interface TournamentHandle {
  readonly results: readonly QualificationMatchResult[];
  /** Resolves when the current run finishes or stops. */
  readonly running: Promise<void> | null;
}

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A practice length for quick runs; labelled on the page as not the rules length. */
export const SHORT_MATCH: MatchLength = { autonomous_s: 5, driver_s: 20 };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

/**
 * Tournament page (`#/tournament`): a seeded Qualification schedule played
 * Match by Match with four scripted robots each, results and T13 rankings
 * filled in as Matches finish. Runs in slices so the page stays responsive.
 */
export function mountTournament(options: TournamentOptions): TournamentHandle {
  const { root } = options;
  const yieldToPage = options.yieldToPage ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const stepsPerSlice = options.stepsPerSlice ?? 240;
  const spec = driveSpecFromAssembly(sampleRobot());
  let results: QualificationMatchResult[] = [];
  let schedule: readonly ScheduledMatch[] = [];
  let strengths: Readonly<Record<string, number>> = {};
  let seed = 1;
  let running: Promise<void> | null = null;
  let stopRequested = false;

  root.innerHTML = `
    <header class="app-header builder-header">
      <a class="brand" href="#/">EVO SIMULATOR</a>
      <h1 class="builder-title">Tournament</h1>
      <nav aria-label="Pages"><a href="#/play">Play Override</a><a href="#/code">Code</a><a href="#/builder">Builder</a><a href="#/runs">Runs</a></nav>
    </header>
    <div class="runs-page tour-page">
      <p>Simulate a V5RC Override Qualification tournament. Every Team plays the same number of Head-to-Head Matches with a seeded schedule; when the Match slots do not divide evenly, extra slots are filled by <em>surrogates</em> (marked *), whose results do not count for them. All four robots in each Match are scripted sample robots; each Team gets a seeded strength (drive speed 60–100%) so results differ. The automatic referee's applied Violations (SG7, SG9) count. Rankings use Win Points, Autonomous Points and Strength of Schedule (T13).</p>
      <form id="tour-form" class="inline-form" novalidate>
        <label for="tour-teams">Teams</label><input id="tour-teams" type="number" min="4" max="40" step="1" value="8" aria-describedby="tour-error">
        <label for="tour-matches">Matches per Team</label><input id="tour-matches" type="number" min="1" max="12" step="1" value="3" aria-describedby="tour-error">
        <label for="tour-seed">Seed</label><input id="tour-seed" type="number" min="1" max="999999" step="1" value="1" aria-describedby="tour-error">
        <label for="tour-length">Match length</label>
        <select id="tour-length"><option value="full">Full: ${clock(FULL_MATCH.autonomous_s)} Autonomous + ${clock(FULL_MATCH.driver_s)} Driver</option><option value="short">Short practice: ${clock(SHORT_MATCH.autonomous_s)} + ${clock(SHORT_MATCH.driver_s)} (not the rules length)</option></select>
        <button type="submit" id="tour-start">Run tournament</button>
        <button type="button" id="tour-stop" disabled>Stop</button>
        <span id="tour-error" class="form-error" role="alert"></span>
      </form>
      <div class="tour-progress"><label for="tour-bar">Progress</label> <progress id="tour-bar" max="1" value="0"></progress> <span id="tour-progress-text"></span></div>
      <p id="tour-status" role="status" aria-live="polite"></p>
      <div class="tour-tables">
        <section aria-labelledby="tour-rank-h"><h2 id="tour-rank-h">Rankings</h2><div class="table-scroll" id="tour-rankings"><p>No Matches played yet.</p></div></section>
        <section aria-labelledby="tour-matches-h"><h2 id="tour-matches-h">Qualification Matches</h2><div class="table-scroll" id="tour-results"><p>Run a tournament to see the schedule.</p></div></section>
      </div>
    </div>`;

  const $ = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const status = (text: string) => ($("tour-status").textContent = text);

  const teamCell = (match: ScheduledMatch, team: string) => `${esc(team)}${match.surrogates.includes(team) ? '<abbr title="surrogate: result not counted for this Team">*</abbr>' : ""}`;

  const renderResults = (live: { number: number; elapsed_s: number; duration_s: number } | null) => {
    if (schedule.length === 0) return;
    const byNumber = new Map(results.map((r) => [r.number, r]));
    const rows = schedule.map((match) => {
      const result = byNumber.get(match.number);
      const score = result === undefined ? (live?.number === match.number ? `Playing ${clock(live.elapsed_s)} / ${clock(live.duration_s)}` : "—") : `${result.score.red} – ${result.score.blue}`;
      const winner = result === undefined ? "" : result.score.winner === "tie" ? "Tie" : result.score.winner === "red" ? "Red" : "Blue";
      const violations = result === undefined ? "" : String(result.faults.filter((f) => f.status === "applied").length);
      return `<tr><th scope="row">Q${match.number}</th><td class="tour-red">${match.red.map((t) => teamCell(match, t)).join(", ")}</td><td class="tour-blue">${match.blue.map((t) => teamCell(match, t)).join(", ")}</td><td class="num">${score}</td><td>${winner}</td><td class="num">${violations}</td></tr>`;
    });
    $("tour-results").innerHTML = `<table class="runs-table"><caption class="visually-hidden">Qualification Matches with scores</caption><thead><tr><th scope="col">Match</th><th scope="col">Red Alliance</th><th scope="col">Blue Alliance</th><th scope="col">Score (red – blue)</th><th scope="col">Winner</th><th scope="col">Violations</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  };

  const renderRankings = () => {
    if (results.length === 0) return;
    const record = new Map<string, { w: number; l: number; t: number }>();
    for (const result of results) {
      for (const alliance of ["red", "blue"] as const) {
        for (const team of result[alliance]) {
          if (result.surrogates.includes(team)) continue;
          const r = record.get(team) ?? { w: 0, l: 0, t: 0 };
          if (result.score.winner === "tie") r.t += 1;
          else if (result.score.winner === alliance) r.w += 1;
          else r.l += 1;
          record.set(team, r);
        }
      }
    }
    const rows = tournamentRankings(results, seed).map((r) => {
      const wlt = record.get(r.team) ?? { w: 0, l: 0, t: 0 };
      return `<tr><td class="num">${r.rank}</td><th scope="row">${esc(r.team)}</th><td class="num">${wlt.w}-${wlt.l}-${wlt.t}</td><td class="num">${r.winPoints}</td><td class="num">${r.autonomousPoints}</td><td class="num">${r.strengthOfSchedule}</td><td class="num">${r.matches}</td><td class="num">${Math.round((strengths[r.team] ?? 1) * 100)}%</td></tr>`;
    });
    $("tour-rankings").innerHTML = `<table class="runs-table"><caption class="visually-hidden">Team rankings after ${results.length} Matches</caption><thead><tr><th scope="col">Rank</th><th scope="col">Team</th><th scope="col"><abbr title="Wins-Losses-Ties">W-L-T</abbr></th><th scope="col"><abbr title="Win Points">WP</abbr></th><th scope="col"><abbr title="Autonomous Points">AP</abbr></th><th scope="col"><abbr title="Strength of Schedule">SP</abbr></th><th scope="col">Matches</th><th scope="col">Strength</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  };

  const progress = (done: number, fraction: number) => {
    const bar = $<HTMLProgressElement>("tour-bar");
    bar.max = schedule.length;
    bar.value = done + fraction;
    $("tour-progress-text").textContent = `${done} of ${schedule.length} Matches`;
  };

  const readInt = (id: string, min: number, max: number, label: string): number | string => {
    const value = Number($<HTMLInputElement>(id).value);
    return Number.isInteger(value) && value >= min && value <= max ? value : `${label} must be a whole number from ${min} to ${max}.`;
  };

  const run = async (teamCount: number, matchesPerTeam: number, length: MatchLength) => {
    const teams = Array.from({ length: teamCount }, (_, i) => `${1001 + i * 37}${"ABCDEFGHJK"[i % 10]}`);
    schedule = qualificationSchedule(teams, matchesPerTeam, seed);
    strengths = teamStrengths(teams, seed);
    results = [];
    $("tour-rankings").innerHTML = "<p>No Matches played yet.</p>";
    renderResults(null);
    progress(0, 0);
    status(`Schedule ready: ${schedule.length} Qualification Matches. Playing Q1.`);
    for (const match of schedule) {
      if (stopRequested) break;
      const runner = await QualificationMatchRunner.create(match, { spec, strengths, length });
      try {
        let slice = 0;
        while (!runner.advance(stepsPerSlice)) {
          if (stopRequested) break;
          slice += 1;
          if (slice % 5 === 0) {
            renderResults({ number: match.number, elapsed_s: runner.elapsed_s, duration_s: runner.duration_s });
            progress(results.length, Math.min(0.99, runner.elapsed_s / runner.duration_s));
          }
          await yieldToPage();
        }
        if (!runner.done) break;
        const result = runner.result();
        results.push(result);
        renderResults(null);
        renderRankings();
        progress(results.length, 0);
        const winner = result.score.winner === "tie" ? "Tie" : `${result.score.winner === "red" ? "Red" : "Blue"} wins`;
        status(`Q${match.number}: red ${result.score.red}, blue ${result.score.blue}. ${winner}.`);
      } finally {
        runner.dispose();
      }
      await yieldToPage();
    }
    status(stopRequested ? `Stopped after ${results.length} of ${schedule.length} Matches. Rankings show the Matches played.` : `Qualification complete: ${results.length} Matches. Top seed: ${tournamentRankings(results, seed)[0]?.team ?? "none"}.`);
  };

  $<HTMLFormElement>("tour-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (running !== null) return;
    const teams = readInt("tour-teams", 4, 40, "Teams");
    const matches = readInt("tour-matches", 1, 12, "Matches per Team");
    const seedValue = readInt("tour-seed", 1, 999999, "Seed");
    const error = [teams, matches, seedValue].find((v): v is string => typeof v === "string");
    $("tour-error").textContent = error ?? "";
    if (error !== undefined) return;
    seed = seedValue as number;
    stopRequested = false;
    const length = $<HTMLSelectElement>("tour-length").value === "short" ? SHORT_MATCH : FULL_MATCH;
    $<HTMLButtonElement>("tour-start").disabled = true;
    $<HTMLButtonElement>("tour-stop").disabled = false;
    running = run(teams as number, matches as number, length)
      .catch((e: unknown) => void status(`The tournament stopped: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        running = null;
        $<HTMLButtonElement>("tour-start").disabled = false;
        $<HTMLButtonElement>("tour-stop").disabled = true;
      });
  });
  $<HTMLButtonElement>("tour-stop").addEventListener("click", () => {
    stopRequested = true;
    status("Stopping after this slice…");
  });

  return {
    get results() {
      return results;
    },
    get running() {
      return running;
    },
  };
}

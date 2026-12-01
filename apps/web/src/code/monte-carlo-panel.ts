import { judgeTrials, MONTE_CARLO, type Criterion, type TrialResult } from "@evo/core";

export interface MonteCarloPanel {
  trial(result: TrialResult, done: number, runs: number): void;
  finished(results: readonly TrialResult[], cancelled: boolean): void;
  /** Called when the test cannot start (Python not ready, a program running). */
  refused(message: string): void;
}

const pct = (x: number) => `${Math.round(x * 100)} %`;
const mm = (m: number) => Math.round(m * 1000);
const deg = (rad: number) => ((rad * 180) / Math.PI).toFixed(1);

/**
 * Monte Carlo tester panel (Step 5): how reliable is autonomous()? Runs it
 * N times with small seeded changes and reports the success rate with a
 * 95 % Wilson confidence interval. The success rule can be changed after
 * the runs; the results are judged again without running them again.
 */
export function mountMonteCarloPanel(container: HTMLElement, start: (runs: number, seed: number) => boolean): MonteCarloPanel {
  const tol = MONTE_CARLO;
  container.innerHTML = `
    <p class="play-note">How reliable is <code>autonomous()</code>? The test runs it many times on the match field, each time with small random changes: start position ±${tol.startJitter_m * 1000} mm, heading ±${tol.headingJitter_deg}°, each motor's strength ±${tol.motorGainJitter * 100} %, and new sensor noise. Run 1 has no changes. Runs go as fast as this computer allows; <strong>■ Stop</strong> ends the test.</p>
    <div class="mc-form">
      <label>Runs <input id="c-mc-runs" type="number" min="1" max="${tol.maxRuns}" step="1" value="${tol.defaultRuns}"></label>
      <label>Seed <input id="c-mc-seed" type="number" min="1" max="4294967295" step="1" value="${tol.seed}"></label>
    </div>
    <fieldset class="mc-criterion"><legend>A run succeeds when</legend>
      <div><input type="radio" name="c-mc-kind" id="c-mc-near" value="nearNominal" checked><label for="c-mc-near">it ends near where run 1 ended:</label>
        <label>within <input id="c-mc-mm" type="number" min="1" step="1" value="${tol.defaultTolerance_mm}"> mm</label>
        <label>and <input id="c-mc-deg" type="number" min="0.1" step="0.1" value="${tol.defaultTolerance_deg}"> °</label></div>
      <div><input type="radio" name="c-mc-kind" id="c-mc-score" value="score"><label for="c-mc-score">red scores at least</label>
        <label><input id="c-mc-points" type="number" min="0" step="1" value="1"> points</label> <span class="play-note">(autonomous scoring)</span></div>
    </fieldset>
    <p><button type="button" id="c-mc-start">Run test</button> <span id="c-mc-progress" role="status"></span></p>
    <div id="c-mc-summary" aria-live="polite"></div>
    <div class="mc-table-wrap"><table class="ports mc-table" id="c-mc-table" hidden><caption class="visually-hidden">Monte Carlo runs</caption>
      <thead><tr><th scope="col">Run</th><th scope="col">End x, y (mm)</th><th scope="col">Heading (°)</th><th scope="col">From run 1</th><th scope="col">Score</th><th scope="col">Result</th></tr></thead>
      <tbody id="c-mc-rows"></tbody></table></div>`;
  const $ = <T extends HTMLElement>(s: string) => container.querySelector<T>(s)!;
  let results: TrialResult[] = [];
  let busy = false;

  const num = (id: string, fallback: number) => {
    const v = Number($<HTMLInputElement>(id).value);
    return Number.isFinite(v) ? v : fallback;
  };
  const criterion = (): Criterion => ($<HTMLInputElement>("#c-mc-score").checked
    ? { kind: "score", atLeast: num("#c-mc-points", 1) }
    : { kind: "nearNominal", tolerance_mm: num("#c-mc-mm", tol.defaultTolerance_mm), tolerance_deg: num("#c-mc-deg", tol.defaultTolerance_deg) });

  const render = (final: boolean, cancelled = false) => {
    const report = judgeTrials(results, criterion());
    $("#c-mc-table").hidden = results.length === 0;
    $("#c-mc-rows").innerHTML = report.trials.map((t) => `<tr><th scope="row">${t.index + 1}</th><td>${mm(t.end.x_m)}, ${mm(t.end.y_m)}</td><td>${deg(t.end.heading_rad)}</td><td>${Math.round(t.distance_mm)} mm, ${t.headingError_deg.toFixed(1)}°</td><td>${t.score}</td><td>${t.success ? "✓ Pass" : `✗ Fail${t.error === undefined ? "" : `: ${t.error.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}`}`}</td></tr>`).join("");
    if (results.length === 0) { $("#c-mc-summary").innerHTML = ""; return; }
    const errors = report.trials.filter((t) => t.error !== undefined).length;
    $("#c-mc-summary").innerHTML = `<p class="mc-rate"><strong>${report.successes} of ${report.runs} runs succeeded (${pct(report.rate)}).</strong> 95 % confidence interval: ${pct(report.low)} to ${pct(report.high)}.</p>
      <p class="play-note">${final ? "" : "Still running. "}${cancelled ? "The test was stopped early. " : ""}The interval is the range the true success rate is likely in; more runs make it narrower.${errors > 0 ? ` ${errors} run${errors === 1 ? "" : "s"} stopped with a program error.` : ""}${criterion().kind === "nearNominal" ? " Ending near run 1 measures consistency, not whether run 1 itself did the right thing." : ""}</p>`;
  };
  const setBusy = (on: boolean) => {
    busy = on;
    $<HTMLButtonElement>("#c-mc-start").disabled = on;
  };

  container.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("button")?.id !== "c-mc-start" || busy) return;
    const runs = Math.round(num("#c-mc-runs", tol.defaultRuns));
    const seed = Math.round(num("#c-mc-seed", tol.seed));
    if (runs < 1 || runs > tol.maxRuns) { $("#c-mc-progress").textContent = `Choose between 1 and ${tol.maxRuns} runs.`; return; }
    if (seed < 1 || seed > 0xffffffff) { $("#c-mc-progress").textContent = "The seed must be a whole number from 1 to 4294967295."; return; }
    if (!start(runs, seed)) return;
    results = [];
    render(false);
    setBusy(true);
    $("#c-mc-progress").textContent = `Running 0 of ${runs}…`;
  });
  // A new success rule re-judges the finished runs.
  container.addEventListener("input", () => { if (results.length > 0) render(!busy); });
  container.addEventListener("change", () => { if (results.length > 0) render(!busy); });

  return {
    trial(result, done, runs) {
      results.push(result);
      $("#c-mc-progress").textContent = `Running ${done} of ${runs}…`;
      // Re-render every few runs so a long test stays responsive.
      if (done === 1 || done % 5 === 0) render(false);
    },
    finished(all, cancelled) {
      results = [...all];
      setBusy(false);
      $("#c-mc-progress").textContent = cancelled ? `Stopped after ${all.length} run${all.length === 1 ? "" : "s"}.` : "Test finished.";
      render(true, cancelled);
    },
    refused(message) {
      setBusy(false);
      $("#c-mc-progress").textContent = message;
    },
  };
}

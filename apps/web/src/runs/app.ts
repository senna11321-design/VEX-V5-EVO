import {
  chooseBaseline,
  compareRuns,
  previousRun,
  runComparisonCsv,
  type BaselineMode,
  type RunAction,
  type RunComparison,
  type RunRecord,
} from "@evo/core";
import { textBytes, type PlatformServices } from "@evo/platform";
import { actionWords, deltaText, KIND_LABEL, percentText, seconds, totalNote } from "./format.js";
import { deleteRun, listRuns, readPinnedBaseline, saveRun, writePinnedBaseline } from "./store.js";

export interface RunsOptions {
  readonly root: HTMLElement;
  readonly platform: PlatformServices;
}

const PERCENT = 100;
/** Escapes a value for a double-quoted CSS attribute selector. */
const attr = (value: string) => value.replace(/["\\]/g, "\\$&");
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Marker shapes on the timeline, so actions differ by shape and text, not colour. */
const ACTION_MARK: Record<RunAction, string> = {
  grab: "●",
  release: "○",
  stack: "■",
  toggle: "◆",
  intake: "▸",
  flipper: "↻",
  "drive-start": "▶",
  "drive-stop": "◼",
  turn: "↺",
};

const BASELINE_LABEL: Record<BaselineMode, string> = {
  fastest: "Fastest complete run",
  pinned: "Pinned run",
  previous: "Previous run of the same kind and robot",
};

const deltaCell = (delta: number | null, words?: { better: string; worse: string }, missing = "not comparable") => {
  if (delta === null) return `<span class="delta delta-none">${missing}</span>`;
  const d = deltaText(delta, words);
  return `<span class="delta delta-${d.direction}"><span aria-hidden="true">${d.icon}</span> ${d.text}</span>`;
};

/**
 * Runs page (`#/runs`): saved runs (rename, pin a baseline, delete with
 * confirmation), a comparison table against the baseline, a timeline of
 * two runs' actions, and JSON/CSV export through the FilePort.
 */
export async function mountRuns(options: RunsOptions) {
  const { root, platform } = options;
  let runs: RunRecord[] = [];
  let broken: { id: string; reason: string }[] = [];
  let pinned: string | null = null;
  let selected = new Set<string>();
  let mode: BaselineMode = "fastest";
  let timelineRunId: string | null = null;
  let editing: string | null = null;
  let confirmDelete: string | null = null;
  let renameError = "";
  let comparison: RunComparison | null = null;
  let message = "";
  let firstLoad = true;

  const status = (text: string) => {
    message = text;
    const region = root.querySelector("#r-status");
    if (region !== null) region.textContent = text;
  };

  const load = async () => {
    const stored = await listRuns(platform.storage);
    runs = stored.runs;
    broken = stored.broken;
    pinned = await readPinnedBaseline(platform.storage);
    if (pinned !== null && !runs.some((run) => run.id === pinned)) pinned = null;
    selected = new Set([...selected].filter((id) => runs.some((run) => run.id === id)));
    if (firstLoad) {
      selected = new Set(runs.map((run) => run.id));
      // A pinned baseline is the user's choice; use it until they pick another mode.
      if (pinned !== null) mode = "pinned";
    }
    firstLoad = false;
  };

  /** The baseline for the current choice, or a reason there is none. */
  const pickBaseline = (): { run: RunRecord } | { reason: string } => {
    const chosen = runs.filter((run) => selected.has(run.id));
    if (chosen.length === 0) return { reason: "Select at least one run to compare." };
    if (mode === "fastest") {
      const run = chooseBaseline(chosen, { mode: "fastest" });
      return run === undefined ? { reason: "None of the selected runs is complete, so none can be the fastest. Choose a pinned baseline, or select a complete run." } : { run };
    }
    if (mode === "pinned") {
      const run = pinned === null ? undefined : runs.find((r) => r.id === pinned);
      return run === undefined ? { reason: "No run is pinned. Use “Pin as baseline” on a run in the list." } : { run };
    }
    const latest = [...chosen].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)).at(-1)!;
    const run = previousRun(runs, latest);
    return run === undefined ? { reason: `“${latest.label}” has no earlier saved run of the same kind and robot.` } : { run };
  };

  const runLabel = (id: string) => runs.find((run) => run.id === id)?.label ?? id;

  const listHtml = () => {
    if (runs.length === 0) return `<p class="muted-note">No runs saved yet. Drive on the <a href="#/play">Override field</a> and press <strong>Save run</strong>.</p>`;
    const rows = runs.map((run) => {
      const isPinned = pinned === run.id;
      const name = esc(run.label);
      let actions = `<button type="button" data-rename="${esc(run.id)}" aria-label="Rename ${name}">Rename</button>
        <button type="button" data-pin="${esc(run.id)}" aria-pressed="${isPinned}" aria-label="${isPinned ? `Unpin ${name} as baseline` : `Pin ${name} as baseline`}">${isPinned ? "📌 Pinned baseline" : "Pin as baseline"}</button>
        <button type="button" data-delete="${esc(run.id)}" aria-label="Delete ${name}">Delete</button>`;
      if (editing === run.id) {
        actions = `<form class="inline-form" data-rename-form="${esc(run.id)}">
          <label>Label <input type="text" name="label" id="r-rename-input" value="${name}" aria-invalid="${renameError ? "true" : "false"}" aria-describedby="r-rename-help${renameError ? " r-rename-error" : ""}"></label>
          <label>Team number <input type="text" name="team" value="${esc(run.team?.number ?? "")}" aria-describedby="r-rename-help"></label>
          <span id="r-rename-help" class="visually-hidden">Renaming does not change the run's id.</span>
          ${renameError ? `<span id="r-rename-error" class="form-error">${esc(renameError)}</span>` : ""}
          <button type="submit">Save</button> <button type="button" data-cancel>Cancel</button></form>`;
      } else if (confirmDelete === run.id) {
        actions = `<span role="alert">Delete “${name}”? This cannot be undone.</span>
          <button type="button" data-confirm-delete="${esc(run.id)}">Delete run</button> <button type="button" data-cancel id="r-cancel-delete">Cancel</button>`;
      }
      return `<tr>
        <td><input type="checkbox" data-select="${esc(run.id)}" ${selected.has(run.id) ? "checked" : ""} aria-label="Compare ${name}"></td>
        <th scope="row">${name}${run.team?.number ? ` <small>(team ${esc(run.team.number)})</small>` : ""}${isPinned ? ' <span class="pill">PINNED</span>' : ""}</th>
        <td>${KIND_LABEL[run.kind]}</td>
        <td>${esc(run.robot.assemblyName)}</td>
        <td class="num">${seconds(run.duration_ms)}</td>
        <td>${run.completed ? "✔ Complete" : "✖ Incomplete"}</td>
        <td class="num">${run.splits.length}</td>
        <td>${esc(run.createdAt.replace("T", " ").slice(0, 16))}</td>
        <td class="row-actions">${actions}</td></tr>`;
    });
    return `<div class="table-scroll"><table class="bom runs-table"><caption>Saved runs. Tick the runs to compare.</caption>
      <thead><tr><th scope="col">Compare</th><th scope="col">Label</th><th scope="col">Kind</th><th scope="col">Robot</th><th scope="col">Time</th><th scope="col">Result</th><th scope="col">Splits</th><th scope="col">Saved (UTC)</th><th scope="col">Actions</th></tr></thead>
      <tbody>${rows.join("")}</tbody></table></div>`;
  };

  const comparisonHtml = (c: RunComparison) => {
    const baseId = c.baseline.runId;
    const totals = c.runs.map((run) => {
      const total = c.totals.find((t) => t.runId === run.id)!;
      const isBase = run.id === baseId;
      const delta = isBase ? "Baseline" : total.status === "ok" ? `${deltaCell(total.delta_ms)} <small>(${percentText(total.delta_pct)})</small>` : esc(totalNote(total));
      return `<tr><th scope="row">${esc(run.label)}${isBase ? ' <span class="pill">BASELINE</span>' : ""}</th><td class="num">${seconds(run.duration_ms)}</td><td>${run.rank === null ? "Not ranked (incomplete)" : `#${run.rank}`}</td><td>${delta}</td></tr>`;
    });
    const header = c.runs.map((run) => `<th scope="col">${esc(run.label)}${run.id === baseId ? " (baseline)" : ""}</th>`).join("");
    const segments = c.segments.map((segment) => {
      const cells = segment.perRun.map((row) => {
        if (row.status === "not-reached") return `<td>${row.split_ms === null ? "Not reached" : `Split at ${seconds(row.split_ms)}; previous split not reached`}</td>`;
        const best = segment.bestRunIds.includes(row.runId) ? ' <span class="pill">★ BEST</span>' : "";
        return `<td><span class="num">${seconds(row.segment_ms!)}</span>${best}${row.runId === baseId ? "" : ` ${deltaCell(row.delta_ms)}`}</td>`;
      });
      return `<tr><th scope="row">${esc(segment.label)}</th>${cells.join("")}<td class="num">${segment.best_ms === null ? "—" : seconds(segment.best_ms)}</td></tr>`;
    });
    const f = c.frankensplit;
    const frank = f.sumOfBest_ms === null
      ? `<p>Sum of best segments: not available, because no run reached ${f.missingSegmentIds.map((id) => esc(c.segments.find((s) => s.id === id)?.label ?? id)).join(", ")}.</p>`
      : `<p>Sum of best segments (frankensplit): <strong>${seconds(f.sumOfBest_ms)}</strong>${f.best_ms === null ? ". No complete run to compare with." : ` against the best complete run, ${esc(runLabel(f.bestRunId!))} at ${seconds(f.best_ms)}: a perfect run could save <strong>${seconds(f.possibleSaving_ms!)}</strong>.`}</p>`;
    const actions = c.actions.map((diff) => {
      const name = (a: { action: string; target: string | null; occurrence: number }) => `${esc(a.action)}${a.target === null ? "" : ` ${esc(a.target)}`} #${a.occurrence}`;
      const rows = [
        ...diff.matched.map((m) => `<tr><th scope="row">${name(m)}</th><td class="num">${seconds(m.run_ms)}</td><td class="num">${seconds(m.baseline_ms)}</td><td>${deltaCell(m.delta_ms, actionWords)}</td></tr>`),
        ...diff.onlyInRun.map((u) => `<tr><th scope="row">${name(u)}</th><td class="num">${seconds(u.t_ms)}</td><td>—</td><td>Only in this run</td></tr>`),
        ...diff.onlyInBaseline.map((u) => `<tr><th scope="row">${name(u)}</th><td>—</td><td class="num">${seconds(u.t_ms)}</td><td>Only in the baseline</td></tr>`),
      ];
      return `<table class="bom"><caption>Action timing: ${esc(runLabel(diff.runId))} against the baseline</caption>
        <thead><tr><th scope="col">Action</th><th scope="col">This run</th><th scope="col">Baseline</th><th scope="col">Δ</th></tr></thead>
        <tbody>${rows.length === 0 ? '<tr><td colspan="4">No actions in either run.</td></tr>' : rows.join("")}</tbody></table>`;
    });
    return `
      <table class="bom"><caption>Total time against the baseline (▼ faster, ▲ slower)</caption>
        <thead><tr><th scope="col">Run</th><th scope="col">Time</th><th scope="col">Rank</th><th scope="col">Δ total</th></tr></thead><tbody>${totals.join("")}</tbody></table>
      ${c.segments.length === 0 ? "<p>No splits to compare yet. Press <kbd>T</kbd> while driving to mark splits.</p>" : `<div class="table-scroll"><table class="bom"><caption>Segments: time from the previous split, and Δ against the baseline</caption>
        <thead><tr><th scope="col">Segment</th>${header}<th scope="col">Best</th></tr></thead><tbody>${segments.join("")}</tbody></table></div>`}
      ${frank}
      ${actions.join("")}`;
  };

  const timelineHtml = (c: RunComparison) => {
    const others = c.runs.filter((run) => run.id !== c.baseline.runId);
    if (others.length === 0) return "<p>Select a second run to see both runs on one timeline.</p>";
    if (timelineRunId === null || !others.some((run) => run.id === timelineRunId)) timelineRunId = others[0]!.id;
    const pair = [runs.find((r) => r.id === c.baseline.runId)!, runs.find((r) => r.id === timelineRunId)!];
    const span = Math.max(...pair.map((run) => run.duration_ms), 1);
    const at = (t: number) => `${((t / span) * PERCENT).toFixed(3)}%`;
    const lanes = pair.map((run, i) => {
      const marks = run.events.flatMap((e) => (e.kind === "action" ? [`<span class="tl-mark" style="left:${at(e.t_ms)}" title="${esc(`${e.action}${e.target ? ` ${e.target}` : ""} at ${seconds(e.t_ms)}`)}">${ACTION_MARK[e.action]}</span>`] : []));
      const splits = run.splits.map((s) => `<span class="tl-split" style="left:${at(s.t_ms)}" title="${esc(`${s.label} at ${seconds(s.t_ms)}`)}">│</span>`);
      return `<div class="tl-lane"><span class="tl-name">${i === 0 ? "Baseline: " : ""}${esc(run.label)}</span><div class="tl-track"><span class="tl-end" style="left:${at(run.duration_ms)}">${run.completed ? "⚑" : "✖"}</span>${splits.join("")}${marks.join("")}</div></div>`;
    });
    const count = (run: RunRecord) => run.events.filter((e) => e.kind === "action").length;
    return `<label class="mode-label">Compare on the timeline <select id="r-timeline">${others.map((run) => `<option value="${esc(run.id)}" ${run.id === timelineRunId ? "selected" : ""}>${esc(run.label)}</option>`).join("")}</select></label>
      <div class="timeline" role="img" aria-label="Timeline from 0 to ${seconds(span)}: baseline ${esc(pair[0]!.label)} with ${count(pair[0]!)} actions and ${esc(pair[1]!.label)} with ${count(pair[1]!)} actions. Exact times are in the action timing table.">${lanes.join("")}</div>
      <p class="muted-note">Key: ${Object.entries(ACTION_MARK).map(([action, mark]) => `<span aria-hidden="true">${mark}</span> ${action}`).join(" · ")} · │ split · ⚑ finish · ✖ stopped (incomplete)</p>`;
  };

  let focusAfter: string | null = null;
  const render = () => {
    const picked = pickBaseline();
    comparison = null;
    let compareBody: string;
    if ("reason" in picked) compareBody = `<p class="helper-card">${esc(picked.reason)}</p>`;
    else {
      const ids = new Set(selected);
      ids.add(picked.run.id);
      comparison = compareRuns(runs.filter((run) => ids.has(run.id)), picked.run.id, mode);
      compareBody = comparisonHtml(comparison);
    }
    root.innerHTML = `
    <header class="app-header builder-header">
      <a class="brand" href="#/">EVO SIMULATOR</a>
      <h1 class="builder-title">Runs</h1>
      <nav aria-label="Pages"><a href="#/play">Play Override</a><a href="#/builder">Builder</a></nav>
    </header>
    <div class="runs-page">
      <div id="r-status" class="visually-hidden" role="status" aria-live="polite">${esc(message)}</div>
      <section aria-labelledby="r-list-heading">
        <h2 id="r-list-heading" tabindex="-1">Saved runs</h2>
        ${broken.length === 0 ? "" : `<div class="error-card" role="alert">${broken.length} saved run${broken.length === 1 ? "" : "s"} could not be loaded: ${broken.map((b) => `${esc(b.id)} (${esc(b.reason)})`).join("; ")}. Delete ${broken.length === 1 ? "it" : "them"} below or restore the data.${broken.map((b) => ` <button type="button" data-delete-broken="${esc(b.id)}">Remove ${esc(b.id)}</button>`).join("")}</div>`}
        ${listHtml()}
      </section>
      ${runs.length === 0 ? "" : `<section aria-labelledby="r-compare-heading">
        <h2 id="r-compare-heading">Comparison</h2>
        <div class="button-row">
          <label class="mode-label">Baseline <select id="r-mode">${(Object.keys(BASELINE_LABEL) as BaselineMode[]).map((m) => `<option value="${m}" ${m === mode ? "selected" : ""}>${BASELINE_LABEL[m]}</option>`).join("")}</select></label>
          ${comparison === null ? "" : `<span>Baseline: <strong>${esc(runLabel(comparison.baseline.runId))}</strong></span>`}
        </div>
        ${compareBody}
        ${comparison === null ? "" : `<h3>Timeline</h3>${timelineHtml(comparison)}
        <h3>Export</h3>
        <div class="button-row"><button type="button" id="r-export-json">Export comparison (JSON)</button><button type="button" id="r-export-csv">Export comparison (CSV)</button></div>`}
      </section>`}
    </div>`;
    if (focusAfter !== null) {
      const target = root.querySelector<HTMLElement>(focusAfter);
      target?.focus();
      if (target instanceof HTMLInputElement && target.type === "text") target.select();
      focusAfter = null;
    }
  };

  const refresh = async (focus: string | null = null) => {
    await load();
    focusAfter = focus;
    render();
  };

  const exportFile = async (kind: "json" | "csv") => {
    if (comparison === null) return;
    const text = kind === "json" ? `${JSON.stringify(comparison, null, 2)}\n` : runComparisonCsv(comparison);
    const suggestedName = `evo-run-comparison.${kind}`;
    try {
      await platform.files.save({ suggestedName, mimeType: kind === "json" ? "application/json" : "text/csv", bytes: textBytes(text) });
      status(`Exported ${suggestedName}.`);
    } catch (error) {
      status(`Export failed (${error instanceof Error ? error.message : "unknown error"}). Try again.`);
    }
  };

  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("button");
    if (button === null) return;
    const data = button.dataset;
    if (data.rename !== undefined) {
      editing = data.rename;
      confirmDelete = null;
      renameError = "";
      focusAfter = "#r-rename-input";
      render();
    } else if (data.cancel !== undefined) {
      const id = editing ?? confirmDelete;
      const wasDelete = confirmDelete !== null;
      editing = null;
      confirmDelete = null;
      focusAfter = id === null ? null : `[data-${wasDelete ? "delete" : "rename"}="${attr(id)}"]`;
      render();
    } else if (data.pin !== undefined) {
      const id = data.pin;
      const unpin = pinned === id;
      void writePinnedBaseline(platform.storage, unpin ? null : id).then(async () => {
        if (!unpin) mode = "pinned";
        status(unpin ? `${runLabel(id)} is no longer the pinned baseline.` : `${runLabel(id)} pinned as the baseline.`);
        await refresh(`[data-pin="${attr(id)}"]`);
      });
    } else if (data.delete !== undefined) {
      confirmDelete = data.delete;
      editing = null;
      focusAfter = "#r-cancel-delete";
      render();
    } else if (data.confirmDelete !== undefined || data.deleteBroken !== undefined) {
      const id = (data.confirmDelete ?? data.deleteBroken)!;
      const label = runLabel(id);
      confirmDelete = null;
      const wasPinned = pinned === id;
      void deleteRun(platform.storage, id).then(async () => {
        selected.delete(id);
        // Deleting the pinned baseline falls back to the fastest complete run, and says so.
        if (wasPinned && mode === "pinned") mode = "fastest";
        status(wasPinned ? `Deleted ${label}, the pinned baseline. Now comparing with the fastest complete run.` : `Deleted ${label}.`);
        await refresh("#r-list-heading");
      });
    } else if (button.id === "r-export-json") void exportFile("json");
    else if (button.id === "r-export-csv") void exportFile("csv");
  });

  root.addEventListener("submit", (event) => {
    const form = event.target as HTMLFormElement;
    const id = form.dataset.renameForm;
    if (id === undefined) return;
    event.preventDefault();
    const run = runs.find((r) => r.id === id);
    if (run === undefined) return;
    const fields = new FormData(form);
    const label = String(fields.get("label") ?? "").trim();
    const teamNumber = String(fields.get("team") ?? "").trim();
    if (label === "") {
      renameError = "Enter a label, for example “Skills attempt 3”.";
      focusAfter = "#r-rename-input";
      render();
      return;
    }
    // Only editable fields change; the id stays the same.
    const { team, ...rest } = run;
    const nextTeam = { ...(team ?? {}), ...(teamNumber === "" ? {} : { number: teamNumber }) };
    if (teamNumber === "") delete (nextTeam as { number?: string }).number;
    const updated: RunRecord = { ...rest, label, ...(Object.keys(nextTeam).length === 0 ? {} : { team: nextTeam }) };
    editing = null;
    renameError = "";
    void saveRun(platform.storage, updated).then(async () => {
      status(`Renamed to ${label}.`);
      await refresh(`[data-rename="${attr(id)}"]`);
    });
  });

  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && (editing !== null || confirmDelete !== null)) {
      event.preventDefault();
      root.querySelector<HTMLButtonElement>("[data-cancel]")?.click();
    }
  });

  root.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === "r-mode") {
      mode = target.value as BaselineMode;
      focusAfter = "#r-mode";
      render();
    } else if (target.id === "r-timeline") {
      timelineRunId = target.value;
      focusAfter = "#r-timeline";
      render();
    } else if (target instanceof HTMLInputElement && target.dataset.select !== undefined) {
      const id = target.dataset.select;
      if (target.checked) selected.add(id);
      else selected.delete(id);
      focusAfter = `[data-select="${attr(id)}"]`;
      render();
    }
  });

  await refresh();
  return {
    get comparison() { return comparison; },
    get runs() { return runs; },
  };
}

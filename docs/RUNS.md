# Runs and the Delta System

The Delta System compares saved runs (autonomous routines, programs, replays,
matches and skills runs) to find the fastest code and the best control timing.
Core code: `packages/core/src/runs/`. Tests with every Δ worked out by hand:
`packages/core/test/runs.test.ts`.

## Run record (`evo-run`, schema version 1)

Schema: [`schemas/run-record.schema.json`](./schemas/run-record.schema.json).
Load stored records with `loadRunRecord`, which migrates (none yet) and checks
what the schema cannot: events sorted by `t_ms`, splits in time order with
unique ids, and every time within `0 … duration_ms`.

| Field | Meaning |
|---|---|
| `id` | Immutable, host-generated. Never shown as a name. |
| `label`, `team.number`, `team.name` | Editable. Renaming never changes `id`. |
| `robot` | `assemblyId`, `assemblyName` and a `hash` of the robot file used. |
| `kind` | `autonomous`, `program`, `replay`, `head-to-head`, `driving-skills`, `coding-skills` or `free`. |
| `createdAt` | ISO 8601 time from the host. Core never reads a clock. |
| `seed` | Seed of the simulation. |
| `duration_ms` | Simulated length of the run. |
| `completed` | The run reached its end condition (match end, program end, finish split). |
| `score` | Optional final `{red, blue}`. |
| `splits` | `[{id, label, t_ms}]`; `id` aligns runs, `label` is editable. `evo.finish` is reserved. |
| `events` | `phase`, `input` (one event per change of value), `action` (`grab`, `release`, `stack`, `toggle`, `intake`, `flipper`, `drive-start`, `drive-stop`, `turn`, with optional `target`), `score` and `fault`. |

## Capture (`recorder.ts`, `#/play`)

`RunRecorder` builds a record from simulated time only (core reads no
clock), so the same inputs give an identical record (tested in
`packages/core/test/runs-capture.test.ts`).

- **Field actions.** `OverrideFieldSim.actions` logs `grab` and `release`
  (target: the bottom object of the held unit), `stack` (target: the Goal) and
  `toggle` (target: the quadrant), each with the step `tick`. Run time is
  `(tick + 1 − startTick) × step`, the end of the step it happened in, using
  the same integer-tick arithmetic as the inputs.
- **Inputs** are thinned: a control is recorded at its first sample and then
  only when its value changes, so replaying the events gives back every
  sample.
- **Scores** are recorded when they change.
- **Splits.** Manual splits from `split()` are numbered `split-1`,
  `split-2`, …, so the n-th split aligns across runs. Automatic splits use
  fixed ids and don't change that numbering:
  - `phase-<phase>`: a match period that starts after 0 ms, for example
    `phase-driver` when Driver Control starts 15 s into Head-to-Head.
  - `first-score`: the first time the run's own Alliance score goes above
    its starting value.
- **Drive actions.** `drive()` derives `drive-start`, `turn` and
  `drive-stop` from the tank-drive commands. A command of 0.05 or less
  counts as stopped. A moving robot is turning when its left and right
  commands differ by more than 0.2.

On the play page (`#/play`) every run is recorded automatically:

- Loading or resetting the field starts a **Practice** (`free`) run. Starting
  a match starts a **Head-to-Head** or **Driving Skills** run.
- Driver Control starting and the first red points add automatic splits.
- **T** marks a split and announces it ("Split 1 at 12.35 s") in the live
  region.
- A match run ends **complete** when the match clock runs out. Its duration
  leaves out the SC1 settling delay, and its score is the final match score.
- **Save run** stores the run through `platform.storage` (one key per run
  plus an index: `apps/web/src/runs/store.ts`). A run saved before the clock
  runs out is saved **incomplete**, and recording stops until the field is
  reset or a match starts.

On the code page (`#/code`) every program run is recorded too
(`FieldRunCapture` in `runs/field-capture.ts`, hooked into the program
worker's step):

- **▶ Start** (in the Playground) records a **Program** run. It is complete when the program
  finishes; Stop or an error makes it incomplete.
- **Run match** records a **Head-to-Head** run. It gets the "Driver Control
  starts" split, ends when the match clock runs out, and stores the final
  match score.
- The run records:
  - controller axes and buttons (changes only)
  - field actions
  - phases
  - the score, sampled at 0 ms, then every 24 steps (0.1 s) and after every
    field action, all in simulated time
- Two runs of the same program give identical records (tested with real
  Python on Pyodide in `apps/web/test/code-capture.test.ts`).
- **Save run** (next to Start, Stop and Run match; enabled when a run ends)
  stores it. **Compare runs** in the top bar opens `#/runs`.

## Runs page (`#/runs`)

`apps/web/src/runs/app.ts`. It is linked from the home page, the play page and the
code page ("Compare runs").

- **Saved runs.** A table of saved runs. Tick the runs to compare. Each run
  has three actions:
  - **Rename:** an inline form for the label and team number. The id never
    changes. The label text is selected so typing replaces it, and Escape
    cancels.
  - **Pin as baseline:** a toggle button with `aria-pressed`.
  - **Delete:** asks first ("This cannot be undone"); Escape or Cancel keeps
    the run. Runs that could not be loaded are listed with the reason and can
    be removed.
- **Baseline.** Fastest complete run, pinned run, or previous run of the same
  kind and robot (relative to the newest selected run). The page opens on the
  pinned run when one is pinned. Deleting the pinned run switches to the
  fastest complete run and announces it. When there is no baseline, the page says why
  and how to get one.
- **Comparison.** Totals (rank, Δ and Δ %), segments (time, Δ and ★ best,
  "Not reached"), the frankensplit, and action timing per run.
  - Every Δ is written in words with an arrow, never colour alone:
    **▼ −0.42 s faster**, **▲ +0.18 s slower**, **= 0.00 s, same**
    (**earlier**/**later** for actions).
  - Deltas are rounded to the 0.01 s shown, so "−0.00 s" never appears.
- **Timeline.** The baseline and one chosen run on one time axis. Actions
  use different shapes (● grab, ○ release, ■ stack, ◆ toggle, …), plus │
  splits, ⚑ finish and ✖ stopped. The timeline is a labelled image; the
  action timing table gives the exact times as text.
- **Export.** The comparison as JSON (`evo-run-comparison.json`) or CSV
  (`evo-run-comparison.csv`), saved through `platform.files.save`.

## Delta maths (`deltas.ts`)

All times are simulated milliseconds. **Δ = run − baseline**: negative is
faster or earlier.

- **Segments.** Each split ends a segment that starts at the previous split
  (or at 0 ms). A completed run adds a final *Finish* segment that ends at
  `duration_ms`. Split ids from all runs are merged into one order: each run
  keeps its own order, and a new id goes right after that run's previous
  split.
- **Not reached.** A run without a split has no time for it: `status:
  "not-reached"` and `null`, never 0. A run that reached a split but skipped
  the one before it has a split time (`split_ms`, cumulative) but no segment
  time.
- **Totals.** `Δt = run.duration − baseline.duration`,
  `Δ% = Δt / baseline.duration × 100`. Only two **complete** runs get a time
  Δ. Otherwise the status says which one is incomplete and both scores are
  given at the shorter run's end time (`scoreAtEqualTime`).
- **Ranking.** Complete runs only, fastest first; ties broken by earlier
  `createdAt`, then `id`. `fastestRun` reports `tied: true` on a tie. An
  incomplete run is never ranked, however short.
- **Best segments and frankensplit.** For each segment, the fastest time any
  run achieved (complete or not, with every holder listed on a tie). The
  frankensplit is Σ best segments, compared with the fastest complete run;
  `possibleSaving_ms = best − Σ best`.
- **Action timing.** The k-th occurrence of each `(action, target)` pair in
  the run is matched to the k-th in the baseline. Unmatched occurrences are
  listed as `onlyInRun` or `onlyInBaseline`.
- **Baselines.** `chooseBaseline` supports the fastest complete run, a pinned
  run, or the previous run (latest earlier `createdAt`) of the same kind and
  robot assembly.

### Worked example (from the tests)

| Run | leave | stack | finish | Complete |
|---|---|---|---|---|
| A | 4000 | 21000 | 60000 | yes |
| B | 4500 | 19000 | 58500 | yes (fastest) |
| C | 3800 | — | — | no (stopped at 30000) |

Against B: A's total Δ = 60000 − 58500 = **+1500 ms (+2.56 %)**. Segments for
A: leave 4000 − 4500 = −500, stack 17000 − 14500 = +2500, finish 39000 −
39500 = −500. C has no total Δ; at 30000 ms C had 1–0 and B 3–0. Best
segments: 3800 (C) + 14500 (B) + 39000 (A) = **57300 ms**, 1200 ms under B.

## Comparison export (`evo-run-comparison`, schema version 1)

`compareRuns(runs, baselineId, mode)` returns a document that matches
[`schemas/run-comparison.schema.json`](./schemas/run-comparison.schema.json).
`runComparisonCsv` writes CSV (RFC 4180 quoting, CRLF line ends) with the
header

```
section,run_id,run_label,baseline_id,item,label,occurrence,run_ms,baseline_ms,delta_ms,status
```

and one `segment` row per run per segment, then one `action` row per matched
or unmatched action. Empty cells mean "not reached" or "not comparable".

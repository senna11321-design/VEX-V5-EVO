# Game engine (V5RC Override)

Headless rules for V5RC Override, manual v2.1 (2026-10-08). Code lives in
`packages/core/src/game/`; data in `packages/core/data/games/override-v2.1.json`
(rule IDs, numbers and links only; no manual text).

## Field frame

Metres, origin at the bottom-left inside corner seen from the audience;
+x to the right, +y away from the audience, +z up. Positions were transcribed
from the Appendix A drawings; each list records its drawing.

## Scoring (`override.ts`)

- `evaluateField(state, "autonomous" | "final")` applies SC2–SC6 to a field
  state given as nesting relations, and explains every Pin Half, Cup and Robot
  with its rule ID.
- `autonomousBonus` (SC7), `autonomousWinPoint` (SC8, standard or
  Worlds-qualifying), and `scoreMatch` for a full Head-to-Head result.

## Match flow (`match.ts`)

`createMatch` / `startMatch` / `stepMatch` run Autonomous 0:15 then Driver
1:45 (Endgame flag for the last 10 s), then the SC1 scoring delay (5 s, or
earlier when everything is at rest). Skills matches run one 1:00 period on
the Skills field (all Goals empty) and score by RSC3 (`scoreSkills`).

## Ranking (`match.ts`)

`rankTeams` totals Win Points, Autonomous Points and Strength of Schedule
Points (glossary) and sorts by T13; the final random draw uses the seeded
PRNG, so results repeat for the same seed.

## Zones (`layout.ts`)

`inMidfield`, `quadrantAt`, `autonomousSide`, and `startingFieldState()` for
the Head-to-Head starting layout.

## Playable field (`field-sim.ts`, web `#/play`)

`OverrideFieldSim` runs the field in Rapier at 240 Hz: walls, Goals, Loaders,
the 73 starting Pins and Cups, and robots built from builder assemblies
(`driveSpecFromAssembly`). `fieldState()` feeds the scoring engine and
`snapshot()` feeds the 3D view. The web page runs the match clock, drives the
red robot from the keyboard or a gamepad (through the platform input port),
and shows the live score with a reason for every point. Simplifications are
listed in `LIMITATIONS.md` ("Playable field"). The field also logs every
grab, release, stack and Toggle action (`actions`), and the page records each
run for the Delta System; see [`RUNS.md`](./RUNS.md).

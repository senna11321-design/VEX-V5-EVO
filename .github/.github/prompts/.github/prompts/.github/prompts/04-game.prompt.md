---
description: Step 4 - data-driven game platform, Override first
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md`.

# PRECONDITION

Ask the user to paste the Scoring and Specific Game Rules sections of the latest English Override game manual, plus any relevant official Q&A needed to implement a rule.

Do not guess rule text or point values.

# TASK

Implement the data-driven game platform.

# IMPLEMENT

- A game-definition format so new games require no engine changes.
- Override: 12-foot by 12-foot field, Cups, Pins, nine Goals, Toggles, Yellow Pins, Midfield, and loaders, only after the relevant official manual sections are available.
- Scoring evaluated only from the physical end-of-match field state:
  - stacked/nested Pins and Cups
  - Toggle colours
  - Yellow Pin ownership
  - Midfield robots
  - autonomous bonus
  - autonomous win point
- Debug view explaining why each object counted or did not count.
- Match flow: autonomous, driver period, timer, penalties, skills mode.
- Two-robot alliances, scripted/AI opponents, replay with free camera, match statistics, and scoring timeline.
- Damage reporting and tournament simulation with round-robin rankings.

# ACCEPTANCE

- Scenario tests cover each implemented scoring rule.
- Manual examples are included only after source text is available.
- Rule IDs are cited in code comments.
- Work is stopped and presented for approval after this step.

---
description: Step 4 - data-driven game platform, Override first
mode: agent
---

# CONTEXT

Follow `.github/copilot-instructions.md`.

# PRECONDITION

Ask the user to paste the Scoring and Specific Game Rules sections of the latest English Override game manual and any relevant official Q&A. Do not guess rule text or points.

# TASK

Implement the data-driven game platform.

# IMPLEMENT

- Add a game-definition format requiring no engine changes for a new game.
- Implement Override only after official rule sections are available.
- Score only from physical end-of-match field state.
- Add a debug view explaining counted and uncounted objects.
- Implement autonomous, driver period, timer, penalties, and skills flow.
- Support two-robot alliances, scripted/AI opponents, replay, statistics, and tournaments.

# ACCEPTANCE

- Scenario tests cover each implemented rule.
- Manual examples are used only when source text is available.
- Rule IDs are cited in code comments.
- Stop and wait for approval after this step.

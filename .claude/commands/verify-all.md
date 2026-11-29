---
description: Audit every completed step against its spec without changing code
argument-hint: "[first step to check, default 0]"
---

# Verify completed steps

Starting at step `$ARGUMENTS` (default 0), for each step marked done or in
progress in `docs/ROADMAP.md`:

1. Read `.claude/commands/step-N.md` and run its audit (Phase A step 2):
   item, status (done / partial / missing / wrong), evidence (file:line), fix.
2. Run `npm run check` once and record failures.
3. Check `docs/LIMITATIONS.md` lists every `// APPROXIMATION:` in the code
   (`grep -rn "APPROXIMATION:"`), and every claim in the docs about libraries,
   VEX facts, or CI runs has a source.

Report one table per step and a prioritised fix list. Do not change files.
STOP and wait for the owner to say which fixes to make.

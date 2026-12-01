# Instructions for GitHub Copilot

The project rules live in [`CLAUDE.md`](../CLAUDE.md) and the step procedures
in [`.claude/commands/`](../.claude/commands/). Follow them exactly; they are
the single source of truth and this file only points to them.

Copilot-specific notes:

- Use the prompt files in `.github/prompts/`; each one runs the matching
  `.claude/commands/step-N.md` procedure.
- Do not add rules here or in the prompt files: `npm run check` fails if
  these files contain more than pointers (`tools/check-instructions.ts`).

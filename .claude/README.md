# Using these Claude Code prompts

Copy `CLAUDE.md` and the `.claude/` folder into the root of the VEX-V5-EVO repo
and commit them. Then, in Claude Code inside the repo:

| Command | What it does |
|---|---|
| `/verify-all` | Audits every finished step against the spec. Changes nothing. |
| `/step-N` | Audits step N and proposes a design, then stops for your approval. |
| `/step-N approved` | Implements the approved design on a branch, opens a PR, waits for 3-OS CI. |
| `/step-N approved <changes>` | Same, with your amendments to the design. |
| `/step-N verify` | Audits step N and runs `npm run check`. Changes nothing. |

Typical loop: `/step-1` → read the proposal → `/step-1 approved` → review the
PR → merge → `/step-2`.

Steps 3 and 4 will ask you to paste official V5RC Game Manual sections. Step 5
will ask you to run hardware tests with a V5 controller on each OS.

The old `.github/prompts/` and `.github/copilot-instructions.md` are for
GitHub Copilot. Keep them only if you also use Copilot; `CLAUDE.md` replaces
them for Claude Code.

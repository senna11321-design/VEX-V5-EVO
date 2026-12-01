# ADR 0006: Program editor

- **Status:** accepted (design approved by the owner, `python-editor-proposal.md` section 6, 2026-11-30).
- **Date:** 2026-12-01

## Context

The `#/code` page needs a Python editor with highlighting, line selection for
errors, autosave, and full keyboard access. A plain textarea traps Tab or
loses indentation, and has no highlighting.

## Decision

- **CodeMirror 6:** `codemirror` 6.0.2 with `@codemirror/lang-python` 6.2.1,
  plus `@codemirror/view` 6.44.2, `@codemirror/commands` 6.11.2 and
  `@codemirror/language` 6.13.1 as direct dependencies (for `indentWithTab`,
  the four-space indent unit and the content attributes). All are MIT
  and pinned. Versions and licences were checked with `npm view` on 2026-12-01.
- **Tab** indents. **Esc then Tab** (or Shift-Tab) moves focus out of the editor:
  CodeMirror's built-in "tab-focus mode" turns on for two seconds after
  Escape (`@codemirror/view`). The page shows this hint next to the editor.
- **Screen readers:** the editable content has `aria-label="Python program"`
  and `aria-describedby` pointing at the keyboard hint. Axe runs on the page.
- **Loading:** the editor loads only with the code page (dynamic import).

## Consequences

- About 400 kB more JavaScript for the code page, which is already lazy.
- Editor behaviour such as search, brackets and history comes from CodeMirror's `basicSetup`.

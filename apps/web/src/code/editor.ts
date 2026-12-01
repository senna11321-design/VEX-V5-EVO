import { python } from "@codemirror/lang-python";
import { indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { EditorView, keymap } from "@codemirror/view";
import { basicSetup } from "codemirror";

/**
 * The program editor: CodeMirror 6 (MIT; ADR 0006) with Python highlighting.
 * Tab indents; Esc then Tab (or Shift-Tab) moves focus out, which CodeMirror
 * provides as "tab-focus mode" for two seconds after Escape, so keyboard
 * users are never trapped.
 */
export interface CodeEditor {
  get(): string;
  set(text: string): void;
  /** Selects a 1-based line and scrolls it into view (error highlighting). */
  selectLine(line: number): void;
  focus(): void;
  destroy(): void;
}

export function createEditor(parent: HTMLElement, doc: string, options: { readonly label: string; readonly describedBy: string; readonly onChange: (text: string) => void }): CodeEditor {
  const view = new EditorView({
    parent,
    doc,
    extensions: [
      basicSetup,
      keymap.of([indentWithTab]),
      // Four spaces per level, as in PEP 8 and the starter program.
      indentUnit.of("    "),
      python(),
      EditorView.contentAttributes.of({ "aria-label": options.label, "aria-describedby": options.describedBy }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) options.onChange(update.state.doc.toString());
      }),
    ],
  });
  return {
    get: () => view.state.doc.toString(),
    set: (text) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }),
    selectLine: (line) => {
      const n = Math.max(1, Math.min(view.state.doc.lines, line));
      const l = view.state.doc.line(n);
      view.dispatch({ selection: { anchor: l.from, head: l.to }, scrollIntoView: true });
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}

/**
 * Replaces the program's top-level `def <name>():` block with `replacement`,
 * or appends it before `competition = Competition(...)` (or at the end) when
 * there is none.
 */
export function replaceFunction(source: string, name: string, replacement: string): string {
  const lines = source.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^def ${name}\\s*\\(`).test(l));
  const block = replacement.trimEnd().split("\n");
  if (start >= 0) {
    let end = start + 1;
    // The block runs until the next non-blank line that is not indented.
    while (end < lines.length && (lines[end]!.trim() === "" || /^\s/.test(lines[end]!))) end += 1;
    // Keep the blank lines that separated it from what follows.
    let keep = end;
    while (keep > start + 1 && lines[keep - 1]!.trim() === "") keep -= 1;
    return [...lines.slice(0, start), ...block, ...lines.slice(keep)].join("\n");
  }
  const comp = lines.findIndex((l) => /^\w+\s*=\s*Competition\(/.test(l));
  if (comp >= 0) return [...lines.slice(0, comp), ...block, "", "", ...lines.slice(comp)].join("\n");
  return `${source.trimEnd()}\n\n\n${block.join("\n")}\n`;
}

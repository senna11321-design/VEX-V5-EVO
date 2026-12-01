/**
 * Export check for the V5 Brain's MicroPython (Step 5 part C3).
 *
 * VEX states that the V5 Brain runs MicroPython 1.13, based on Python 3.4,
 * and lists its built-in modules:
 * https://api.vex.com/v5/home/python/Micropython_libraries.html (read 2026-11-30).
 * EVO runs CPython 3.14 (ADR 0005), so a program can use things the Brain
 * lacks. This check flags:
 * - errors: imports outside that list (plus `vex`), which the Brain cannot load;
 * - warnings: syntax newer than Python 3.4 (f-strings, `:=`, `match`,
 *   variable annotations), which may not run there.
 * It reads the source text only (no Python needed) and ignores strings and
 * comments. Passing it does not mean the program was verified on a robot.
 */

/** Modules VEX lists for MicroPython 1.13 on the V5 Brain, plus the `vex` API itself. */
export const MICROPYTHON_MODULES: readonly string[] = ["vex", "uasyncio", "uarray", "ubinascii", "ucollections", "uio", "ujson", "urandom", "ure", "uselect", "ustruct", "utime", "math", "cmath", "sys", "gc"];

/** CPython module → the listed MicroPython module with the same role. */
const MICRO_NAMES: Readonly<Record<string, string>> = { asyncio: "uasyncio", array: "uarray", binascii: "ubinascii", collections: "ucollections", io: "uio", json: "ujson", random: "urandom", re: "ure", select: "uselect", struct: "ustruct", time: "utime" };

export interface CheckIssue {
  readonly severity: "error" | "warning";
  /** 1-based line. */
  readonly line: number;
  readonly message: string;
}

/**
 * Replaces the contents of strings and comments with spaces (keeping line
 * breaks and quotes), and reports the lines where an f-string starts.
 */
export function maskSource(source: string): { readonly code: string; readonly fStringLines: readonly number[] } {
  let out = "";
  const fLines: number[] = [];
  let line = 1;
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "#") {
      while (i < source.length && source[i] !== "\n") { out += " "; i += 1; }
      continue;
    }
    const prefix = /^[rRbBuUfF]{0,2}$/;
    if (ch === "'" || ch === '"') {
      // String prefix letters just before the quote.
      let p = out.length;
      while (p > 0 && /[A-Za-z]/.test(out[p - 1]!)) p -= 1;
      const letters = out.slice(p);
      const isPrefix = prefix.test(letters) && (p === 0 || !/[\w]/.test(out[p - 1]!));
      if (isPrefix && /[fF]/.test(letters)) fLines.push(line);
      const triple = source.startsWith(ch.repeat(3), i);
      const quote = triple ? ch.repeat(3) : ch;
      out += quote;
      i += quote.length;
      while (i < source.length && !source.startsWith(quote, i)) {
        if (source[i] === "\\" && i + 1 < source.length) {
          out += "  ";
          if (source[i + 1] === "\n") { out = out.slice(0, -1) + "\n"; line += 1; }
          i += 2;
          continue;
        }
        if (source[i] === "\n") {
          line += 1;
          out += "\n";
          i += 1;
          if (!triple) break;
          continue;
        }
        out += " ";
        i += 1;
      }
      if (source.startsWith(quote, i)) { out += quote; i += quote.length; }
      continue;
    }
    if (ch === "\n") line += 1;
    out += ch;
    i += 1;
  }
  return { code: out, fStringLines: fLines };
}

/** Problems for running `source` on the V5 Brain's MicroPython, by line. */
export function checkMicroPython(source: string): CheckIssue[] {
  const { code, fStringLines } = maskSource(source);
  const issues: CheckIssue[] = [];
  const base = "VEX says the Brain runs MicroPython 1.13, based on Python 3.4";
  code.split("\n").forEach((text, index) => {
    const line = index + 1;
    const modules: string[] = [];
    const from = /^\s*from\s+([\w.]+)\s+import\b/.exec(text);
    if (from !== null) modules.push(from[1]!);
    const imp = /^\s*import\s+(.+)$/.exec(text);
    if (imp !== null) for (const part of imp[1]!.split(",")) modules.push(part.trim().split(/\s+/)[0]!);
    for (const name of modules) {
      const root = name.split(".")[0]!;
      if (root === "" || root.startsWith(".") || MICROPYTHON_MODULES.includes(root)) continue;
      const alt = MICRO_NAMES[root];
      issues.push({ severity: "error", line, message: `"${root}" is not in the MicroPython modules VEX lists for the V5 Brain${alt === undefined ? "" : `; use "${alt}" instead`}.` });
    }
    if (/:=/.test(text)) issues.push({ severity: "warning", line, message: `":=" needs Python 3.8; ${base}.` });
    if (/^\s*match\s+[^=]+:\s*$/.test(text)) issues.push({ severity: "warning", line, message: `"match" needs Python 3.10; ${base}.` });
    if (/^\s*[A-Za-z_][\w.]*\s*:\s*[A-Za-z_][\w.[\], ]*(=.*)?$/.test(text) && !/^\s*(else|try|finally|lambda|class|def|if|elif|while|for|with|except)\b/.test(text)) {
      issues.push({ severity: "warning", line, message: `Variable annotations need Python 3.6; ${base}.` });
    }
  });
  for (const line of new Set(fStringLines)) issues.push({ severity: "warning", line, message: `f-strings need Python 3.6; ${base}. Use "...".format(...) instead.` });
  return issues.sort((a, b) => a.line - b.line || (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
}

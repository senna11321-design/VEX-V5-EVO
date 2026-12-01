import type { V5Bridge } from "@evo/core";
import type { PyodideInterface } from "pyodide";
import vexSource from "./vex.py?raw";

/**
 * Runs V5 Python programs on Pyodide (ADR 0005) against a `V5Bridge`.
 * Works in a Web Worker and in Node (tests). Stop and the end of a match
 * period interrupt Python through Pyodide's interrupt buffer, which raises
 * KeyboardInterrupt inside the program.
 */

export interface ProgramError {
  readonly message: string;
  /** 1-based line in the program, when Python reports one. */
  readonly line?: number;
}

export type ProgramResult =
  | { readonly status: "finished" }
  | { readonly status: "stopped" }
  | { readonly status: "error"; readonly error: ProgramError };

/** Why the interrupt buffer was set. */
export type InterruptReason = "stop" | "period-end";

export interface RunOptions {
  /** "match": run `autonomous` until the Autonomous Period ends, then `driver_control`. */
  readonly mode: "free" | "match";
  /** Reads (and clears) the pending interrupt reason. */
  readonly takeInterrupt: () => InterruptReason | null;
}

const SIGINT = 2;

export class PythonRuntime {
  private constructor(private readonly py: PyodideInterface, readonly interruptBuffer: Uint8Array) {}

  /** `buffer`: a shared one-byte interrupt buffer, so another thread can press Stop. */
  static async create(load: () => Promise<PyodideInterface>, buffer = new Uint8Array(new SharedArrayBuffer(1))): Promise<PythonRuntime> {
    const py = await load();
    py.setInterruptBuffer(buffer);
    return new PythonRuntime(py, buffer);
  }

  /** Requests an interrupt (the program raises KeyboardInterrupt at its next check). */
  interrupt(): void {
    this.interruptBuffer[0] = SIGINT;
  }

  /** Raises KeyboardInterrupt in Python if an interrupt is pending (called from bridge calls). */
  checkInterrupt(): void {
    this.py.checkInterrupt();
  }

  async run(code: string, bridge: V5Bridge, options: RunOptions): Promise<ProgramResult> {
    const py = this.py;
    this.interruptBuffer[0] = 0;
    const api: Record<string, unknown> = {};
    for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(bridge))) {
      if (name === "constructor") continue;
      const member = (bridge as unknown as Record<string, unknown>)[name];
      if (typeof member === "function") api[name] = (member as (...args: unknown[]) => unknown).bind(bridge);
    }
    py.registerJsModule("_evo", api);
    py.FS.writeFile("/home/pyodide/vex.py", vexSource);
    py.runPython("import sys, importlib\nsys.modules.pop('vex', None)\nsys.modules.pop('_evo', None)\nimportlib.invalidate_caches()");
    const globals = py.toPy({ __name__: "__main__" });
    // Call vex._competition[index] (0 = driver_control, 1 = autonomous) from Python.
    const call = (index: 0 | 1) => py.runPython(`import vex\nvex._competition[${index}]()`, { globals });
    type Outcome = ProgramResult | "period-end" | "exit";
    const stage = async (body: () => void): Promise<Outcome> => {
      try {
        body();
        return { status: "finished" };
      } catch (error) {
        const reason = options.takeInterrupt();
        this.interruptBuffer[0] = 0;
        if (reason === "period-end") return "period-end";
        if (reason === "stop" || isKeyboardInterrupt(error)) return { status: "stopped" };
        // brain.program_stop() ends the whole program, callbacks included.
        if (isSystemExit(error)) return "exit";
        return { status: "error", error: toProgramError(error) };
      }
    };
    const finished: ProgramResult = { status: "finished" };
    // Idle in 20 ms waits, running callbacks, until Stop or the end of the match period.
    const idle = () => stage(() => py.runPython("import vex\nwhile True:\n    vex.wait(20)", { globals }));
    // A program that registered callbacks keeps running after its last line (as on a V5 Brain).
    const afterLastLine = async (): Promise<ProgramResult> => {
      if (!(py.runPython("import vex\nvex._has_handlers()", { globals }) as boolean)) return finished;
      const out = await idle();
      return typeof out === "string" ? finished : out;
    };
    try {
      const top = await stage(() => py.runPython(code, { globals, filename: "program.py" }));
      if (top === "exit") return finished;
      if (top !== "period-end" && top.status !== "finished") return top;
      if (!bridge.competition) return top === "period-end" ? finished : afterLastLine();
      if (options.mode === "match") {
        const auto = await stage(() => call(1));
        if (auto === "exit") return finished;
        if (auto !== "period-end" && auto.status !== "finished") return auto;
        if (auto !== "period-end") {
          // Autonomous returned early: idle until the period ends.
          const rest = await idle();
          if (rest === "exit") return finished;
          if (rest !== "period-end") return rest;
        }
      }
      const driver = await stage(() => call(0));
      if (typeof driver === "string") return finished;
      return driver.status === "finished" ? afterLastLine() : driver;
    } finally {
      globals.destroy();
    }
  }
}

function isKeyboardInterrupt(error: unknown): boolean {
  return error instanceof Error && /KeyboardInterrupt/.test(error.message);
}

function isSystemExit(error: unknown): boolean {
  return error instanceof Error && /SystemExit/.test(error.message);
}

/** Last traceback line plus the line number in program.py, in plain words. */
export function toProgramError(error: unknown): ProgramError {
  const text = error instanceof Error ? error.message : String(error);
  const lines = text.trim().split("\n");
  const lineMatch = [...text.matchAll(/File "program\.py", line (\d+)/g)].pop();
  const message = lines[lines.length - 1] ?? text;
  return lineMatch === undefined ? { message } : { message, line: Number(lineMatch[1]) };
}

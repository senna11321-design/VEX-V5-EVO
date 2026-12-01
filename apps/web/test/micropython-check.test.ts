import { driveSpecFromAssembly, sampleRobot } from "@evo/core";
import { describe, expect, it } from "vitest";
import { defaultPorts, starterProgram } from "../src/code/app.js";
import { checkMicroPython, maskSource } from "../src/code/micropython-check.js";

describe("MicroPython export check", () => {
  it("passes the starter program", () => {
    const spec = driveSpecFromAssembly(sampleRobot());
    expect(checkMicroPython(starterProgram(spec, defaultPorts(spec), { inertial: 9, threeWire: { a: { kind: "bumper" } } }))).toEqual([]);
  });

  it("accepts the modules VEX lists and flags the rest with a MicroPython alternative", () => {
    const issues = checkMicroPython([
      "from vex import *",
      "import math, utime",
      "import time",
      "import random as r",
      "from collections import deque",
      "import numpy",
      "import sys, gc, urandom",
    ].join("\n"));
    expect(issues).toEqual([
      { severity: "error", line: 3, message: '"time" is not in the MicroPython modules VEX lists for the V5 Brain; use "utime" instead.' },
      { severity: "error", line: 4, message: '"random" is not in the MicroPython modules VEX lists for the V5 Brain; use "urandom" instead.' },
      { severity: "error", line: 5, message: '"collections" is not in the MicroPython modules VEX lists for the V5 Brain; use "ucollections" instead.' },
      { severity: "error", line: 6, message: '"numpy" is not in the MicroPython modules VEX lists for the V5 Brain.' },
    ]);
  });

  it("warns about syntax newer than Python 3.4, but not inside strings or comments", () => {
    const issues = checkMicroPython([
      "x = 3",
      'print(f"x is {x}")',
      "if (n := x) > 2:",
      "    pass",
      "match x:",
      "    case 3:",
      "        pass",
      "speed: int = 50",
      '# import numpy, f"no", := in a comment',
      's = "import time := f\'no\'"',
      "def f(a: int) -> int:",
      "    return a",
      'print("{} done".format(x))',
    ].join("\n"));
    expect(issues.map((i) => [i.line, i.severity, i.message.split(";")[0]])).toEqual([
      [2, "warning", "f-strings need Python 3.6"],
      [3, "warning", '":=" needs Python 3.8'],
      [5, "warning", '"match" needs Python 3.10'],
      [8, "warning", "Variable annotations need Python 3.6"],
    ]);
  });

  it("masks triple-quoted strings across lines and keeps line numbers", () => {
    const { code, fStringLines } = maskSource('a = """\nimport os\n"""\nb = rf"{a}"\n');
    expect(code.split("\n")).toHaveLength(5);
    expect(code).not.toContain("import os");
    expect(fStringLines).toEqual([4]);
  });
});

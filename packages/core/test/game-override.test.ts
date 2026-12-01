import { describe, expect, it } from "vitest";
import {
  autonomousBonus,
  autonomousSide,
  autonomousWinPoint,
  createMatch,
  evaluateField,
  inMidfield,
  overrideGame,
  quadrantAt,
  rankTeams,
  scoreMatch,
  scoreSkills,
  startingFieldState,
  startMatch,
  stepMatch,
  timeRemaining_s,
  type CupState,
  type FieldState,
  type HalfColor,
  type MatchState,
  type Nesting,
  type PinState,
  type QuadrantId,
  type RobotEndState,
  type ToggleSetting,
} from "../src/index.js";

const IN = 0.0254;
const neutralToggles: Record<QuadrantId, ToggleSetting> = { red1: "neutral", red2: "neutral", blue1: "neutral", blue2: "neutral" };

/**
 * A stack in `goal`: Pin i's lower half sits in the Goal (i = 0) or in the
 * opaque upper half of Cup i−1 (hidden); its upper half sits in the clear
 * lower half of Cup i (visible). So exactly the upper colour of every Pin is
 * visible. `tops` lists those upper colours.
 */
function stack(goal: string, tops: readonly HalfColor[], prefix: string) {
  const pins: PinState[] = [];
  const cups: CupState[] = [];
  const nestings: Nesting[] = [];
  tops.forEach((top, i) => {
    const id = `${prefix}.pin${i}`;
    pins.push({ id, halves: ["yellow", top] });
    nestings.push({ pin: id, half: 0, container: i === 0 ? { goal } : { cup: `${prefix}.cup${i - 1}`, half: 1 } });
    if (i < tops.length - 1) {
      cups.push({ id: `${prefix}.cup${i}`, opaqueHalf: 1 });
      nestings.push({ pin: id, half: 1, container: { cup: `${prefix}.cup${i}`, half: 0 } });
    }
  });
  return { pins, cups, nestings };
}

function field(parts: ReturnType<typeof stack>[], toggles: Partial<Record<QuadrantId, ToggleSetting>> = {}, robots: RobotEndState[] = []): FieldState {
  return {
    pins: parts.flatMap((p) => p.pins),
    cups: parts.flatMap((p) => p.cups),
    nestings: parts.flatMap((p) => p.nestings),
    toggles: { ...neutralToggles, ...toggles },
    robots,
  };
}

describe("SC2–SC5 scoring (manual examples)", () => {
  // SC5 table: 3 red, 1 blue and 3 yellow visible halves in one Quadrant.
  const quadrantStacks = [stack("goal.red1.neutral", ["red", "red", "blue", "yellow"], "a"), stack("goal.red1.alliance", ["red", "yellow", "yellow"], "b")];

  it.each([
    ["neutral", 15, 5],
    ["blue", 15, 35],
    ["red", 45, 5],
  ] as const)("SC5 table: Toggle %s gives red %i / blue %i", (toggle, red, blue) => {
    const result = evaluateField(field(quadrantStacks, { red1: toggle }), "final");
    expect([result.red, result.blue]).toEqual([red, blue]);
  });

  it("SC2/SC3: every Pin in a Goal stack is Placed and only visible halves score", () => {
    const result = evaluateField(field(quadrantStacks, { red1: "red" }), "final");
    expect(result.placedPins).toHaveLength(7);
    expect(result.placedCups).toHaveLength(5);
    // Each Pin's lower (yellow) half is in the Goal or an opaque Cup half.
    expect(result.explanations.filter((e) => e.status === "hidden")).toHaveLength(7);
  });

  it("Figure SC2-2: a Pin in a Cup half that already holds a Pin Half is not Placed", () => {
    const base = stack("goal.red2.alliance", ["red"], "c");
    const over: ReturnType<typeof stack> = {
      pins: [...base.pins, { id: "c.top1", halves: ["red", "red"] }, { id: "c.top2", halves: ["blue", "blue"] }],
      cups: [{ id: "c.cup", opaqueHalf: 0 }],
      nestings: [
        ...base.nestings,
        { pin: "c.pin0", half: 1, container: { cup: "c.cup", half: 0 } },
        { pin: "c.top1", half: 0, container: { cup: "c.cup", half: 1 } },
        { pin: "c.top2", half: 0, container: { cup: "c.cup", half: 1 } },
      ],
    };
    const result = evaluateField(field([over]), "final");
    expect(result.placedPins).toEqual(["c.pin0"]);
    expect(result.explanations.find((e) => e.objectId === "c.top1")).toMatchObject({ status: "not-placed", ruleId: "SC2" });
  });

  it("SC2: a Pin standing in a Cup on the floor is not Placed", () => {
    const loose: ReturnType<typeof stack> = { pins: [{ id: "p", halves: ["red", "red"] }], cups: [{ id: "c", opaqueHalf: 0 }], nestings: [{ pin: "p", half: 0, container: { cup: "c", half: 1 } }] };
    expect(evaluateField(field([loose]), "final").placedPins).toEqual([]);
  });

  it("SC5/SC6/SC7: Midfield yellow goes to the Alliance with more Robots there, but not in Autonomous", () => {
    const robots: RobotEndState[] = [
      { id: "r1", alliance: "red", inMidfield: true, contactingPerimeter: false },
      { id: "r2", alliance: "red", inMidfield: true, contactingPerimeter: false },
      { id: "b1", alliance: "blue", inMidfield: true, contactingPerimeter: false },
      { id: "b2", alliance: "blue", inMidfield: false, contactingPerimeter: false },
    ];
    const state = field([stack("goal.midfield", ["yellow"], "m")], {}, robots);
    // Final: one visible yellow half (10) to red, plus 8 per Robot in the Midfield.
    expect(evaluateField(state, "final")).toMatchObject({ red: 10 + 2 * 8, blue: 8 });
    expect(evaluateField(state, "autonomous")).toMatchObject({ red: 0, blue: 0 });
    // Equal Robots: not Owned.
    const tied = field([stack("goal.midfield", ["yellow"], "m")], {}, robots.map((r) => ({ ...r, inMidfield: r.id === "r1" || r.id === "b1" })));
    expect(evaluateField(tied, "final")).toMatchObject({ red: 8, blue: 8 });
  });

  it("starts the Match at 0–0 with the five Goal Pins Placed but not scoring", () => {
    const start = startingFieldState();
    const result = evaluateField(start, "final");
    expect([result.red, result.blue]).toEqual([0, 0]);
    expect([...result.placedPins].sort()).toEqual(["pin.goal.blue1.neutral", "pin.goal.blue2.neutral", "pin.goal.midfield", "pin.goal.red1.neutral", "pin.goal.red2.neutral"]);
  });
});

describe("SC7 Autonomous Bonus and SC8 Autonomous Win Point", () => {
  const empty = evaluateField(field([]), "autonomous");

  it("gives 6 each on a 0–0 tie, 12 to the leader, and follows Violations", () => {
    expect(autonomousBonus(empty, []).bonus).toEqual({ red: 6, blue: 6 });
    const redLead = evaluateField(field([stack("goal.red1.alliance", ["red"], "x")]), "autonomous");
    expect(autonomousBonus(redLead, []).bonus).toEqual({ red: 12, blue: 0 });
    expect(autonomousBonus(redLead, [{ alliance: "red", period: "autonomous", severity: "minor", ruleId: "SG7" }]).bonus).toEqual({ red: 0, blue: 12 });
    expect(autonomousBonus(redLead, [
      { alliance: "red", period: "autonomous", severity: "minor", ruleId: "SG7" },
      { alliance: "blue", period: "autonomous", severity: "minor", ruleId: "SG7" },
    ]).bonus).toEqual({ red: 0, blue: 0 });
    expect(autonomousBonus(redLead, [{ alliance: "red", period: "driver", severity: "minor", ruleId: "SG6" }]).bonus).toEqual({ red: 12, blue: 0 });
  });

  // Six red halves in two red-side Goals: 3 + 3.
  const awpField = field([stack("goal.red1.alliance", ["red", "red", "red"], "g1"), stack("goal.red2.alliance", ["red", "red", "red"], "g2")]);

  it("awards the standard AWP for 6 halves in 2 Goals, and not the Worlds-qualifying one (7 in 3)", () => {
    const auto = evaluateField(awpField, "autonomous");
    expect(autonomousWinPoint("red", auto, awpField, []).awarded).toBe(true);
    expect(autonomousWinPoint("red", auto, awpField, [], "worldsQualifying").awarded).toBe(false);
    expect(autonomousWinPoint("blue", auto, awpField, []).awarded).toBe(false);
  });

  it("excludes halves in opposing Quadrants and fails on perimeter contact or a Violation", () => {
    const across = field([stack("goal.red1.alliance", ["red", "red", "red"], "g1"), stack("goal.blue1.neutral", ["red", "red", "red"], "g2")]);
    expect(autonomousWinPoint("red", evaluateField(across, "autonomous"), across, []).awarded).toBe(false);
    const touching = { ...awpField, robots: [{ id: "r", alliance: "red" as const, inMidfield: false, contactingPerimeter: true }] };
    expect(autonomousWinPoint("red", evaluateField(touching, "autonomous"), touching, []).reasons).toContain("A Robot is touching the Field Perimeter.");
    expect(autonomousWinPoint("red", evaluateField(awpField, "autonomous"), awpField, [{ alliance: "red", period: "autonomous", severity: "minor", ruleId: "SG7" }]).awarded).toBe(false);
  });

  it("scores a whole Match: final field plus bonus", () => {
    const final = field([stack("goal.red1.alliance", ["red", "red", "red"], "g1"), stack("goal.red2.alliance", ["red", "red", "red"], "g2")], { red1: "red" });
    const score = scoreMatch(awpField, final);
    // 6 red halves × 5 = 30, plus the 12-point bonus for leading Autonomous 30–0.
    expect(score).toMatchObject({ red: 42, blue: 0, winner: "red", awp: { red: true, blue: false } });
  });
});

describe("match flow (glossary Match table, Endgame, SC1)", () => {
  const run = (state: MatchState, seconds: number, atRest = false) => {
    let s = state;
    const events = [];
    for (let i = 0; i < Math.round(seconds * 240); i += 1) {
      const step = stepMatch(s, 1 / 240, atRest);
      s = step.state;
      events.push(...step.events);
    }
    return { state: s, events };
  };

  it("runs 0:15 Autonomous, then 1:45 Driver with the Endgame in the last 10 s, then the 5 s scoring delay", () => {
    let match = startMatch(createMatch("headToHead"));
    expect(match.phase).toBe("autonomous");
    expect(timeRemaining_s(match)).toBe(15);
    let r = run(match, 15);
    expect(r.state.phase).toBe("driver");
    r = run(r.state, 94.9);
    expect(r.state.endgame).toBe(false);
    r = run(r.state, 0.2);
    expect(r.state.endgame).toBe(true);
    expect(r.events.some((e) => e.kind === "endgame")).toBe(true);
    r = run(r.state, 9.9);
    expect(r.state.phase).toBe("scoring");
    match = run(r.state, 5).state;
    expect(match.phase).toBe("ended");
  });

  it("ends the scoring delay early when everything is at rest (SC1)", () => {
    const scoring: MatchState = { type: "headToHead", phase: "scoring", phaseTime_s: 0, endgame: false };
    expect(stepMatch(scoring, 1 / 240, true).state.phase).toBe("ended");
  });

  it("runs Skills as one 1:00 period", () => {
    const coding = startMatch(createMatch("autonomousCodingSkills"));
    expect([coding.phase, timeRemaining_s(coding)]).toEqual(["autonomous", 60]);
    expect(run(coding, 60).state.phase).toBe("scoring");
    const driving = startMatch(createMatch("drivingSkills"));
    expect([driving.phase, timeRemaining_s(driving)]).toEqual(["driver", 60]);
  });
});

describe("ranking (WP, AP, SP; T13)", () => {
  it("ranks by average WP, then AP, then SP", () => {
    const win = scoreMatch(field([]), field([stack("goal.red1.alliance", ["red"], "w")], {}, []));
    // Red 5 + 6 tie bonus = 11; blue 6. Red wins, AP 5 each (auto tie), SP 6 (losing score).
    const results = [{ red: ["1A", "2A"], blue: ["3A", "4A"], score: win }];
    const table = rankTeams(results);
    expect(table.slice(0, 2).map((t) => t.team).sort()).toEqual(["1A", "2A"]);
    expect(table.find((t) => t.team === "1A")).toMatchObject({ winPoints: 2, autonomousPoints: 5, strengthOfSchedule: 6 });
    expect(table.find((t) => t.team === "3A")).toMatchObject({ winPoints: 0, autonomousPoints: 5, strengthOfSchedule: 6 });
  });

  it("gives a Disqualified team nothing and breaks a full tie with the seeded draw (repeatable)", () => {
    const tie = scoreMatch(field([]), field([]));
    const results = [{ red: ["1A", "2A"], blue: ["3A", "4A"], score: tie, disqualified: ["2A"] }];
    const table = rankTeams(results, 42);
    expect(table.find((t) => t.team === "2A")).toMatchObject({ winPoints: 0, autonomousPoints: 0, strengthOfSchedule: 0 });
    expect(rankTeams(results, 42).map((t) => t.team)).toEqual(table.map((t) => t.team));
  });
});

describe("field data and zones", () => {
  it("stores Appendix A positions in metres (inches × 0.0254)", () => {
    const goal = overrideGame.field.goals.find((g) => g.id === "goal.midfield")!;
    expect(goal.x_m).toBeCloseTo(70.2 * IN, 6);
    expect(overrideGame.field.goals).toHaveLength(9);
    const pins = overrideGame.startingLayout.objects.filter((o) => o.type === "pin");
    // 37 Pins start on the field; 63 in total with 2 Preloads and 11 Match Loads per Alliance (Field Overview).
    const perAlliance = overrideGame.matchLoads.perAlliance;
    expect(pins.length + 2 * (perAlliance.alliancePins + perAlliance.yellowPins + overrideGame.matchLoads.preloadsPerAlliance)).toBe(63);
    // 36 Cups on the field (24 opaque up, 12 clear up) plus 20 Match Loads = 56.
    expect(overrideGame.startingLayout.objects.filter((o) => o.type === "cup").length + 2 * perAlliance.cups).toBe(56);
  });

  it("classifies the Midfield, Quadrants and Autonomous Line sides", () => {
    expect(inMidfield(70.2 * IN, 70.2 * IN)).toBe(true);
    // The diamond vertex is on the tape centreline, so outside the inner edge.
    expect(inMidfield(46.66 * IN, 70.2 * IN)).toBe(false);
    expect(quadrantAt(10 * IN, 70 * IN)).toBe("red1");
    expect(quadrantAt(70 * IN, 10 * IN)).toBe("red2");
    expect(quadrantAt(130 * IN, 70 * IN)).toBe("blue1");
    expect(quadrantAt(70 * IN, 130 * IN)).toBe("blue2");
    expect(autonomousSide(20 * IN, 20 * IN)).toBe("red");
    expect(autonomousSide(120 * IN, 120 * IN)).toBe("blue");
    expect(autonomousSide(70.2 * IN, 70.2 * IN)).toBe("line");
    // Every red Goal is on the red side of the Autonomous Line, every blue Goal on the blue side.
    for (const goal of overrideGame.field.goals.filter((g) => g.kind.startsWith("alliance"))) {
      expect(autonomousSide(goal.x_m, goal.y_m)).toBe(goal.kind.endsWith("red") ? "red" : "blue");
    }
  });
});

describe("Robot Skills scoring (RSC3)", () => {
  const robot = (inMid: boolean): RobotEndState => ({ id: "r", alliance: "red", inMidfield: inMid, contactingPerimeter: false });

  it("RSC3a: red and blue halves score 5 only in their own colour's Quadrant or the Midfield", () => {
    // One visible top half per stack: red in a red Goal (5), blue in a red Goal (0), blue in a blue Goal (5), red and blue in the Midfield (10).
    const state = field([stack("goal.red1.alliance", ["red"], "a"), stack("goal.red2.neutral", ["blue"], "b"), stack("goal.blue1.alliance", ["blue"], "c"), stack("goal.midfield", ["red", "blue"], "d")]);
    const { score, final } = scoreSkills(state);
    expect(score).toBe(5 + 0 + 5 + 5 + 5);
    expect(final.blue).toBe(0);
    const miss = final.explanations.find((e) => e.objectId === "b.pin0" && e.half === 1)!;
    expect(miss).toMatchObject({ status: "not-owned", ruleId: "RSC3", points: 0 });
    expect(miss.reason).toMatch(/blue half scores only in a blue Quadrant/);
  });

  it("RSC3b: a yellow half in a Quadrant Goal is Owned (10) only when that Quadrant's Toggle matches the Quadrant's colour", () => {
    const parts = [stack("goal.red1.alliance", ["yellow"], "a"), stack("goal.blue2.neutral", ["yellow"], "b")];
    expect(scoreSkills(field(parts)).score).toBe(0);
    // The manual's own example: a red Quadrant with its Toggle set to blue does not Own its yellow halves.
    expect(scoreSkills(field(parts, { red1: "blue", blue2: "blue" })).score).toBe(10);
    expect(scoreSkills(field(parts, { red1: "red", blue2: "blue" })).score).toBe(20);
  });

  it("RSC3b/c: Midfield yellow halves are Owned, and the Robot scores 8, only when a Robot ends in the Midfield", () => {
    const parts = [stack("goal.midfield", ["yellow"], "m")];
    expect(scoreSkills(field(parts, {}, [robot(false)])).score).toBe(0);
    expect(scoreSkills(field(parts, {}, [robot(true)])).score).toBe(10 + 8);
    expect(overrideGame.skills.robotInMidfield).toBe(8);
  });

  it("differs from Head-to-Head for the same field: a red half in a blue Goal scores in H2H (SC3) but not in Skills", () => {
    const state = field([stack("goal.blue1.alliance", ["red"], "x")]);
    expect(evaluateField(state, "final").red).toBe(5);
    expect(scoreSkills(state).score).toBe(0);
  });
});

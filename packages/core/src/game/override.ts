import game from "../../data/games/override-v2.1.json";

/**
 * V5RC Override scoring (manual v2.1, Scoring section SC1–SC8).
 *
 * APPROXIMATION:
 * - Description: the evaluator works on the end state as nesting relations
 *   ("this Pin Half is inside that Goal / that half of that Cup") and on
 *   Toggle settings already judged against SC4, not on raw 3D poses.
 * - Reason: the field simulation records nesting when it stacks objects
 *   (a Pin Half breaking a Goal or Cup half's opening plane, SC2 caution);
 *   relations keep every rule testable against the manual's own examples.
 * - Impact: scores are exact for the recorded relations; how they are
 *   produced is limited as described in LIMITATIONS.md ("Playable field").
 */

export const overrideGame = game;

export type Alliance = "red" | "blue";
export type HalfColor = "red" | "blue" | "yellow";
export type QuadrantId = keyof typeof game.field.quadrants;
export type ToggleSetting = Alliance | "neutral";

export interface PinState {
  readonly id: string;
  /** Colours of half 0 and half 1. */
  readonly halves: readonly [HalfColor, HalfColor];
}

export interface CupState {
  readonly id: string;
  /** Which half of the Cup is the opaque (gray) one. */
  readonly opaqueHalf: 0 | 1;
}

export type Container = { readonly goal: string } | { readonly cup: string; readonly half: 0 | 1 };

/** Half `half` of Pin `pin` is nested in `container` (breaks its opening plane). */
export interface Nesting {
  readonly pin: string;
  readonly half: 0 | 1;
  readonly container: Container;
}

export interface RobotEndState {
  readonly id: string;
  readonly alliance: Alliance;
  /** Any part of the Robot inside the Midfield volume (SC6). */
  readonly inMidfield: boolean;
  /** Touching the Field Perimeter (SC8). */
  readonly contactingPerimeter: boolean;
}

export interface FieldState {
  readonly pins: readonly PinState[];
  readonly cups: readonly CupState[];
  readonly nestings: readonly Nesting[];
  /** Toggle setting per Quadrant, already judged against SC4 (seated, not touched). */
  readonly toggles: Readonly<Record<QuadrantId, ToggleSetting>>;
  readonly robots: readonly RobotEndState[];
}

export interface Violation {
  readonly alliance: Alliance;
  readonly period: "autonomous" | "driver";
  readonly severity: "minor" | "major";
  readonly ruleId: string;
  readonly note?: string;
}

/** Why one Pin Half, Cup or Robot did or did not score. */
export interface ScoreExplanation {
  readonly objectId: string;
  readonly half?: 0 | 1;
  readonly status: "scored" | "not-placed" | "hidden" | "not-owned" | "placed" | "in-midfield";
  readonly alliance?: Alliance;
  readonly points: number;
  readonly ruleId: string;
  readonly reason: string;
}

export interface ScoredHalf {
  readonly pin: string;
  readonly half: 0 | 1;
  readonly alliance: Alliance;
  readonly goal: string;
  readonly quadrant: QuadrantId | null;
}

export interface Evaluation {
  readonly red: number;
  readonly blue: number;
  readonly scoredHalves: readonly ScoredHalf[];
  readonly placedPins: readonly string[];
  readonly placedCups: readonly string[];
  readonly explanations: readonly ScoreExplanation[];
}

const points = game.points;
const goalById = new Map(game.field.goals.map((goal) => [goal.id, goal]));

const containerKey = (c: Container) => ("goal" in c ? `goal:${c.goal}` : `cup:${c.cup}:${c.half}`);

/**
 * Scores a field state. `period` "autonomous" applies SC7: Midfield
 * positioning (Robots in the Midfield and Midfield yellow Ownership) does not
 * count.
 */
export function evaluateField(state: FieldState, period: "autonomous" | "final", rules: "headToHead" | "skills" = "headToHead"): Evaluation {
  const skills = rules === "skills";
  const nestingsByPin = new Map<string, Nesting[]>();
  const halvesIn = new Map<string, number>();
  for (const n of state.nestings) {
    nestingsByPin.set(n.pin, [...(nestingsByPin.get(n.pin) ?? []), n]);
    halvesIn.set(containerKey(n.container), (halvesIn.get(containerKey(n.container)) ?? 0) + 1);
  }
  const pinsInCup = (cup: string) => state.nestings.filter((n) => "cup" in n.container && n.container.cup === cup).map((n) => n.pin);

  // SC2: iterate to a fixed point, since a Pin on a Cup is Placed only if the Cup rests on another Placed Pin.
  const placed = new Set<string>();
  const overfilled = (pin: string) => (nestingsByPin.get(pin) ?? []).some((n) => (halvesIn.get(containerKey(n.container)) ?? 0) > 1);
  let changed = true;
  while (changed) {
    changed = false;
    for (const pin of state.pins) {
      if (placed.has(pin.id) || overfilled(pin.id)) continue;
      const supported = (nestingsByPin.get(pin.id) ?? []).some((n) => "goal" in n.container || pinsInCup(n.container.cup).some((other) => other !== pin.id && placed.has(other)));
      if (supported) {
        placed.add(pin.id);
        changed = true;
      }
    }
  }
  const placedCups = state.cups.filter((cup) => pinsInCup(cup.id).some((pin) => placed.has(pin))).map((cup) => cup.id);

  // The Goal a stack stands in: follow Cups down through Placed Pins.
  const rootGoal = (pin: string, seen = new Set<string>()): string | null => {
    if (seen.has(pin)) return null;
    seen.add(pin);
    for (const n of nestingsByPin.get(pin) ?? []) {
      if ("goal" in n.container) return n.container.goal;
    }
    for (const n of nestingsByPin.get(pin) ?? []) {
      if (!("cup" in n.container)) continue;
      for (const other of pinsInCup(n.container.cup)) {
        if (other === pin || !placed.has(other)) continue;
        const found = rootGoal(other, seen);
        if (found !== null) return found;
      }
    }
    return null;
  };

  const midfieldRobots = (alliance: Alliance) => state.robots.filter((robot) => robot.alliance === alliance && robot.inMidfield).length;
  const midfieldOwner: Alliance | null = midfieldRobots("red") > midfieldRobots("blue") ? "red" : midfieldRobots("blue") > midfieldRobots("red") ? "blue" : null;
  const cupById = new Map(state.cups.map((cup) => [cup.id, cup]));

  const explanations: ScoreExplanation[] = [];
  const scoredHalves: ScoredHalf[] = [];
  const total = { red: 0, blue: 0 };
  for (const pin of state.pins) {
    if (!placed.has(pin.id)) {
      if ((nestingsByPin.get(pin.id) ?? []).length > 0) {
        explanations.push({ objectId: pin.id, status: "not-placed", points: 0, ruleId: "SC2", reason: overfilled(pin.id) ? "A Goal or Cup half it is nested in holds more than one Pin Half (SC2b)." : "Not nested with a Goal or with a Cup resting on a Placed Pin (SC2a)." });
      }
      continue;
    }
    const goal = rootGoal(pin.id);
    const goalInfo = goal === null ? undefined : goalById.get(goal);
    const quadrant = (goalInfo?.quadrant ?? null) as QuadrantId | null;
    for (const half of [0, 1] as const) {
      const nest = (nestingsByPin.get(pin.id) ?? []).find((n) => n.half === half);
      const hidden = nest !== undefined && ("goal" in nest.container || cupById.get(nest.container.cup)?.opaqueHalf === nest.container.half);
      if (hidden) {
        explanations.push({ objectId: pin.id, half, status: "hidden", points: 0, ruleId: "SC3", reason: "Nested inside a Goal or the opaque half of a Cup, so it is not visible." });
        continue;
      }
      const colour = pin.halves[half];
      let owner: Alliance | null = colour === "yellow" ? null : colour;
      let ruleId = "SC3";
      let reason = `Visible ${colour} half of a Placed Pin.`;
      // Quadrant ids start with the Quadrant's colour (red1, blue2); a null quadrant is the Midfield Goal.
      const quadrantColour = quadrant === null ? null : (game.field.quadrants[quadrant].alliance as Alliance);
      if (skills) {
        // RSC3: one Team, every point to it (reported as red, the Skills Alliance Station).
        ruleId = "RSC3";
        if (colour !== "yellow") {
          const allowed = quadrantColour === null || quadrantColour === colour;
          owner = allowed ? "red" : null;
          reason = allowed ? `Visible ${colour} half in ${quadrant === null ? "the Midfield Goal" : `a ${colour} Quadrant`}.` : `A ${colour} half scores only in a ${colour} Quadrant or the Midfield; this Goal is in Quadrant ${quadrant}.`;
        } else if (quadrant !== null) {
          const setting = state.toggles[quadrant];
          owner = setting === quadrantColour ? "red" : null;
          reason = owner === null ? `Quadrant ${quadrant} Toggle is ${setting}, not ${quadrantColour}, so the yellow half is not Owned.` : `Quadrant ${quadrant} Toggle matches its colour (${quadrantColour}).`;
        } else {
          owner = state.robots.some((robot) => robot.inMidfield) ? "red" : null;
          reason = owner === null ? "No Robot ends in the Midfield, so Midfield yellow halves are not Owned." : "A Robot ends in the Midfield, so Midfield yellow halves are Owned.";
        }
        if (owner === null) {
          explanations.push({ objectId: pin.id, half, status: "not-owned", points: 0, ruleId, reason });
          continue;
        }
        const value = colour === "yellow" ? game.skills.yellowHalf : game.skills.allianceHalf;
        total.red += value;
        scoredHalves.push({ pin: pin.id, half, alliance: "red", goal: goal ?? "", quadrant });
        explanations.push({ objectId: pin.id, half, status: "scored", alliance: "red", points: value, ruleId, reason });
        continue;
      }
      if (colour === "yellow") {
        ruleId = "SC5";
        if (quadrant !== null) {
          const setting = state.toggles[quadrant];
          owner = setting === "neutral" ? null : setting;
          reason = owner === null ? `Quadrant ${quadrant} Toggle is neutral, so the yellow half is not Owned.` : `Quadrant ${quadrant} Toggle is set to ${owner}.`;
        } else if (period === "autonomous") {
          reason = "Midfield Goal yellow Ownership is not counted in the Autonomous Period (SC7).";
        } else {
          owner = midfieldOwner;
          reason = owner === null ? "Equal Robots in the Midfield, so Midfield yellow halves are not Owned." : `${owner} has more Robots in the Midfield.`;
        }
      }
      if (owner === null) {
        explanations.push({ objectId: pin.id, half, status: "not-owned", points: 0, ruleId, reason });
        continue;
      }
      const value = colour === "yellow" ? points.yellowHalf : points.allianceHalf;
      total[owner] += value;
      scoredHalves.push({ pin: pin.id, half, alliance: owner, goal: goal ?? "", quadrant });
      explanations.push({ objectId: pin.id, half, status: "scored", alliance: owner, points: value, ruleId, reason });
    }
  }
  if (period === "final") {
    for (const robot of state.robots) {
      if (!robot.inMidfield) continue;
      const alliance: Alliance = skills ? "red" : robot.alliance;
      const value = skills ? game.skills.robotInMidfield : points.robotInMidfield;
      total[alliance] += value;
      explanations.push({ objectId: robot.id, status: "in-midfield", alliance, points: value, ruleId: skills ? "RSC3" : "SC6", reason: "Part of the Robot is inside the Midfield volume at the end of the Match." });
    }
  }
  return { red: total.red, blue: total.blue, scoredHalves, placedPins: [...placed], placedCups, explanations };
}

export interface AutonomousResult {
  readonly bonus: Readonly<Record<Alliance, number>>;
  readonly reason: string;
}

/** SC7: Autonomous Bonus from the Autonomous Period score and Violations. */
export function autonomousBonus(auto: Evaluation, violations: readonly Violation[]): AutonomousResult {
  const red = violations.some((v) => v.period === "autonomous" && v.alliance === "red");
  const blue = violations.some((v) => v.period === "autonomous" && v.alliance === "blue");
  const b = points.autonomousBonus;
  if (red && blue) return { bonus: { red: 0, blue: 0 }, reason: "Both Alliances committed Autonomous Violations: no bonus (SC7, GG13)." };
  if (red) return { bonus: { red: 0, blue: b }, reason: "Red committed an Autonomous Violation: bonus to blue (SC7)." };
  if (blue) return { bonus: { red: b, blue: 0 }, reason: "Blue committed an Autonomous Violation: bonus to red (SC7)." };
  if (auto.red === auto.blue) return { bonus: { red: points.autonomousBonusTieEach, blue: points.autonomousBonusTieEach }, reason: `Autonomous tie ${auto.red}–${auto.blue}: ${points.autonomousBonusTieEach} points each (SC7).` };
  const winner: Alliance = auto.red > auto.blue ? "red" : "blue";
  return { bonus: { red: winner === "red" ? b : 0, blue: winner === "blue" ? b : 0 }, reason: `${winner} led the Autonomous Period ${Math.max(auto.red, auto.blue)}–${Math.min(auto.red, auto.blue)} (SC7).` };
}

export type AwpVariant = keyof typeof game.autonomousWinPoint & ("standard" | "worldsQualifying");

/** SC8: Autonomous Win Point for one Alliance, judged at the end of the Autonomous Period. */
export function autonomousWinPoint(alliance: Alliance, auto: Evaluation, autoState: FieldState, violations: readonly Violation[], variant: AwpVariant = "standard"): { readonly awarded: boolean; readonly reasons: readonly string[] } {
  const criteria = game.autonomousWinPoint[variant];
  const quadrantAlliance = (q: QuadrantId | null) => (q === null ? null : game.field.quadrants[q].alliance);
  const own = auto.scoredHalves.filter((h) => h.alliance === alliance && quadrantAlliance(h.quadrant) !== (alliance === "red" ? "blue" : "red"));
  const perGoal = new Map<string, number>();
  own.forEach((h) => perGoal.set(h.goal, (perGoal.get(h.goal) ?? 0) + 1));
  const goals = [...perGoal.values()].filter((count) => count >= criteria.minHalvesPerGoal).length;
  const reasons: string[] = [];
  if (own.length < criteria.minScoredHalves) reasons.push(`${own.length} of ${criteria.minScoredHalves} Pin Halves scored on your side.`);
  if (goals < criteria.minGoals) reasons.push(`${goals} of ${criteria.minGoals} Goals with at least ${criteria.minHalvesPerGoal} of your Pin Halves.`);
  if (autoState.robots.some((r) => r.alliance === alliance && r.contactingPerimeter)) reasons.push("A Robot is touching the Field Perimeter.");
  if (violations.some((v) => v.period === "autonomous" && v.alliance === alliance)) reasons.push("Autonomous Violation recorded.");
  return { awarded: reasons.length === 0, reasons };
}

export interface MatchScore {
  readonly red: number;
  readonly blue: number;
  readonly autonomous: Evaluation;
  readonly final: Evaluation;
  readonly bonus: AutonomousResult;
  readonly awp: Readonly<Record<Alliance, boolean>>;
  readonly winner: Alliance | "tie";
}

/** A Robot Skills Match score (RSC3): the end-of-Match field only, all points to the one Team. */
export interface SkillsScore {
  readonly score: number;
  readonly final: Evaluation;
}

export function scoreSkills(finalState: FieldState): SkillsScore {
  const final = evaluateField(finalState, "final", "skills");
  return { score: final.red, final };
}

/** Full Head-to-Head score: final field evaluation plus the Autonomous Bonus, and each Alliance's AWP. */
export function scoreMatch(autoState: FieldState, finalState: FieldState, violations: readonly Violation[] = [], variant: AwpVariant = "standard"): MatchScore {
  const autonomous = evaluateField(autoState, "autonomous");
  const final = evaluateField(finalState, "final");
  const bonus = autonomousBonus(autonomous, violations);
  const red = final.red + bonus.bonus.red;
  const blue = final.blue + bonus.bonus.blue;
  return {
    red,
    blue,
    autonomous,
    final,
    bonus,
    awp: { red: autonomousWinPoint("red", autonomous, autoState, violations, variant).awarded, blue: autonomousWinPoint("blue", autonomous, autoState, violations, variant).awarded },
    winner: red === blue ? "tie" : red > blue ? "red" : "blue",
  };
}

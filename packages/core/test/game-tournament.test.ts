import { describe, expect, it } from "vitest";
import { QualificationMatchRunner, countedResult, driveSpecFromAssembly, qualificationSchedule, sampleRobot, teamStrengths, tournamentRankings, type QualificationMatchResult } from "../src/index.js";

const teams = (n: number) => Array.from({ length: n }, (_, i) => `${100 + i}A`);

describe("Qualification schedule", () => {
  it("gives every Team the same number of counted Matches, four distinct Teams per Match", () => {
    for (const [n, m] of [[4, 1], [6, 3], [7, 4], [9, 5], [12, 6], [13, 3]] as const) {
      const schedule = qualificationSchedule(teams(n), m, 7);
      expect(schedule.length).toBe(Math.ceil((n * m) / 4));
      const counted = new Map<string, number>();
      for (const match of schedule) {
        const all = [...match.red, ...match.blue];
        expect(new Set(all).size, `match ${match.number}`).toBe(4);
        for (const team of all) if (!match.surrogates.includes(team)) counted.set(team, (counted.get(team) ?? 0) + 1);
      }
      for (const team of teams(n)) expect(counted.get(team), `${n} teams, ${m} each: ${team}`).toBe(m);
      // Surrogates fill exactly the spare slots.
      expect(schedule.reduce((sum, match) => sum + match.surrogates.length, 0)).toBe(schedule.length * 4 - n * m);
    }
  });

  it("spreads partners: with 8 Teams and 7 Matches each, no pair partners more than twice", () => {
    const schedule = qualificationSchedule(teams(8), 7, 3);
    const pairs = new Map<string, number>();
    for (const match of schedule) for (const alliance of [match.red, match.blue]) {
      const key = [...alliance].sort().join("|");
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
    expect(Math.max(...pairs.values())).toBeLessThanOrEqual(2);
  });

  it("is seeded: the same seed gives the same schedule, another seed a different one", () => {
    expect(qualificationSchedule(teams(10), 4, 5)).toEqual(qualificationSchedule(teams(10), 4, 5));
    expect(qualificationSchedule(teams(10), 4, 5)).not.toEqual(qualificationSchedule(teams(10), 4, 6));
  });

  it("rejects too few Teams, duplicates and bad Match counts", () => {
    expect(() => qualificationSchedule(teams(3), 2)).toThrow(RangeError);
    expect(() => qualificationSchedule(["1A", "1A", "2A", "3A"], 2)).toThrow(RangeError);
    expect(() => qualificationSchedule(teams(4), 0)).toThrow(RangeError);
  });

  it("strengths are seeded and within 0.6–1.0", () => {
    const s = teamStrengths(teams(10), 4);
    expect(Object.values(s).every((v) => v >= 0.6 && v <= 1)).toBe(true);
    expect(teamStrengths(teams(10), 4)).toEqual(s);
  });
});

describe("surrogates and ranking", () => {
  it("a surrogate's Match is not credited to it", () => {
    const score = { red: 10, blue: 4, winner: "red", awp: { red: false, blue: false }, bonus: { bonus: { red: 0, blue: 0 } } } as unknown as QualificationMatchResult["score"];
    const result: QualificationMatchResult = { number: 1, red: ["1A", "2A"], blue: ["3A", "4A"], surrogates: ["2A"], score, faults: [] };
    expect(countedResult(result).red).toEqual(["1A"]);
    const ranks = tournamentRankings([result]);
    expect(ranks.find((r) => r.team === "2A")).toBeUndefined();
    expect(ranks[0]!.team).toBe("1A");
  });
});

describe("Qualification Match", () => {
  it("plays four scripted robots through Autonomous, Driver Control and scoring, then ranks the Teams", async () => {
    const [match] = qualificationSchedule(teams(4), 1, 2);
    const runner = await QualificationMatchRunner.create(match!, { spec: driveSpecFromAssembly(sampleRobot()), strengths: teamStrengths(teams(4), 2), length: { autonomous_s: 5, driver_s: 15 } });
    let slices = 0;
    while (!runner.advance(240)) slices += 1;
    expect(slices).toBeGreaterThan(20 * 1 - 2);
    const result = runner.result();
    expect(result.red).toEqual(match!.red);
    expect(result.score.red + result.score.blue).toBeGreaterThan(0);
    expect(result.score.winner).toBe(result.score.red === result.score.blue ? "tie" : result.score.red > result.score.blue ? "red" : "blue");
    const ranks = tournamentRankings([result]);
    expect(ranks.map((r) => r.team).sort()).toEqual(teams(4));
    // The winning Alliance's Teams rank above the losing ones.
    if (result.score.winner !== "tie") {
      const winners = result[result.score.winner];
      expect(ranks.slice(0, 2).map((r) => r.team).sort()).toEqual([...winners].sort());
    }
    runner.dispose();
  }, 300_000);
});

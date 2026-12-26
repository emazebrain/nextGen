import { describe, expect, it } from "vitest";
import { STARTING_RULES, SUBJECTS, checkRules, gamesOf, sameSettings, type PlayedRules, type SetRules } from "../src/index.ts";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe("clinical rules", () => {
  it("accepts every starting value", () => {
    for (const s of SUBJECTS) expect(checkRules(s, STARTING_RULES[s]).errors, s).toEqual([]);
  });

  it("refuses a set with no games, an unknown game or an odd number of months", () => {
    const set = clone(STARTING_RULES.set) as SetRules;
    expect(checkRules("set", { ...set, games: set.games.map((g) => ({ ...g, included: false })) }).errors[0]!.code).toBe("no_games");
    expect(checkRules("set", { ...set, games: [{ id: "tunnel-rush", included: true }] }).errors).toHaveLength(1);
    expect(checkRules("set", { ...set, repeat_warning_months: 1.5 }).errors[0]).toEqual({ code: "out_of_range", field: "repeat_warning_months" });
    expect(checkRules("set", { ...set, note: "x" }).errors).toHaveLength(1);
    expect(gamesOf(set)).toEqual(["rider-on-a-storm"]);
  });

  it("refuses results with nothing shown first, or something unknown", () => {
    expect(checkRules("results", { first: [] }).errors[0]!.code).toBe("no_measures");
    expect(checkRules("results", { first: ["diagnosis"] }).errors).toHaveLength(1);
  });

  it("passes a game's settings to that game's own check", () => {
    expect(checkRules("rider-on-a-storm", { ...STARTING_RULES["rider-on-a-storm"], free_ride_s: 60 }).errors).toEqual([{ code: "sprints_dont_fit", field: "sprints", n: 3 }]);
  });

  it("compares two sets only when the game's settings were the same, whatever the version or key order", () => {
    const body = STARTING_RULES["rider-on-a-storm"] as unknown as Record<string, unknown>;
    const a: PlayedRules = { "rider-on-a-storm": { version: 1, body } };
    const b: PlayedRules = { "rider-on-a-storm": { version: 2, body: Object.fromEntries(Object.entries(clone(body)).reverse()) } };
    expect(sameSettings(a, b, "rider-on-a-storm")).toBe(true);
    b["rider-on-a-storm"]!.body.game_s = 300;
    expect(sameSettings(a, b, "rider-on-a-storm")).toBe(false);
  });
});

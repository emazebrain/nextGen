import { describe, expect, it } from "vitest";
import { CHALLENGE_GAMES, STARTING_RULES, SUBJECTS, checkRules, gamesOf, sameSettings, withAllGames, type PlayedRules, type SetRules } from "../src/index.ts";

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

  it("still reads a list approved before a game existed: that game is not in the set until someone adds it", () => {
    const older: SetRules = { games: [{ id: "rider-on-a-storm", included: true }], repeat_warning_months: 3 };
    expect(checkRules("set", older).errors).toEqual([]);
    expect(gamesOf(older)).toEqual(["rider-on-a-storm"]);
    expect(withAllGames(older).games).toEqual(CHALLENGE_GAMES.map((id) => ({ id, included: id === "rider-on-a-storm" })));
    expect(checkRules("set", { ...older, games: [...older.games, ...older.games] }).errors).toHaveLength(1);
    expect(checkRules("set", { ...older, games: [] }).errors[0]!.code).toBe("no_games");
  });

  it("refuses results with nothing shown first, or something unknown", () => {
    expect(checkRules("results", { first: [] }).errors[0]!.code).toBe("no_measures");
    expect(checkRules("results", { first: ["diagnosis"] }).errors).toHaveLength(1);
  });

  it("passes a game's settings to that game's own check", () => {
    expect(checkRules("rock-or-rocket", { ...STARTING_RULES["rock-or-rocket"], blocks: 2 }).errors[0]!.code).toBe("too_few_rockets");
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
  it("compares Crowded Sky from before with two shapes, two signs and the same targets now, and not with more", () => {
    const now = STARTING_RULES["crowded-sky"], { shapes_n: _, signs_n: _s, looks_n: _l, ...old } = now;
    const played = (body: Record<string, unknown>): PlayedRules => ({ "crowded-sky": { version: null, body } });
    expect(sameSettings(played(old), played({ ...now, shapes_n: 2, looks_n: 1, signs_n: 2 }), "crowded-sky")).toBe(true);
    // Saved before the targets changed (ADR 0065).
    const { looks_n: _n, ...fixed } = now;
    expect(sameSettings(played(fixed), played({ ...now, looks_n: 1 }), "crowded-sky")).toBe(true);
    expect(sameSettings(played(fixed), played({ ...now }), "crowded-sky")).toBe(false);
    expect(sameSettings(played(old), played({ ...now }), "crowded-sky")).toBe(false);
  });
  it("compares Rock or Rocket from before rockets could follow each other with one at a time now", () => {
    const now = STARTING_RULES["rock-or-rocket"], { rockets_row: _, ...old } = now;
    const played = (body: Record<string, unknown>): PlayedRules => ({ "rock-or-rocket": { version: null, body } });
    expect(sameSettings(played(old), played({ ...now }), "rock-or-rocket")).toBe(true);
    expect(sameSettings(played(old), played({ ...now, rockets_row: 2 }), "rock-or-rocket")).toBe(false);
    // Here rockets could already follow each other, in rows of any length.
    expect(sameSettings(played({ ...old, rocks_q: 5, rockets_q: 3 }), played({ ...now, rocks_q: 5, rockets_q: 3 }), "rock-or-rocket")).toBe(false);
  });
});

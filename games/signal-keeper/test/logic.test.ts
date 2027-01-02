import { describe, expect, it } from "vitest";
import { seeded } from "@emb/game-sdk/random";
import { Try } from "../src/engine.ts";
import { answerOf, finished, halfRight, nextLength, summarise, type SignalRecord, type TryRecord } from "../src/report.ts";
import { distance, practiceRoutes, REACH, routesOf, ROUTES_PER_LENGTH, sideOf, starAt, STARS } from "../src/routes.ts";
import { checkSettings, DEFAULT_SETTINGS as S, limitSeconds, signalSettings, triesThatFit, trySeconds } from "../src/settings.ts";

const record = (tries: TryRecord[]): SignalRecord => ({ v: 1, tries, practice: { tries: 1, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 1, slow: 0, longest_ms: 17 } });
const done = (length: number, right: boolean, over: Partial<TryRecord> = {}): TryRecord => ({ route: routesOf(length)[0]!, lit: [], asked: 1, taps: [], strays: 0, answer: right ? "right" : "wrong_order", ...over });
/** Plays all tries with a made-up player who gets a route of `n` stars right with the given chance. */
function game(chance: (n: number) => number, rnd: () => number, tries = 14): TryRecord[] {
  const out: TryRecord[] = [];
  while (out.length < tries) out.push(done(nextLength(finished(out), S.start_n), rnd() < chance(nextLength(finished(out), S.start_n))));
  return out;
}
const summary = (tries: TryRecord[]) => summarise(record(tries), S);

describe("the stars and routes", () => {
  it("are spread over both sides, far enough apart for a finger", () => {
    expect(STARS).toHaveLength(9);
    expect(STARS.filter((_, i) => sideOf(i) === "left").every(([x]) => x < -0.3)).toBe(true);
    expect(STARS.filter((_, i) => sideOf(i) === "right").every(([x]) => x > 0.3)).toBe(true);
    for (let a = 0; a < 9; a++) for (let b = 0; b < a; b++) expect(distance(a, b)).toBeGreaterThan(2 * REACH);
    for (const [x, y] of STARS) expect(Math.hypot(x, y)).toBeGreaterThan(0.24 + REACH * 0.52); // clear of the mark in the middle
  });
  it("a tap near a star is that star, and one between stars is none", () => {
    expect(starAt(-0.86 + 0.2, 0.48)).toBe(0);
    expect(starAt(0, 0)).toBeNull();
  });
  it.each([2, 3, 4, 5, 6, 7, 8, 9])("%i stars: enough different routes, no star twice, always the same list", (n) => {
    const list = routesOf(n);
    expect(new Set(list.map(String)).size).toBe(list.length);
    expect(list.length).toBeGreaterThanOrEqual(ROUTES_PER_LENGTH);
    for (const r of list) expect(new Set(r).size).toBe(n);
    // No star is lit first far more often than the others.
    const first = STARS.map((_, i) => list.filter((r) => r[0] === i).length);
    expect(Math.max(...first)).toBeLessThanOrEqual(8);
  });
  it("routes of one length are about equally long", () => {
    for (let n = 3; n <= 8; n++) {
      const mean = routesOf(n).map((r) => r.slice(1).reduce((a, s, i) => a + distance(r[i]!, s), 0) / (n - 1));
      expect(Math.max(...mean) - Math.min(...mean)).toBeLessThan(0.3);
    }
  });
  it("the practice has routes of its own", () => {
    const own = [0, 1, 2].flatMap(practiceRoutes).map(String);
    expect(new Set(own).size).toBe(9);
    expect(routesOf(2).slice(0, ROUTES_PER_LENGTH).map(String).some((r) => own.includes(r))).toBe(false);
  });
});

describe("one try", () => {
  const route = [0, 5, 3];
  const run = (t: Try, from: number, to: number) => {
    const seen: string[] = [];
    for (let at = from; at < to; at += 1000 / 60) {
      const u = t.update(at), s = `${u.phase}${u.star ?? ""}`;
      if (seen.at(-1) !== s) seen.push(s);
    }
    return seen;
  };
  it("dims, lights the stars one by one for 0.7 seconds with 0.3 between, and then waits as long as it takes", () => {
    const t = new Try(route, 1000, S);
    expect(run(t, 1000, 60_000)).toEqual(["dim", "show0", "show", "show5", "show", "show3", "show", "repeat"]);
    expect(t.record.lit[1]! - t.record.lit[0]!).toBeGreaterThan(960);
    expect(t.record.lit[1]! - t.record.lit[0]!).toBeLessThan(1040);
    expect(t.record.asked! / 1000).toBeCloseTo(1 + 1.5 + 3, 1);
  });
  it("takes the answer once all stars are tapped, and ignores slips", () => {
    const t = new Try(route, 0, S);
    expect(t.tap(100, 0, 0, 0)).toBe(false); // too early: nothing is asked yet
    run(t, 0, 5000);
    expect([t.tap(5000, 0, -0.8, 0.5), t.tap(5100, 0, -0.8, 0.5), t.tap(5600, null, 0, 0), t.tap(6000, 5, 0.3, 0.5), t.tap(6500, 3, -0.8, -0.7), t.tap(6600, 1, 0, 0)]).toEqual([true, false, false, true, true, false]);
    expect(t.record).toMatchObject({ strays: 2, answer: "right" });
    expect(t.record.taps.map((p) => p.star)).toEqual(route);
    expect([t.update(6600).phase, t.update(7800).phase]).toEqual(["rest", "over"]);
  });
  it("does not count when the device stood still or the game was paused", () => {
    const still = new Try(route, 0, S);
    run(still, 0, 1600);
    expect(still.update(3800).phase).toBe("over");
    expect(still.record).toMatchObject({ cut: true, answer: null });
    const paused = new Try(route, 0, S);
    run(paused, 0, 5000);
    paused.cut();
    expect(paused.tap(5100, 0, 0, 0)).toBe(false);
    expect(summary([paused.record]).cut).toBe(1);
  });
  it("tells a wrong order from a wrong star", () => {
    expect([answerOf([1, 2, 3], [1, 2, 3]), answerOf([1, 2, 3], [1, 3, 2]), answerOf([1, 2, 3], [1, 2, 4])]).toEqual(["right", "wrong_order", "wrong_star"]);
  });
});

describe("the length of the next route", () => {
  const after = (s: string) => {
    const list: Array<{ length: number; right: boolean }> = [];
    for (const c of s) list.push({ length: nextLength(list, 3), right: c === "+" });
    return nextLength(list, 3);
  };
  it("is one longer after a right answer, one shorter only after two wrong ones in a row", () => {
    expect([after(""), after("+"), after("++"), after("++-"), after("++--"), after("++---"), after("++-+")]).toEqual([3, 4, 5, 5, 4, 4, 6]);
  });
  it("stays between 2 and 9", () => {
    expect([after("----------"), after("++++++++++++++")]).toEqual([2, 9]);
  });
});

describe("the result", () => {
  it("is the length that is right half of the time", () => {
    // Known up to 4, half of the fives, no six.
    expect(halfRight([{ length: 3, tries: 1, right: 1 }, { length: 4, tries: 1, right: 1 }, { length: 5, tries: 4, right: 2 }, { length: 6, tries: 3, right: 0 }])).toBe(5);
    expect(halfRight([{ length: 2, tries: 6, right: 0 }, { length: 3, tries: 2, right: 0 }])).toBe(1.5);
    // Having gone back to a length that is always right changes nothing.
    expect(halfRight([{ length: 2, tries: 3, right: 3 }, { length: 3, tries: 2, right: 1 }])).toBe(halfRight([{ length: 3, tries: 2, right: 1 }]));
  });
  it.each([3, 4.5, 6, 7.5])("finds a made-up player's own length of %f", (own) => {
    const rnd = seeded(own * 10), spans = Array.from({ length: 300 }, () => summary(game((n) => 1 / (1 + Math.exp((n - own) * 2.5)), rnd)).span!);
    const mean = spans.reduce((a, b) => a + b, 0) / spans.length;
    expect(Math.abs(mean - own)).toBeLessThan(0.35);
  });
  it("counts what happened, and shows no length with fewer than 10 tries", () => {
    const tries = [done(3, true), done(4, true), done(5, false), done(5, false, { answer: "wrong_star" }), done(4, true, { strays: 2 }), done(5, false, { answer: null, cut: true })];
    expect(summary(tries)).toMatchObject({ finished: 5, enough: false, span: null, longest: 4, right: 3, wrong_order: 1, wrong_star: 1, strays: 2, cut: 1 });
    expect(summary(tries).by_length).toEqual([{ length: 3, tries: 1, right: 1 }, { length: 4, tries: 2, right: 2 }, { length: 5, tries: 2, right: 0 }]);
    expect(summary([])).toMatchObject({ finished: 0, longest: null, by_length: [] });
  });
});

describe("the settings", () => {
  it("start with the plan's values, which fit in 4 minutes up to 7 stars a route", () => {
    expect(checkSettings(S)).toEqual({ errors: [], warnings: [] });
    expect(trySeconds(S, 5)).toBeCloseTo(12.7);
    expect([triesThatFit(S, 7), triesThatFit(S, 9)]).toEqual([14, 11]);
  });
  it("say what is wrong", () => {
    expect(checkSettings({ ...S, tries: 9 }).errors).toEqual([{ code: "out_of_range", field: "tries" }]);
    expect(checkSettings({ ...S, lit_s: 1.5 }).errors).toEqual([{ code: "too_long", field: "game", n: 12 }]);
    expect(checkSettings({ ...S, tries: 12, least_tries: 13 }).errors).toEqual([{ code: "least_above_tries", field: "least_tries", n: 12 }]);
    expect(checkSettings({ ...S, extra: 1 }).errors[0]).toEqual({ code: "not_a_choice", field: "extra" });
    expect(signalSettings({ ...S, tries: 99 })).toEqual(S);
  });
});

describe("with a controller (ADR 0076)", () => {
  it("lasts longer, so that as many usual routes fit", () => {
    expect([limitSeconds(S, false), limitSeconds(S, true)]).toEqual([240, 290]);
    expect(trySeconds(S, 5, true) - trySeconds(S, 5)).toBeCloseTo(3);
  });
});

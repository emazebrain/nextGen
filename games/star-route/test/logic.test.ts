import { describe, expect, it } from "vitest";
import { FUEL, gamePlan, NO_LINE, placesOf, practicePlan, type Plan } from "../src/charts.ts";
import { READY_MS, Run } from "../src/engine.ts";
import { openingsOf, passed, summarise } from "../src/report.ts";
import { checkSettings, DEFAULT_SETTINGS as S, gameFacts, LIMITS, starSettings, type StarSettings } from "../src/settings.ts";

/** A made-up player: which signs of a chart, and which star next, given what each opening showed. `ms` between taps. */
function play(plan: Plan, signs: (kind: number, i: number, chart: number) => boolean, pick: (stars: number, seen: Array<[star: number, fuel: boolean]>) => number, ms = 900) {
  const run = new Run(plan);
  let key = "", next = 0, todo: number[] = [], seen: Array<[number, boolean]> = [], end = 0;
  for (let t = 0; ; t += 1000 / 60) {
    const now = run.update(t, true);
    if (now.type === "over") return Object.assign(run, { end: (end ||= t) });
    if (now.type !== "chart" && now.type !== "stars") continue;
    if (key !== `${now.type}${now.at}`) {
      key = `${now.type}${now.at}`;
      todo = now.type === "chart" ? now.signs.flatMap(([k], i) => (signs(k, i, now.at) ? [i] : [])) : [];
      seen = [];
      next = t + ms;
    }
    if (t < next) continue;
    next = t + (now.type === "chart" ? 400 : ms);
    if (now.type === "chart") {
      if (todo.length) run.tap(t, todo.shift()!);
    } else {
      const star = pick(now.stars.length, seen), did = run.tap(t, star);
      if (did && "open" in did) seen.push([star, did.open === "fuel"]);
    }
  }
}
const all = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Remembers everything. */
const perfect = (n: number, seen: Array<[number, boolean]>) => {
  const used = seen.filter((s) => s[1]).map((s) => s[0]), since = seen.slice(seen.findLastIndex((s) => s[1]) + 1).map((s) => s[0]);
  return all(n).find((i) => !used.includes(i) && !since.includes(i))!;
};
/** Goes round all the stars in the same order and never remembers which are used. */
const round = (n: number, seen: Array<[number, boolean]>) => (seen.slice(seen.findLastIndex((s) => s[1]) + 1).length) % n;
const good = (k: number) => k === FUEL;

describe("the charts", () => {
  it.each([["the plan", S], ["other numbers", { ...S, signs_n: 24, fuel_n: 6, charts_n: 7, chart_s: 10 }]] as Array<[string, StarSettings]>)("%s: four rows, and both sides with equally many of everything", (_n, s) => {
    expect(checkSettings(s).errors).toEqual([]);
    for (const c of gamePlan(s).charts) {
      expect([c.length, new Set(c.map((x) => x[2])).size, c.filter((x) => x[0] === FUEL).length]).toEqual([s.signs_n, 4, s.fuel_n]);
      for (const k of [0, 1, 2, 3]) expect(c.filter((x) => x[0] === k && x[1] < 500).length).toBe(c.filter((x) => x[0] === k && x[1] > 500).length);
    }
  });
  it("leave up to 2:27 for the stars", () => {
    expect(gameFacts(S)).toEqual({ total_s: 235, charts_s: 77.5, memory_s: 147.5, fuel: 50, opens: 50 });
    expect(gamePlan(S).segments.at(-1)!.to).toBe(87_500);
    expect(gamePlan(S)).toEqual(gamePlan({ ...S }));
  });
});

describe("the stars", () => {
  it("stand apart, on a wide and on a tall screen, for every accepted number", () => {
    for (let n = LIMITS.round1_n[0]; n <= LIMITS.round1_n[1]; n++)
      for (const r of gamePlan({ ...S, round1_n: n, round2_n: n, round3_n: n, round4_n: n }).rounds) {
        expect([...r.hidden].sort((a, b) => a - b)).toEqual(all(n));
        for (const [w, h] of [[1100, 600], [700, 1000]] as const) {
          const p = placesOf(r, w > h);
          p.forEach((a, i) => p.slice(i + 1).forEach((b) => expect(Math.hypot(((a[1] - b[1]) * w) / 1000, ((a[2] - b[2]) * h) / 1000)).toBeGreaterThan(Math.min(w, h) * 0.24)));
        }
      }
  });
});

describe("what an opening is", () => {
  const is = (...opened: number[]) => openingsOf({ hidden: [2, 0, 1], opened: opened.map((s, i) => [i, s]) });
  it("fuel, empty, used, and twice in one search", () => {
    expect(is(0, 1, 2, 2, 1, 0, 2, 0, 1)).toEqual(["empty", "empty", "fuel", "used", "empty", "fuel", "used", "used", "fuel"]);
    expect(is(0, 0, 2)).toEqual(["empty", "again", "fuel"]);
    // Going back to a used star twice in one search is one return and one opening twice.
    expect(is(2, 2, 1, 2, 0, 2)).toEqual(["fuel", "used", "empty", "again", "fuel", "used"]);
  });
});

describe("one run", () => {
  it("shows the sign, a mark, the chart, the new instruction, the number of stars and the stars", () => {
    const run = new Run(gamePlan(S)), at = (t: number) => run.update(t, true);
    expect([at(10), at(5100), at(6600).type, at(20_600).type, at(83_000)]).toEqual([{ type: "intro", part: 1 }, { type: "mark" }, "chart", "mark", { type: "intro", part: 2 }]);
    expect(at(87_500)).toEqual({ type: "ready", at: 0, stars: 4 });
    expect(at(87_500 + READY_MS)).toMatchObject({ type: "stars", at: 0, open: null, fuel: 0 });
    expect(at(87_500 + 147_499).type).toBe("stars");
    expect(at(87_500 + 147_500).type).toBe("over");
  });
  it("an open star closes after a moment, a second tap on it changes nothing, and fuel holds everything", () => {
    const run = new Run(gamePlan(S)), { hidden } = run.rounds[0]!;
    run.update(87_500, true);
    run.update(89_000, true);
    expect(run.tap(90_000, hidden[1]!)).toEqual({ open: "empty" });
    expect(run.tap(90_100, hidden[1]!)).toBeNull();
    expect(run.tap(90_300, hidden[0]!)).toEqual({ open: "fuel" });
    expect([run.tap(90_500, hidden[1]!), run.tap(90_600, null)]).toEqual([null, null]);
    expect(run.update(90_700, true)).toMatchObject({ open: { star: hidden[0], what: "fuel" }, fuel: 1 });
    expect(run.update(91_300, true)).toMatchObject({ open: null });
    expect([run.rounds[0]!.opened.length, run.tap(91_400, null), run.rounds[0]!.strays]).toEqual([2, null, 1]);
  });
  it("a tap can come a moment after the picture that is drawn next", () => {
    const run = new Run(gamePlan(S));
    run.update(87_500, true);
    run.update(89_000, true);
    run.tap(89_020, 0);
    expect(run.update(89_016, true)).toMatchObject({ open: { star: 0, share: 0 } });
  });
  it("a pause leaves its chart out and marks its round", () => {
    const run = new Run(gamePlan(S));
    run.update(6600, true);
    run.interrupt();
    expect(run.update(6700, true).type).toBe("chart");
    run.update(87_500, true);
    run.update(89_000, true);
    run.interrupt();
    expect([run.charts[0]!.cut, run.rounds[0]!.cut]).toEqual([true, true]);
  });
});

describe("the measures", () => {
  it("someone who marks every fuel sign and remembers every star is done before the time is over", () => {
    const r = play(gamePlan(S), good, perfect), s = summarise(r, S);
    expect(s).toMatchObject({ enough: { charts: true, memory: true }, signs: { targets: 50, found: 50 }, wrong_marks: 0, finished: 4, returns: 0, again: 0 });
    expect(s.rounds.map((x) => x.stars)).toEqual([4, 4, 6, 8]);
    expect(r.end).toBeLessThan(200_000);
  });
  it("someone who forgets which stars are used goes back to them, more often with more stars", () => {
    const s = summarise(play(gamePlan(S), good, round, 750), S);
    expect(s.rounds[0]!.returns).toBeGreaterThan(0);
    expect(s.rounds[3]!.returns).toBeGreaterThan(s.rounds[0]!.returns);
    expect(s.again).toBe(0);
  });
  it("wrong marks count once for each sign, and marking everything finds everything", () => {
    const s = summarise(play(gamePlan({ ...S, chart_s: 20, charts_n: 3 }), () => true, perfect), { charts_n: 3 });
    expect([s.signs, s.wrong_marks]).toEqual([{ targets: 30, found: 30 }, 90]);
    expect(summarise(play(gamePlan(S), (k) => k === NO_LINE, perfect), S).signs.found).toBe(0);
  });
  it("too slow for three rounds: no memory result", () => {
    const s = summarise(play(gamePlan(S), good, perfect, 6000), S);
    expect([s.enough.memory, s.rounds[3]]).toEqual([false, { stars: 8, finished: false, returns: 0, again: 0, fuel: 0 }]);
  });
});

describe("the practice", () => {
  it("ends its chart early, and passes with 4 of 5 signs and the round finished", () => {
    for (const r of [0, 1, 2]) {
      const plan = practicePlan(r), run = play(plan, good, perfect);
      expect(run.rounds[0]!.drawn!).toBeLessThan(plan.segments.at(-1)!.to - 5000);
      expect(passed(run, S)).toBe(true);
      expect(passed(play(plan, good, () => plan.rounds[0]!.hidden[0]!), S)).toBe(false);
      const few = plan.charts[0]!.flatMap(([k], i) => (k === FUEL ? [i] : [])).slice(0, 3);
      expect(passed(play(plan, (_k, i) => few.includes(i), perfect), S)).toBe(false);
    }
  });
});

describe("the settings", () => {
  const codes = (x: object) => checkSettings({ ...S, ...x }).errors.map((e) => `${e.field}:${e.code}`);
  it("accepts the starting values and refuses what does not fit", () => {
    expect(codes({})).toEqual([]);
    expect(codes({ signs_n: 36 })).toEqual(["signs_n:not_by_eight"]);
    expect(codes({ fuel_n: 9 })).toEqual(["fuel_n:not_even"]);
    expect(codes({ signs_n: 24, fuel_n: 14 })).toEqual(["fuel_n:too_many_targets"]);
    expect(checkSettings({ ...S, round4_n: 10 }).errors).toEqual([{ code: "too_little_time", field: "game", n: 3 }]);
    expect(codes({ charts_n: 5.5, other: 1 })).toEqual(["other:not_a_choice", "charts_n:out_of_range"]);
    expect(checkSettings(7).errors[0]!.code).toBe("not_a_choice");
  });
  it("a game with settings that can't be used runs with the starting values", () => {
    expect(starSettings({ ...S, charts_n: 1 })).toBe(S);
    expect(starSettings({ ...S, charts_n: 4 }).charts_n).toBe(4);
  });
});

describe("with a controller (ADR 0076)", () => {
  it("has the same charts and stars, and more time for each", () => {
    const a = gamePlan(S), b = gamePlan(S, true), f = gameFacts(S, true);
    expect([b.charts, b.rounds]).toEqual([a.charts, a.rounds]);
    expect([f.charts_s, f.memory_s, f.total_s]).toEqual([107.5, 177.5, 295]);
    expect(b.segments.at(-1)!.to + b.memory_ms).toBe(f.total_s * 1000);
  });
});

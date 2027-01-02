import { describe, expect, it } from "vitest";
import { hitOf } from "@emb/game-sdk/places";
import { Run } from "../src/engine.ts";
import { outcomeOf, passed, summarise, targetOf, type CrowdedRecord } from "../src/report.ts";
import { checkSettings, crowdedSettings, forController, DEFAULT_SETTINGS as START, gameFacts, LIMITS, type CrowdedSettings } from "../src/settings.ts";
import { gamePlan, gridOf, placesOf, practicePlan, SAME_PATTERN, SAME_SHAPE, sharesPattern, sharesShape, sideOf, SIZE, TARGET, THINGS, fits, rulesOf, wantedOf, type Item, type Plan, type Rule } from "../src/sky.ts";

/** The game with the same targets all through, as it was before ADR 0065. */
const S: CrowdedSettings = { ...START, looks_n: 1 };

/** A made-up player: which satellites of a sky, and which one in a round, with `ms` between taps. */
function play(plan: Plan, sky: (i: Item, k: number, at: number) => boolean, round: (rule: Rule, at: number) => number | null, ms = 300, wide = true) {
  const run = new Run(plan);
  let key = "", next = 0, todo: number[] = [];
  for (let t = 0; ; t += 1000 / 60) {
    const now = run.update(t, wide);
    if (now.type === "over") return run;
    if ((now.type !== "sky" && now.type !== "round") || !now.items) continue;
    if (key !== `${now.type}${now.at}`) {
      key = `${now.type}${now.at}`;
      const kind = now.type === "round" ? round(now.rule, now.at) : null;
      todo = now.type === "sky" ? now.items.flatMap((i, k) => (sky(i, k, now.at) ? [k] : [])) : kind === null ? [] : [now.items.findIndex((i) => i[0] === kind)];
      next = t + ms;
    }
    if (todo.length && t >= next) {
      run.tap(t, todo.shift()!);
      next = t + ms;
    }
  }
}
const sum = (r: Pick<CrowdedRecord, "skies" | "rounds">, s = S) => summarise(r as CrowdedRecord, s);
const WANTED = wantedOf(S.signs_n);
const good = (rule: Rule) => WANTED[rule as keyof typeof WANTED];
const odd: CrowdedSettings = { ...S, items_n: 40, targets_n: 12, sky_n: 8, sky_s: 10, rounds_n: 34, change_pct: 25, round_s: 2.5 };

describe("the skies", () => {
  it.each([["the plan", S], ["other numbers", odd]] as Array<[string, CrowdedSettings]>)("%s: both sides get equally many of everything", (_n, s) => {
    expect(checkSettings(s).errors).toEqual([]);
    for (const sky of gamePlan(s).skies)
      for (const wide of [true, false]) {
        const items = placesOf(sky, wide), n = (kind: number, side: string) => items.filter((i) => i[0] === kind && sideOf(i) === side).length;
        expect(items).toHaveLength(s.items_n);
        for (const side of ["left", "right"]) expect([n(TARGET!, side), items.filter((i) => sharesPattern(i[0], TARGET!) && sideOf(i) === side).length, n(SAME_SHAPE!, side)]).toEqual([s.targets_n / 2, (s.items_n - s.targets_n) / 4, (s.items_n - s.targets_n) / 4]);
      }
    if (s === S) for (const sky of gamePlan(s).skies) expect(placesOf(sky, true).filter((i) => i[0] === TARGET && i[2] < 500)).toHaveLength(8);
  });
  it("satellites never touch, on a wide or a tall screen", () => {
    for (const [w, h] of [[1064, 640], [800, 1000]] as const) {
      const wide = w > h, { cols, rows } = gridOf(48, wide), size = Math.min(w / cols, h / rows) * SIZE;
      for (const sky of gamePlan(S).skies) {
        const p = placesOf(sky, wide);
        p.forEach((a, i) => p.slice(i + 1).forEach((b) => expect(Math.hypot(((a[1] - b[1]) * w) / 1000, ((a[2] - b[2]) * h) / 1000)).toBeGreaterThan(size * 1.1)));
      }
    }
  });
  it("each round has exactly one satellite for each sign, and is balanced", () => {
    for (const s of [S, odd, { ...S, signs_n: 2 }]) {
      const rounds = gamePlan(s).rounds, n = (test: (r: (typeof rounds)[number], i: number) => boolean) => rounds.filter(test).length;
      expect(rounds).toHaveLength(s.rounds_n);
      expect(n((r) => r.changed)).toBe(gameFacts(s).changes);
      expect([n((r) => r.side === "left")]).toEqual([s.rounds_n / 2]);
      for (const rule of rulesOf(s.signs_n)) expect(Math.abs(n((r) => r.rule === rule) - s.rounds_n / s.signs_n)).toBeLessThan(1);
      rounds.forEach((r, i) => {
        const all = [...r.sides.left, ...r.sides.right];
        expect([all.length, ...rulesOf(s.signs_n).map((rule) => all.filter((k) => fits(k, rule)).length)]).toEqual([12, ...rulesOf(s.signs_n).map(() => 1)]);
        expect(r.sides[r.side]).toContain(wantedOf(s.signs_n)[r.rule as "star"]);
        expect(r.changed).toBe(r.rule !== (rounds[i - 1]?.rule ?? "striped"));
      });
    }
  });
  it("lasts 3:20 with 96 targets and 15 changes, and is always the same", () => {
    expect(gameFacts(S)).toEqual({ total_s: 200, skies_s: 99, rounds_s: 90, targets: 96, changes: 15 });
    expect(gamePlan(S).segments.at(-1)!.to).toBe(200_000);
    expect(gamePlan(S)).toEqual(gamePlan({ ...S }));
  });
  it("mixes in as many shapes as the settings say, each about equally often, and never makes one a target", () => {
    const shapes = (kinds: number[]) => [...new Set(kinds.map((k) => THINGS[k]!.shape))].sort();
    for (let shapes_n = 2; shapes_n <= 6; shapes_n++) {
      const p = gamePlan({ ...S, shapes_n }), skies = p.skies.flatMap((x) => [...x.sides.left, ...x.sides.right]), others = skies.filter((k) => sharesPattern(k, TARGET!));
      expect(shapes(skies)).toHaveLength(shapes_n);
      const times = [...new Set(others)].map((k) => others.filter((x) => x === k).length);
      expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(1);
      expect(skies.every((k) => k === TARGET || k === SAME_SHAPE || sharesPattern(k, TARGET!))).toBe(true);
      const rounds = p.rounds.map((r) => [...r.sides.left, ...r.sides.right]);
      expect(shapes(rounds.flat())).toHaveLength(shapes_n);
      // Only one is striped and only one is a star, so each sign has one right answer.
      for (const r of rounds) expect([r.filter((k) => THINGS[k]!.pattern === "stripes").length, r.filter((k) => THINGS[k]!.shape === "star").length]).toEqual([1, 1]);
    }
    expect(new Set(gamePlan({ ...S, shapes_n: 2 }).skies.flatMap((x) => x.sides.left))).toEqual(new Set([TARGET, SAME_PATTERN, SAME_SHAPE]));
  });
  it("finds an order for every accepted mix", () => {
    for (let rounds_n = LIMITS.rounds_n[0]; rounds_n <= LIMITS.rounds_n[1]; rounds_n += 2) for (let change_pct = 25; change_pct <= 75; change_pct += 5) for (const signs_n of [2, 3]) expect(gamePlan({ ...S, rounds_n, change_pct, signs_n }).rounds).toHaveLength(rounds_n);
  });
});

describe("targets that change", () => {
  const all = (l: { sides: { left: number[]; right: number[] } }) => [...l.sides.left, ...l.sides.right], look = (k: number) => THINGS[k]!;
  const mixes = [2, 3, 4, 5, 6].flatMap((shapes_n) => Array.from({ length: shapes_n - 1 }, (_, i) => i + 2).flatMap((looks_n) => [2, 3].map((signs_n) => ({ ...START, shapes_n, looks_n, signs_n }))));

  it("the first part looks for every shape once, two of each pattern, and each sky is shared out like before", () => {
    const { skies } = gamePlan(START);
    expect(new Set(skies.map((s) => look(s.target).shape)).size).toBe(6);
    for (const p of ["stripes", "dots", "blank"]) expect(skies.filter((s) => look(s.target).pattern === p)).toHaveLength(2);
    for (const s of mixes) for (const sky of gamePlan(s).skies) for (const side of ["left", "right"] as const) {
      const n = (test: (k: number, target: number) => boolean) => sky.sides[side].filter((k) => test(k, sky.target)).length;
      expect([n((k, t) => k === t), n(sharesPattern), n(sharesShape)]).toEqual([8, 8, 8]);
      expect(sky.sides[side].slice(0, 12).filter((k) => k === sky.target)).toHaveLength(4);
    }
  });
  it("every round has exactly one satellite the sign asks for, one or more for each other sign, and plain ones", () => {
    for (const s of mixes) {
      const { rounds } = gamePlan(s);
      expect([rounds.filter((r) => r.changed).length, rounds.filter((r) => r.side === "left").length]).toEqual([15, 15]);
      rounds.forEach((r, i) => {
        const kinds = all(r), right = kinds.filter((k) => fits(k, r.rule));
        expect(kinds).toHaveLength(12);
        expect(right).toHaveLength(1);
        expect(r.sides[r.side]).toContain(right[0]);
        expect(r.changed).toBe(r.rule !== (rounds[i - 1]?.rule ?? "striped"));
        expect(kinds.filter((k) => look(k).shape === r.shape)).toHaveLength(1);
        for (const p of ["stripes", ...(s.signs_n === 3 ? ["dots"] : [])]) expect(kinds.some((k) => look(k).pattern === p && look(k).shape !== r.shape)).toBe(true);
        expect(kinds.filter((k) => look(k).pattern === "blank" && look(k).shape !== r.shape)).toHaveLength(12 - s.signs_n);
        expect(kinds.every((k) => ["round", "star", "triangle", "square", "heart", "diamond"].indexOf(look(k).shape) < s.shapes_n)).toBe(true);
      });
    }
  });
  it("the sign asks for every shape, and what it asks for has every pattern and many shapes", () => {
    const { rounds } = gamePlan(START), right = (test: (r: (typeof rounds)[number]) => boolean) => rounds.filter(test).map((r) => look(all(r).find((k) => fits(k, r.rule))!));
    expect(new Set(rounds.map((r) => r.rule)).size).toBe(8);
    expect(new Set(right((r) => r.rule === r.shape).map((x) => x.pattern)).size).toBe(3);
    for (const rule of ["striped", "dotted"]) expect(new Set(right((r) => r.rule === rule).map((x) => x.shape)).size).toBeGreaterThanOrEqual(5);
    // No round is full of one shape.
    for (const r of rounds) for (const k of new Set(all(r))) expect(all(r).filter((x) => x === k).length).toBeLessThanOrEqual(3);
  });
  it("finds an order for every accepted number of rounds and changes, always the same one", () => {
    for (let rounds_n = LIMITS.rounds_n[0]; rounds_n <= LIMITS.rounds_n[1]; rounds_n += 2) for (let change_pct = 25; change_pct <= 75; change_pct += 5) expect(gamePlan({ ...START, rounds_n, change_pct }).rounds).toHaveLength(rounds_n);
    expect(gamePlan(START)).toEqual(gamePlan({ ...START }));
  });

  /** Plays the whole game: what to tap in a sky, and in a round. */
  const game = (plan: Plan, sky: (kind: number, target: number) => boolean, round: (kinds: number[], at: number) => number) => play(plan, (i, _k, at) => sky(i[0], plan.skies[at]!.target), (_rule, at) => round(all(plan.rounds[at]!), at));
  const plan = gamePlan(START), asked = (kinds: number[], at: number) => kinds.find((k) => fits(k, plan.rounds[at]!.rule))!;
  it("counts what was to be found in each sky, and what shared one feature with it", () => {
    const best = sum(game(plan, (k, t) => k === t, asked)), every = sum(play(plan, () => true, () => null, 250));
    expect([best.skies.found, best.skies.targets, best.wrong_taps.all, best.rounds.right]).toEqual([96, 96, 0, 30]);
    expect([every.skies.found, every.wrong_taps]).toEqual([96, { all: 192, same_pattern: 96, same_shape: 96 }]);
  });
  it("someone who keeps looking for the first target finds only that one", () => {
    expect(sum(game(plan, (k) => k === plan.skies[0]!.target, asked)).skies.found).toBe(16);
  });
  it("tells what another sign asks for from a plain satellite, also when a plain shape is there only once", () => {
    const other = game(plan, () => false, (kinds, at) => kinds.find((k) => !fits(k, plan.rounds[at]!.rule) && (look(k).pattern !== "blank" || look(k).shape === plan.rounds[at]!.shape))!);
    const plain = game(plan, () => false, (kinds, at) => kinds.filter((k) => look(k).pattern === "blank" && look(k).shape !== plan.rounds[at]!.shape).sort((a, b) => kinds.filter((k) => k === a).length - kinds.filter((k) => k === b).length)[0]!);
    expect([sum(other).wrong, sum(plain).wrong]).toEqual([{ other_sign: 30, plain: 0 }, { other_sign: 0, plain: 30 }]);
  });
  it("shows what comes before each sky, and keeps it with the record", () => {
    const run = new Run(plan);
    expect([run.update(100, true), run.update(5100, true), run.update(21_600, true)]).toEqual([{ type: "intro", part: 1, target: plan.skies[0]!.target }, { type: "mark", target: plan.skies[0]!.target }, { type: "mark", target: plan.skies[1]!.target }]);
    expect(run.skies.map(targetOf)).toEqual(plan.skies.map((s) => s.target));
    expect(targetOf({ items: [], drawn: null, taps: [] })).toBe(TARGET);
  });
  it("the practice passes for someone who follows the sign, with a new target each time", () => {
    const practices = [0, 1, 2].map((round) => practicePlan(START, round));
    expect(new Set(practices.map((p) => p.skies[0]!.target)).size).toBeGreaterThan(1);
    for (const p of practices) {
      const run = game(p, (k, t) => k === t, (kinds, at) => kinds.find((k) => fits(k, p.rounds[at]!.rule))!);
      expect(run.rounds.map(outcomeOf)).toEqual(Array(6).fill("right"));
      expect(passed(run, START)).toBe(true);
    }
  });
});

describe("one run", () => {
  it("shows the target, a mark, the sky, the new instruction, and the sign before each round", () => {
    const run = new Run(gamePlan(S)), at = (t: number) => run.update(t, true);
    expect([at(100), at(5100), at(6600).type, at(21_600).type]).toEqual([{ type: "intro", part: 1, target: TARGET }, { type: "mark", target: TARGET }, "sky", "mark"]);
    expect(at(104_100)).toEqual({ type: "intro", part: 2 });
    expect(at(110_100)).toMatchObject({ type: "round", at: 0, items: null });
    expect(at(110_600)).toMatchObject({ type: "round", at: 0, items: expect.any(Array) });
    expect(at(200_000)).toEqual({ type: "over" });
  });
  it("a satellite counts once, and taps on empty places are kept", () => {
    const run = new Run(gamePlan(S));
    const now = run.update(6600, true), k = now.type === "sky" ? now.items.findIndex((i) => i[0] === TARGET) : -1;
    expect([run.tap(6700, k), run.tap(7000, k), run.tap(7100, k), run.tap(7200, null)]).toEqual([null, TARGET, null, null]);
    expect(run.skies[0]!.taps).toEqual([[400, k], [500, k], [600, null]]);
    expect(sum(run)).toMatchObject({ skies: { found: 1 }, wrong_taps: { all: 0 }, strays: 1 });
  });
  it("only the first satellite tapped in a round is its answer", () => {
    const run = new Run(gamePlan(S));
    run.update(110_600, true);
    const i = run.items.findIndex((x) => x[0] === SAME_SHAPE);
    expect([run.tap(110_700, i), run.tap(111_000, null), run.tap(111_200, i)]).toEqual([null, null, SAME_SHAPE]);
    expect(run.update(111_300, true)).toMatchObject({ items: null });
    expect(run.items).toEqual([]);
    run.tap(111_400, null);
    expect(run.rounds[0]).toMatchObject({ answer: i, ms: 600, extra: 3 });
  });
  it("a pause keeps the sky on the screen but does not count it; a round is taken away", () => {
    const run = new Run(gamePlan(S));
    run.update(6600, true);
    run.interrupt();
    expect(run.update(6700, true)).toMatchObject({ type: "sky", at: 0 });
    run.update(110_600, true);
    run.interrupt();
    expect(run.update(110_700, true)).toMatchObject({ type: "round", items: null });
    expect(sum(run).not_counted).toEqual({ skies: 6, rounds: 30 });
    expect(sum(run).enough).toEqual({ skies: false, rounds: false });
  });
  it("a tap counts for the nearest satellite within reach", () => {
    const items: Item[] = [[0, 100, 500], [1, 200, 500]];
    expect([hitOf(items, 140, 50, 1000, 100, 60), hitOf(items, 160, 50, 1000, 100, 60), hitOf(items, 400, 50, 1000, 100, 60)]).toEqual([0, 1, null]);
  });
});

describe("the measures", () => {
  it("a player who finds everything and follows the sign", () => {
    const s = sum(play(gamePlan(S), (i) => i[0] === TARGET, good));
    expect(s.skies).toEqual({ targets: 96, found: 96, left: { targets: 48, found: 48 }, right: { targets: 48, found: 48 } });
    expect([s.wrong_taps.all, s.rounds.right, s.changed.judged, s.same.judged, s.left.judged]).toEqual([0, 30, 15, 15, 15]);
    expect(s.rounds.median_ms).toBeGreaterThan(280);
    expect(s.enough).toEqual({ skies: true, rounds: true });
  });
  it("someone who taps everything finds everything, with as many wrong taps as there are others", () => {
    const s = sum(play(gamePlan(S), () => true, good, 250));
    expect([s.skies.found, s.wrong_taps]).toEqual([96, { all: 192, same_pattern: 96, same_shape: 96 }]);
  });
  it("someone who searches only the left half", () => {
    const s = sum(play(gamePlan(S), (i) => i[0] === TARGET && sideOf(i) === "left", good, 300, false));
    expect([s.skies.left.found, s.skies.right.found]).toEqual([48, 0]);
  });
  it("someone who keeps following the first sign gets a third, and no time is shown", () => {
    const s = sum(play(gamePlan(S), () => false, () => WANTED.striped));
    expect([s.rounds.right, s.rounds.median_ms, s.changed.median_ms, s.wrong, s.none]).toEqual([10, null, null, { other_sign: 20, plain: 0 }, 0]);
  });
  it("a plain satellite tapped in a round is not what another sign asks for, with or without a sign for dots", () => {
    for (const signs_n of [2, 3]) for (const [kinds, wrong] of [["plain", { other_sign: 0, plain: 1 }], ["other", { other_sign: 1, plain: 0 }]] as const) {
      const s = { ...S, signs_n }, run = new Run(gamePlan(s)), now = run.update(110_600, true), asked = Object.values(wantedOf(signs_n)).slice(0, signs_n) as number[];
      const i = now.type === "round" ? now.items!.findIndex(([k]) => (kinds === "other" ? k === wantedOf(signs_n)[now.rule === "star" ? "striped" : "star"] : !asked.includes(k))) : -1;
      run.tap(111_000, i);
      expect(sum(run, s).wrong).toEqual(wrong);
    }
  });
  it("reads a round from before there was a sign for dots as it was read then", () => {
    const round = (kind: number, rule: Rule) => sum({ skies: [], rounds: [{ rule, changed: false, side: "left", items: [[kind, 1, 1], ...[0, 2, 2, 2, 3].filter((k) => k !== kind || k === 2).map((k): Item => [k, 9, 9])], drawn: 1, answer: 0, ms: 900, extra: 0 }] });
    expect([round(3, "star").rounds.right, round(0, "striped").rounds.right]).toEqual([1, 1]);
    expect([round(2, "star").wrong, round(0, "star").wrong]).toEqual([{ other_sign: 0, plain: 1 }, { other_sign: 1, plain: 0 }]);
  });
  it("no answer is not a wrong one", () => {
    const s = sum(play(gamePlan(S), () => false, (rule, at) => (at % 10 === 0 ? null : good(rule))));
    expect([s.rounds.right, s.none, s.wrong]).toEqual([27, 3, { other_sign: 0, plain: 0 }]);
  });
});

describe("the practice", () => {
  it("ends its sky as soon as all four are found, and passes with four right", () => {
    for (const round of [0, 1, 2]) {
      const plan = practicePlan(S, round), fast = play(plan, (i) => i[0] === TARGET, good);
      expect(fast.rounds[0]!.drawn!).toBeLessThan(13_000);
      expect(passed(fast, S)).toBe(true);
      expect(passed(play(plan, (i, k) => i[0] === TARGET && k > 5, good), S)).toBe(false);
      expect(passed(play(plan, (i) => i[0] === TARGET, () => WANTED.star), S)).toBe(false);
    }
  });
});

describe("the settings", () => {
  const codes = (x: object) => checkSettings({ ...S, ...x }).errors.map((e) => `${e.field}:${e.code}`);
  it("accepts the starting values and refuses what can't be shared out or is too long", () => {
    expect(codes({})).toEqual([]);
    expect(codes({ items_n: 44 })).toEqual(["items_n:not_by_eight"]);
    expect(codes({ targets_n: 10 })).toEqual(["targets_n:not_by_four"]);
    expect(codes({ items_n: 32, targets_n: 20 })).toEqual(["targets_n:too_many_targets"]);
    expect(codes({ rounds_n: 31 })).toEqual(["rounds_n:not_even"]);
    expect(checkSettings({ ...S, sky_s: 25 }).errors).toEqual([{ code: "game_too_long", field: "game", n: 20 }]);
    expect(codes({ sky_n: 4.5, other: 1 })).toEqual(["other:not_a_choice", "sky_n:out_of_range"]);
    expect(checkSettings(null).errors[0]!.code).toBe("not_a_choice");
  });
  it("reads settings from before there were more shapes as round and star", () => {
    const { shapes_n: _, signs_n: _s, looks_n: _l, ...old } = START;
    expect(checkSettings(old).errors).toEqual([]);
    expect(crowdedSettings(old)).toEqual({ ...START, shapes_n: 2, looks_n: 1, signs_n: 2 });
    expect(codes({ shapes_n: 4, looks_n: 5 })).toEqual(["looks_n:too_many_looks"]);
  });
  it("a game with settings that can't be used runs with the starting values", () => {
    expect(crowdedSettings({ ...S, sky_n: 99 })).toBe(START);
    expect(crowdedSettings({ ...S, sky_n: 5 }).sky_n).toBe(5);
  });
});

describe("with a controller (ADR 0076)", () => {
  it("has the same skies and rounds, and more time for each", () => {
    const a = gamePlan(START), b = gamePlan(forController(START));
    expect([b.skies, b.rounds]).toEqual([a.skies, a.rounds]);
    expect([gameFacts(START).total_s, gameFacts(forController(START)).total_s]).toEqual([200, 290]);
  });
});

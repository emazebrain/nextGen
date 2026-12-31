import { describe, expect, it } from "vitest";
import { Run } from "../src/engine.ts";
import { gameOrder, mainEnds, practiceOrder, quarterOf, rocksBetween, sideOf, type Planned } from "../src/order.ts";
import { chanceGap } from "@emb/game-sdk/stats";
import { outcomeOf, passed, summarise, type ObjectRecord, type RockRecord } from "../src/report.ts";
import { DEFAULT_SETTINGS as S, MIX_B, checkSettings, gameFacts, rockSettings, rowsInBlock, rowsOfGame, type RockSettings } from "../src/settings.ts";

const B: RockSettings = { ...S, ...MIX_B };
const record = (objects: ObjectRecord[], over: Partial<RockRecord> = {}): RockRecord => ({ v: 1, objects, practice: { tries: 1, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1280, height: 800, direction: "landscape" }, frames: { drawn: 1, slow: 0, longest_ms: 17 }, ...over });

/** A made-up player: for each object, when to press after it was drawn (null = not at all). Pictures at 60 a second. */
function play(plan: Planned[], answer: (o: Planned, i: number) => number | null, frame = 1000 / 60): ObjectRecord[] {
  const run = new Run(plan), ends = plan.at(-1)!.due + 2000;
  let presses: number[] = [];
  for (let t = 0; t < ends; t += frame) {
    for (const p of presses.filter((x) => x <= t)) run.press(p);
    presses = presses.filter((x) => x > t);
    for (const e of run.update(t)) {
      if (e.type !== "show") continue;
      const i = plan.findIndex((p) => p.due === e.object.due), after = answer(plan[i]!, i);
      if (after !== null) presses.push(t + after);
    }
  }
  return run.records;
}
const result = (answer: (o: Planned, i: number) => number | null, s = S) => summarise(record(play(gameOrder(s), answer)), s);

describe("the order of objects", () => {
  it.each([["A", S], ["B", B], ["few blocks", { ...S, blocks: 3, every_s: 1.5 }]] as const)("mix %s keeps every rule of the plan", (_name, s) => {
    const all = gameOrder(s), main = all.filter((o) => o.block > 0);
    expect(main).toHaveLength(gameFacts(s).objects);
    for (let b = 1; b <= s.blocks; b++) for (let q = 0; q < 4; q++) {
      const here = main.filter((o) => o.block === b && quarterOf(o.place) === q);
      expect([here.filter((o) => o.kind === "rock").length, here.filter((o) => o.kind === "rocket").length]).toEqual([s.rocks_q, s.rockets_q]);
    }
    const [least, most] = rocksBetween(s), rockets = all.flatMap((o, i) => (o.kind === "rocket" && i > 6 ? [i] : []));
    rockets.slice(1).forEach((at, i) => {
      const between = at - rockets[i]! - 1;
      expect(between).toBeGreaterThanOrEqual(least);
      expect(between).toBeLessThanOrEqual(most);
    });
    expect(all.some((o, i) => i > 0 && o.place === all[i - 1]!.place)).toBe(false);
    const gaps = new Set(all.slice(1).map((o, i) => o.due - all[i]!.due));
    expect([...gaps].sort()).toEqual([-150, 0, 150].map((d) => Math.round(s.every_s * 1000) + d).sort());
    // Every block lasts exactly as long as planned.
    for (let b = 1; b <= s.blocks; b++) expect(all.find((o) => o.block === b)!.due).toBeCloseTo((gameFacts(s).warm_up_s + (b - 1) * gameFacts(s).block_s) * 1000, -1);
  });
  it("is 2 to 8 rocks between rockets in mix A and 1 to 6 in mix B, and never changes", () => {
    expect(rocksBetween(S)).toEqual([2, 8]);
    expect(rocksBetween(B)).toEqual([1, 6]);
    expect(gameOrder(S)).toEqual(gameOrder({ ...S }));
  });
  it("lasts 3:52: 12 seconds of warm-up and four blocks of 55 seconds", () => {
    expect(gameFacts(S)).toMatchObject({ rocks: 144, rockets: 32, warm_up_s: 12, block_s: 55, total_s: 232 });
    expect(gameFacts(B)).toMatchObject({ rocks: 128, rockets: 48, total_s: 232 });
    expect(mainEnds(S)).toBe(232_000);
  });
  it("has a practice of about 36 seconds, with 13 rocks and 3 rockets at the real pace", () => {
    const p = practiceOrder(S, 0), real = p.objects.filter((o) => o.block > 0);
    expect(p.ends).toBe(37_000);
    expect([real.filter((o) => o.kind === "rock").length, real.filter((o) => o.kind === "rocket").length]).toEqual([13, 3]);
  });
  it("finds an order for every mix the page accepts", () => {
    for (let rocks_q = 1; rocks_q <= 12; rocks_q++) for (let rockets_q = 1; rockets_q <= 10; rockets_q++) for (const blocks of [2, 3, 4]) {
      const s = { ...S, every_s: 1.05, shown_s: 0.8, rocks_q, rockets_q, blocks };
      if (checkSettings(s).errors.length === 0) expect(gameOrder(s)).toHaveLength(gameFacts(s).objects + 8);
    }
  });
});

describe("rockets in a row", () => {
  const rows = (s: RockSettings) => gameOrder(s).map((o) => (o.kind === "rocket" ? "R" : ".")).join("").split(/\.+/).filter(Boolean).map((x) => x.length);
  it("mixes single rockets with rows up to the longest allowed, and changes nothing else about the game", () => {
    expect(rowsInBlock(S)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(rowsInBlock({ ...S, rockets_row: 3 })).toEqual([3, 2, 1, 2]);
    for (const rockets_row of [2, 3, 4]) for (const mix of [{}, MIX_B]) {
      const s = { ...S, ...mix, rockets_row }, all = gameOrder(s), main = all.filter((o) => o.block > 0);
      expect(gameFacts(s)).toEqual(gameFacts({ ...s, rockets_row: 1 }));
      expect(rows(s).slice(2).sort()).toEqual(rowsOfGame(s).flat().sort());
      for (const block of rowsOfGame(s)) expect(block.reduce((a, b) => a + b)).toBe(4 * s.rockets_q);
      expect(Math.max(...rows(s))).toBe(rockets_row);
      for (let b = 1; b <= s.blocks; b++) for (let q = 0; q < 4; q++) expect(main.filter((o) => o.block === b && o.kind === "rocket" && quarterOf(o.place) === q)).toHaveLength(s.rockets_q);
      expect(all.some((o, i) => i > 0 && o.place === all[i - 1]!.place)).toBe(false);
    }
  });
  it("every length from one up to the longest comes about equally often, and hardly ever three times one after the other", () => {
    for (const rockets_row of [2, 3, 4]) for (const mix of [{}, MIX_B]) {
      const all = rows({ ...S, ...mix, rockets_row }).slice(2), times = Array.from({ length: rockets_row }, (_, i) => all.filter((n) => n === i + 1).length);
      expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(2);
      expect(all.some((n, i) => i > 1 && n === all[i - 1] && n === all[i - 2])).toBe(false);
    }
  });
  it("shows one alone and two together in the warm-up, before anything counts", () => {
    expect(rows({ ...S, rockets_row: 2 }).slice(0, 2)).toEqual([1, 2]);
  });
  it("never goes past the limit, for every mix the page accepts", () => {
    for (let rockets_row = 1; rockets_row <= 4; rockets_row++) for (let rocks_q = 1; rocks_q <= 12; rocks_q++) for (let rockets_q = 1; rockets_q <= 10; rockets_q++) for (const blocks of [2, 3, 4]) {
      const s = { ...S, every_s: 1.05, shown_s: 0.8, rocks_q, rockets_q, rockets_row, blocks };
      if (checkSettings(s).errors.length === 0) expect(Math.max(...rows(s))).toBeLessThanOrEqual(rockets_row);
    }
  });
  it("refuses more rockets than the rocks can keep apart", () => {
    const heavy = { ...S, rocks_q: 4, rockets_q: 6 };
    expect(checkSettings(heavy).errors).toEqual([{ code: "row_too_short", field: "rockets_row" }]);
    expect(checkSettings({ ...heavy, rockets_row: 2 }).errors).toEqual([]);
  });
  it("reads settings from before this one existed as one at a time", () => {
    const { rockets_row: _, ...old } = B;
    expect(checkSettings(old).errors).toEqual([]);
    expect(rockSettings(old)).toEqual(B);
  });
  it("judges every rocket of a row on its own", () => {
    const s = { ...S, rockets_row: 3 };
    expect(result((o) => (o.kind === "rock" ? 400 : null), s)).toMatchObject({ rockets: { judged: 32, pressed: 0 }, unclear: 0, early: 0 });
    expect(result(() => 400, s)).toMatchObject({ rockets: { judged: 32, pressed: 32 }, rocks: { missed: 0 } });
  });
});

describe("made-up players", () => {
  it("a perfect one", () => {
    const r = result((o) => (o.kind === "rock" ? 400 : null));
    expect(r).toMatchObject({ rocks: { judged: 144, missed: 0, hit: 144 }, rockets: { judged: 32, pressed: 0 }, unclear: 0, early: 0, not_counted: 0, no_room: true, enough: { rocks: true, rockets: true } });
    expect(r.median_ms).toBe(400);
    expect(r.spread_ms).toBeLessThan(1);
    expect(r.left).toMatchObject({ rocks: 72, rockets: 16 });
    expect(r.first_half).toMatchObject({ rocks: 72, rockets: 16 });
  });
  it("one who always presses", () => expect(result(() => 350)).toMatchObject({ rocks: { missed: 0 }, rockets: { judged: 32, pressed: 32 }, no_room: false }));
  it("one who never presses", () => {
    const r = result(() => null);
    expect(r).toMatchObject({ rocks: { missed: 144, hit: 0 }, rockets: { pressed: 0 }, median_ms: null, spread_ms: null });
  });
  it("a very slow one is not said to press rockets", () => {
    // 1.2 seconds after each rock: often the next object is already there.
    const r = result((o) => (o.kind === "rock" ? 1200 : null));
    expect(r.rockets.pressed).toBe(0);
    expect(r.unclear).toBeGreaterThan(5);
    const slower = result((o) => (o.kind === "rock" ? 1230 : null), { ...S, least_rockets: 28 });
    expect(slower.enough.rockets).toBe(false);
  });
  it("one who tires in the second half", () => {
    const r = result((o) => (o.kind === "rocket" ? (o.block > 2 ? 500 : null) : o.block > 2 ? 600 : 400));
    expect(r.first_half).toMatchObject({ pressed: 0, median_ms: 400 });
    expect(r.second_half).toMatchObject({ pressed: 16, median_ms: 600 });
  });
  it("one who is slower on the left", () => {
    const r = result((o) => (o.kind === "rocket" ? null : sideOf(o.place) === "left" ? 520 : 400));
    expect([r.left.median_ms, r.right.median_ms]).toEqual([520, 400]);
  });
  it("splits an odd number of blocks in the middle", () => {
    const s = { ...S, blocks: 3 };
    expect(result(() => null, s).first_half.rocks + result(() => null, s).second_half.rocks).toBe(108);
    expect(Math.abs(result(() => null, s).first_half.rocks - 54)).toBeLessThanOrEqual(2);
  });
});

describe("presses", () => {
  const o = (kind: "rock" | "rocket", presses: number[], over: Partial<ObjectRecord> = {}): ObjectRecord => ({ kind, place: 0, block: 1, due: 1000, drawn: 1010, hidden: 1910, presses, ...over });
  it("just after a rocket that follows an unanswered rock is unclear, not a mistake", () => {
    expect(outcomeOf(o("rocket", [140]), o("rock", []))).toBe("unclear");
    expect(outcomeOf(o("rocket", [150]), o("rock", []))).toBe("pressed");
    expect(outcomeOf(o("rocket", [140]), o("rock", [500]))).toBe("early");
    expect(outcomeOf(o("rock", [60]), undefined)).toBe("early");
  });
  it("on an object drawn late, never drawn or interrupted don't count", () => {
    expect(outcomeOf(o("rock", [400], { drawn: 1051 }), undefined)).toBe("not_counted");
    expect(outcomeOf(o("rock", [400], { drawn: 1050 }), undefined)).toBe("hit");
    expect(outcomeOf(o("rock", [], { drawn: null }), undefined)).toBe("not_counted");
    expect(outcomeOf(o("rocket", [400], { cut: true }), undefined)).toBe("not_counted");
  });
  it("made a moment before a new picture belong to the object before it", () => {
    const plan = gameOrder(S), run = new Run(plan);
    run.update(plan[0]!.due);
    run.update(plan[1]!.due);
    run.press(plan[1]!.due - 5);
    expect(run.records[0]!.presses).toEqual([plan[1]!.due - 5 - plan[0]!.due]);
    expect(run.records[1]!.presses).toEqual([]);
  });
  it("again on the same object are kept as extra presses", () => {
    const plan = gameOrder(S), run = new Run(plan);
    run.update(2000);
    expect(run.press(2300)).toMatchObject({ first: true });
    expect(run.press(2500)).toMatchObject({ first: false });
    expect(run.records[0]).toMatchObject({ presses: [300, 500], hidden: 2300 });
  });
  it("a pause takes the object on the screen out, and a frozen device leaves out what was never seen", () => {
    const plan = gameOrder(S), run = new Run(plan);
    run.update(2000);
    expect(run.interrupt(2400)).toMatchObject([{ type: "hide" }]);
    expect(run.press(2450)).toBeNull();
    expect(run.records[0]).toMatchObject({ cut: true, hidden: 2400 });
    run.update(plan[4]!.due + 5);
    expect(run.records.map((r) => r.drawn === null)).toEqual([false, true, true, true, false]);
  });
});

describe("practice, chance and settings", () => {
  it("is passed with 10 rocks and 2 rockets of the last sixteen", () => {
    const p = practiceOrder(S, 1).objects;
    expect(passed(play(p, (o) => (o.kind === "rock" ? 400 : null)), S)).toBe(true);
    expect(passed(play(p, () => 400), S)).toBe(false);
    expect(passed(play(p, () => null), S)).toBe(false);
  });
  it("says that up to 7 rockets can be chance for someone who presses about 30%", () => {
    expect(chanceGap(10, 32)).toBe(7);
    expect(chanceGap(0, 32)).toBeGreaterThan(0);
  });
  it("accepts the starting values and mix B, and refuses what the plan refuses", () => {
    const codes = (over: Partial<RockSettings>) => checkSettings({ ...S, ...over }).errors.map((e) => e.code);
    expect(codes({})).toEqual([]);
    expect(codes(MIX_B)).toEqual([]);
    expect(codes({ every_s: 1.3 })).toEqual(["game_too_long"]);
    expect(codes({ shown_s: 1.1 })).toEqual(["shown_too_long"]);
    expect(codes({ blocks: 2 })).toEqual(["too_few_rockets"]);
    expect(codes({ rocks_q: 2, rockets_q: 3 })).toEqual(["too_few_rocks"]);
    expect(codes({ least_rockets: 33 })).toEqual(["least_above_rockets"]);
    expect(codes({ least_rocks: 39 })).toEqual(["out_of_range"]);
    expect(codes({ rocks_q: 8.5 })).toEqual(["out_of_range"]);
    expect(checkSettings({ ...S, note: 1 }).errors).toHaveLength(1);
    expect(rockSettings({ every_s: 9 })).toEqual(S);
  });
});

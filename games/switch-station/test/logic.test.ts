import { describe, expect, it } from "vitest";
import { Run } from "../src/engine.ts";
import { boxOf, gamePlan, practicePlan, type Planned, type Side } from "../src/order.ts";
import { outcomeOf, passed, summarise, type SwitchRecord } from "../src/report.ts";
import { checkSettings, DEFAULT_SETTINGS as S, gameFacts, LIMITS, switchSettings, type SwitchSettings } from "../src/settings.ts";

const flip = (s: Side): Side => (s === "left" ? "right" : "left");
/** A made-up player: for each box a side and a time after it was drawn, or null for no answer. */
function play(run: Run, answer: (b: Planned, i: number) => [Side, number] | null) {
  const due: Array<[number, Side]> = [], seen = new Set<Planned>();
  for (let t = 0; t < run.plan.ends; t += 1000 / 60) {
    while (due[0] && due[0][0] <= t) run.press(...due.shift()!);
    const now = run.update(t);
    if (now.type !== "box" || !now.box || seen.has(now.box)) continue;
    seen.add(now.box);
    const a = answer(now.box, run.plan.boxes.indexOf(now.box));
    if (a) due.push([t + a[1], a[0]]);
  }
  return run.records;
}
const summary = (answer: Parameters<typeof play>[1], s = S) => summarise({ boxes: play(new Run(gamePlan(s)), answer) } as SwitchRecord, s);

describe("the order of the boxes", () => {
  it.each([["the plan", S], ["fewer changes", { ...S, change_pct: 25 }], ["more changes", { ...S, change_pct: 75, mixed_n: 64 }], ["short", { ...S, mixed_n: 40, one_n: 8 }]] as Array<[string, SwitchSettings]>)("%s: rules, sides and changes are shared out evenly", (_n, s) => {
    const all = gamePlan(s).boxes, mixed = all.filter((b) => b.part === 3), n = (test: (b: Planned) => boolean) => mixed.filter(test).length;
    expect(mixed).toHaveLength(s.mixed_n);
    expect(n((b) => !!b.changed)).toBe(gameFacts(s).changes);
    expect([n((b) => b.side === "left"), n((b) => b.rule === "shape")]).toEqual([s.mixed_n / 2, s.mixed_n / 2]);
    expect(n((b) => !!b.changed && b.side === "left")).toBe(gameFacts(s).changes / 2);
    // "Changed" is true to the box before, also across the parts.
    all.forEach((b, i) => b.changed !== null && expect(b.changed).toBe(b.rule !== all[i - 1]!.rule));
    for (const p of [1, 2]) expect(all.filter((b) => b.part === p && b.side === "left")).toHaveLength(s.one_n / 2);
  });
  it("the two rules send every box to different sides", () => {
    for (const rule of ["shape", "pattern"] as const) for (const side of ["left", "right"] as const) expect(boxOf(rule, side)).toEqual(boxOf(rule === "shape" ? "pattern" : "shape", flip(side)));
  });
  it("lasts 3:45 with 30 changes in 60, and is always the same", () => {
    expect(gameFacts(S)).toEqual({ total_s: 225, one_s: 30, mixed_s: 150, changes: 30 });
    expect(gamePlan(S).ends).toBe(225_000);
    expect(gamePlan(S)).toEqual(gamePlan({ ...S }));
    expect(gamePlan(S).boxes[1]!.due - gamePlan(S).boxes[0]!.due).toBe(2500);
  });
  it("finds an order for every accepted mix", () => {
    for (let mixed_n = LIMITS.mixed_n[0]; mixed_n <= LIMITS.mixed_n[1]; mixed_n += 4) for (let change_pct = 25; change_pct <= 75; change_pct += 5) expect(gamePlan({ ...S, mixed_n, change_pct }).boxes.length).toBe(24 + mixed_n);
    for (const r of [0, 1, 2]) expect(practicePlan(S, r).boxes).toHaveLength(16);
  });
});

describe("one run", () => {
  it("shows the rule before each part, and the sign shortly before each box", () => {
    const run = new Run(gamePlan(S));
    expect(run.update(100)).toEqual({ type: "intro", part: 1, rule: "shape" });
    expect(run.update(5100)).toMatchObject({ type: "box", rule: "shape", box: null });
    expect(run.update(5410)).toMatchObject({ type: "box", box: { side: run.plan.boxes[0]!.side } });
    expect(run.update(36_000)).toEqual({ type: "intro", part: 2, rule: "pattern" });
    expect(run.update(225_000)).toEqual({ type: "over" });
  });
  it("takes the first press that can be an answer", () => {
    const run = new Run(gamePlan(S));
    run.update(5410);
    expect([run.press(5500, "left"), run.press(6000, "left"), run.press(6100, "right")]).toEqual([null, run.plan.boxes[0], null]);
    expect(run.records[0]).toMatchObject({ answer: "left", ms: 590, extra: 2 });
    expect(run.update(6200)).toMatchObject({ box: null });
  });
  it("a press after the time is over does not answer the next box", () => {
    const run = new Run(gamePlan(S));
    run.update(5410);
    run.update(7600);
    expect(run.press(7650, "left")).toBeNull();
    expect(outcomeOf(run.records[0]!)).toBe("none");
  });
  it("a pause takes out only the box on the screen", () => {
    const run = new Run(gamePlan(S));
    run.update(5410);
    run.interrupt(5600);
    expect(run.press(5900, "left")).toBeNull();
    expect(outcomeOf(run.records[0]!)).toBe("not_counted");
    expect(run.records.filter((r) => r.cut)).toHaveLength(1);
  });
});

describe("the result", () => {
  it("a perfect player", () => {
    const s = summary((b) => [b.side, b.changed ? 1000 : 900]);
    expect(s).toMatchObject({ enough: true, wrong: 0, none: 0, mixed: { judged: 60, right: 60 }, one: { judged: 24, right: 24 }, changed: { judged: 30, right: 30 }, same: { judged: 30 }, left: { judged: 30 }, right: { judged: 30 } });
    expect(Math.abs(s.changed.median_ms! - s.same.median_ms! - 100)).toBeLessThan(3);
  });
  it("whoever keeps one rule gets half right, and no time is shown", () => {
    const s = summary((b) => [b.rule === "shape" ? b.side : flip(b.side), 500]);
    expect(s.mixed).toEqual({ judged: 60, right: 30, median_ms: null, spread_ms: null });
    expect(s.same.median_ms).toBeNull();
    expect(summary(() => ["left", 400]).mixed.right).toBe(30);
  });
  it("tells no answer from a wrong bin", () => {
    let i = 0;
    const s = summary((b) => (b.part !== 3 ? [b.side, 700] : ++i <= 3 ? null : i <= 9 ? [flip(b.side), 700] : [b.side, 700]));
    expect(s).toMatchObject({ none: 3, wrong: 6, mixed: { right: 51 } });
    expect(s.mixed.median_ms).not.toBeNull();
  });
  it("the practice needs enough right in each half", () => {
    const run = (wrong: (b: Planned, i: number) => boolean) => play(new Run(practicePlan(S, 0)), (b, i) => [wrong(b, i) ? flip(b.side) : b.side, 600]);
    expect(passed(run((_b, i) => i % 8 < 2), S)).toBe(true);
    expect(passed(run((b, i) => b.part === 3 && i % 8 < 3), S)).toBe(false);
  });
});

describe("the settings", () => {
  it("say what is wrong", () => {
    expect(checkSettings(S)).toEqual({ errors: [], warnings: [] });
    expect(checkSettings({ ...S, every_s: 3 }).errors).toEqual([{ code: "game_too_long", field: "game", n: 27 }]);
    expect(checkSettings({ ...S, mixed_n: 58, one_n: 11 }).errors.map((e) => e.code)).toEqual(["not_even", "not_by_four"]);
    expect(checkSettings({ ...S, pass_n: 9 }).errors).toEqual([{ code: "out_of_range", field: "pass_n" }]);
    expect(switchSettings({ every_s: 99 })).toEqual(S);
  });
});

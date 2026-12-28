import { describe, expect, it } from "vitest";
import { gamePlan, lineAt, openBetween, practicePlan, REACH, type Plan } from "../src/course.ts";
import { Run } from "../src/engine.ts";
import { outcomeOf, passed, summarise, type GateRecord } from "../src/report.ts";
import { checkSettings, DEFAULT_SETTINGS as S, gameFacts, LIMITS, onTimeSettings, type OnTimeSettings } from "../src/settings.ts";

/** A made-up player: how far beside the line they fly, and when each gate is pressed, from its arrival. */
function play(plan: Plan, beside: (s: number) => number, press: (closed: boolean, i: number) => number | null, cuts: number[] = []) {
  const run = new Run(plan, S.swing_s), due = plan.gates.flatMap((g, i) => ((ms) => (ms === null ? [] : [g.due + ms]))(press(g.closed, i))).sort((a, b) => a - b);
  for (let t = 0; ; t += 1000 / 60) {
    if (cuts.length && t >= cuts[0]!) run.interrupt(cuts.shift()!);
    while (due.length && due[0]! <= t) run.press(due.shift()!);
    const now = run.update(t);
    if (now.type === "over") return run;
    if (now.type === "line") run.ship = run.lineAt(now.s) + beside(now.s);
  }
}
const good = (closed: boolean) => (closed ? null : 40);
const sum = (r: Run) => summarise(r, S);

describe("the line", () => {
  it("swings slowly across more than half of the width and stays on the track", () => {
    const at = Array.from({ length: 450 }, (_, i) => lineAt(i / 10, S.swing_s));
    expect(at[0]).toBe(0.5);
    expect(Math.max(...at) - Math.min(...at)).toBeGreaterThan(0.5);
    expect(Math.max(...at.map((x) => Math.abs(x - 0.5)))).toBeLessThanOrEqual(REACH);
    expect(Math.max(...at.slice(1).map((x, i) => Math.abs(x - at[i]!) * 10))).toBeLessThan(0.4); // widths a second
  });
  it("gives the average distance from it, without the first three seconds", () => {
    const r = play(gamePlan(S), () => 0.05, good);
    expect(r.line.ship).toHaveLength(420);
    // The ship is placed at each picture and measured at the next one.
    expect(sum(r).off_line).toBeCloseTo(0.05, 2);
  });
  it("leaves out two seconds after a pause, and gives nothing when too little is left", () => {
    expect(play(gamePlan(S), () => 0, good, [20_000]).line.ship.length).toBeLessThan(402);
    expect(sum(play(gamePlan(S), () => 0, good, [12e3, 15e3, 18e3, 21e3, 24e3])).off_line).toBeNull();
  });
});

describe("the gates", () => {
  it("are 45 open and 15 closed in each half, with 1 to 6 open ones between closed ones", () => {
    const { gates } = gamePlan(S), closed = gates.flatMap((g, i) => (g.closed ? [i] : []));
    for (const h of [1, 2]) expect([gates.filter((g) => g.half === h && !g.closed).length, gates.filter((g) => g.half === h && g.closed).length]).toEqual([45, 15]);
    const between = closed.slice(1).map((x, i) => x - closed[i]! - 1);
    expect([Math.min(...between), Math.max(...between)]).toEqual([1, 6]);
    expect(gates.every((g, i) => g.due - g.tell === 700 && (!i || g.due - gates[i - 1]!.due === 1500))).toBe(true);
    expect(gamePlan(S)).toEqual(gamePlan({ ...S }));
    expect([gameFacts(S).total_s, gamePlan(S).ends]).toEqual([240, 235_000]);
  });
  it("find an order for every accepted share", () => {
    for (let gates_n = LIMITS.gates_n[0]; gates_n <= LIMITS.gates_n[1]; gates_n += 4)
      for (let closed_pct = 15; closed_pct <= 35; closed_pct += 5) {
        const s: OnTimeSettings = { ...S, gates_n, closed_pct }, { open, closed } = gameFacts(s), { gates } = gamePlan(s), at = gates.flatMap((g, i) => (g.closed ? [i] : []));
        expect([gates.length, at.length]).toEqual([gates_n, closed]);
        const between = at.slice(1).map((x, i) => x - at[i]! - 1), [least, most] = openBetween(open, closed);
        expect(Math.min(...between)).toBeGreaterThanOrEqual(least);
        expect(Math.max(...between)).toBeLessThanOrEqual(most);
      }
  });
  it("look the same until 0.7 seconds before the ship arrives", () => {
    const run = new Run(gamePlan(S), S.swing_s), at = (t: number) => run.update(t);
    expect([at(10).type, at(6000).type, at(51_000)]).toEqual(["intro", "line", { type: "intro", part: 2 }]);
    expect(at(55_100)).toMatchObject({ type: "gates", at: 0, told: false, left_s: 1.4 });
    expect(at(55_810)).toMatchObject({ at: 0, told: true });
    expect(at(56_800)).toMatchObject({ at: 1, told: false });
    expect([at(235_300).type, at(235_400).type]).toEqual(["gates", "over"]);
  });
});

describe("what a press means", () => {
  const gate = (closed: boolean, presses: number[], more: Partial<GateRecord> = {}): GateRecord => ({ closed, half: 1, tell: 0, drawn: 0, due: 700, presses, ...more });
  it.each([
    ["open, pressed as the ship arrives", gate(false, [20]), "caught"],
    ["open, pressed 0.4 seconds late", gate(false, [400]), "caught"],
    ["open, pressed later", gate(false, [450]), "missed"],
    ["open, not pressed", gate(false, []), "missed"],
    ["open, pressed too soon after the change", gate(false, [-600, 0]), "early"],
    ["closed, not pressed", gate(true, []), "left"],
    ["closed, pressed", gate(true, [-300]), "pressed"],
    ["closed, pressed when it is long gone", gate(true, [500]), "left"],
    ["seen to change too late", gate(true, [], { drawn: 60 }), "not_counted"],
    ["interrupted", gate(false, [0], { cut: true }), "not_counted"],
  ] as Array<[string, GateRecord, string]>)("%s", (_n, g, is) => expect(outcomeOf(g, gate(false, [0]))).toBe(is));
  it("a very early press at a closed gate may belong to the open one before it", () => {
    expect(outcomeOf(gate(true, [-600]), gate(false, []))).toBe("unclear");
    expect(outcomeOf(gate(true, [-600]), gate(false, [0]))).toBe("early");
  });
  it("a press before a gate changes belongs to the one before", () => {
    const run = new Run(gamePlan(S), S.swing_s);
    run.update(55_810);
    expect([run.press(55_700), run.press(56_500), run.press(57_200)]).toEqual([null, run.gates[0], run.gates[0]]);
    expect(run.gates[0]!.presses).toEqual([0, 700]);
  });
});

describe("the measures", () => {
  it("a player who does all of it", () => {
    const s = sum(play(gamePlan(S), () => 0, good));
    expect(s).toMatchObject({ enough: true, unclear: 0, early: 0, not_counted: 0, extra: 0, all: { closed: 30, pressed: 0, open: 90, missed: 0, median_ms: 40, spread_ms: 0 }, second_half: { closed: 15, open: 45 } });
  });
  it("someone who presses at every gate", () => {
    const s = sum(play(gamePlan(S), () => 0, (_c, i) => (i % 2 ? 30 : -30)));
    expect([s.all.pressed, s.all.missed, s.all.spread_ms! > 25]).toEqual([30, 0, true]);
  });
  it("someone who never presses gets no time", () => {
    const s = sum(play(gamePlan(S), () => 0, () => null));
    expect([s.all.pressed, s.all.missed, s.all.median_ms]).toEqual([0, 90, null]);
  });
  it("an interrupted gate is left out", () => {
    const s = sum(play(gamePlan(S), () => 0, good, [100_000]));
    expect([s.not_counted, s.all.open + s.all.closed]).toEqual([1, 119]);
  });
});

describe("the practice", () => {
  it("passes with 5 open gates caught and 2 closed ones left alone", () => {
    for (const r of [0, 1, 2]) {
      const plan = practicePlan(S, r), go = (press: Parameters<typeof play>[2]) => passed(play(plan, () => 0, press).gates, S);
      expect([plan.gates.length, plan.gates.filter((g) => g.closed).length]).toEqual([10, 3]);
      expect([go(good), go(() => 0), go(() => null)]).toEqual([true, false, false]);
    }
  });
});

describe("the settings", () => {
  const codes = (x: object) => checkSettings({ ...S, ...x }).errors.map((e) => `${e.field}:${e.code}`);
  it("accepts the starting values and refuses what does not fit", () => {
    expect(codes({})).toEqual([]);
    expect(codes({ gates_n: 118 })).toEqual(["gates_n:not_by_four"]);
    expect(codes({ gates_n: 100, every_s: 1.3, tell_s: 1 })).toEqual(["tell_s:too_close"]);
    expect(codes({ gates_n: 100, every_s: 1.3, tell_s: 0.9 })).toEqual([]);
    expect(checkSettings({ ...S, line_s: 60 }).errors).toEqual([{ code: "game_too_long", field: "game", n: 15 }]);
    expect(codes({ line_s: 5, other: 1 })).toEqual(["other:not_a_choice", "line_s:out_of_range"]);
    expect(checkSettings([]).errors[0]!.code).toBe("not_a_choice");
  });
  it("a game with settings that can't be used runs with the starting values", () => {
    expect(onTimeSettings({ ...S, line_s: 1 })).toBe(S);
    expect(onTimeSettings({ ...S, line_s: 40 }).line_s).toBe(40);
  });
});

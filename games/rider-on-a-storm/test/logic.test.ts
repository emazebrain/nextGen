import { describe, expect, it } from "vitest";
import { buildCourse, heading, LINE_REACH, lineX, partAt } from "../src/course.ts";
import { REACH, RideEngine, type RideEvent } from "../src/engine.ts";
import { STEADY_FROM, summarise } from "../src/report.ts";
import { checkSettings, DEFAULT_SETTINGS, obstaclesPerStretch, riderSettings, sessionSeconds, slotsPerSprint, sprintFacts, sprintsThatFit, timetable, type RiderSettings } from "../src/settings.ts";

const S = DEFAULT_SETTINGS;
const with_ = (x: Partial<RiderSettings>): RiderSettings => ({ ...structuredClone(S), ...x });
const codes = (x: Partial<RiderSettings>) => checkSettings(with_(x)).errors.map((e) => e.code);

/** Rides to the end of the session. The driver picks where to be; answers come after `think` seconds. */
function ride(settings: RiderSettings, driver: (e: RideEngine) => number | null, think = 2, pick: (options: number[], correct: number) => number | null = (_, c) => c) {
  const e = new RideEngine({ settings, seed: 1 });
  const events: RideEvent[] = [];
  let pitFor = 0;
  const end = sessionSeconds(settings);
  while (e.clock < end - 1e-6 && e.phase !== "done") {
    if (e.phase === "pit" && (pitFor += 1 / 30) >= think) {
      const value = pick(e.pit!.options, e.record().sprints.at(-1)!.correct);
      if (value !== null) { events.push(...e.answer(value)); pitFor = 0; }
    }
    if (e.phase === "ride") pitFor = 0;
    events.push(...e.update(1 / 30, { target: driver(e) }));
  }
  return { e, events, record: e.record(), sum: summarise(e.record()) };
}
const middle = () => 0;
const clamp = (x: number) => Math.max(-6, Math.min(6, x));
/** Stays on the line, follows the tokens, and leaves for the roomier side `react` seconds after an obstacle appears. */
const driver = (react: (id: number) => number) => (e: RideEngine) => {
  if (e.segment.kind === "line") return lineX(e.course.line!, e.at);
  const o = e.course.obstacles.find((x) => x.at > e.at && e.inView(x));
  if (o) { if (S.warn_s - (o.at - e.at) < react(o.id)) return null; const x = e.obstacleX(o), side = x > 0 ? -1 : 1; return x + side * (REACH[o.type] + 0.35); }
  const t = e.course.tokens.find((x) => x.at > e.at);
  return t ? t.x : 0;
};

const careful = driver(() => 0.5);

describe("settings", () => {
  it("the starting values are the approved plan and pass without a warning", () => {
    expect(checkSettings(S)).toEqual({ errors: [], warnings: [] });
    expect(slotsPerSprint(S)).toBe(16);
    expect(S.sprints.map((_, i) => [sprintFacts(S, i).objects, sprintFacts(S, i).distractors])).toEqual([[9, 7], [10, 6], [8, 8], [9, 7]]);
    for (const k of ["objects", "decoys"] as const) for (let q = 0; q < 4; q++) expect(S.sprints.reduce((n, r) => n + r[k][q]!, 0)).toBe(k === "objects" ? 9 : 7);
    expect(sprintsThatFit(S)).toBe(4);
    expect(timetable(S).map((r) => `${r.part} ${r.from_s}-${r.to_s}`)).toEqual(["line 0-45", "free 45-75", "sprint 75-112", "pit 112-127", "sprint 127-164", "pit 164-179", "sprint 179-216", "pit 216-231", "sprint 231-268", "pit 268-283", "extra 283-285"]);
  });
  it("four sprints of 45 seconds fit only without the ride without counting", () => {
    expect(sprintsThatFit({ ...S, sprint_s: 45 })).toBe(3);
    expect(codes({ sprint_s: 45 })).toContain("sprints_dont_fit");
    expect(sprintsThatFit({ ...S, sprint_s: 45, free_ride_s: 0 })).toBe(4);
    const r = checkSettings(with_({ sprint_s: 45, free_ride_s: 0 }));
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(["empty_places", "empty_places", "empty_places", "empty_places", "no_free_ride"]);
  });
  it("refuses counts outside the share limits, too many items, and values out of range", () => {
    const row = (objects: number[], decoys: number[]) => ({ sprints: S.sprints.map((r, i) => (i ? r : { ...r, objects, decoys })) }) as unknown as Partial<RiderSettings>;
    expect(codes(row([1, 1, 1, 1], [3, 3, 3, 3]))).toEqual(["share_outside"]);
    expect(codes(row([6, 6, 2, 1], [2, 2, 2, 2]))).toEqual(["too_many_items"]);
    expect(codes(row([0, 0, 0, 0], [2, 2, 2, 2]))).toEqual(["no_objects"]);
    expect(codes({ game_s: 5000 })).toEqual(["out_of_range"]);
    expect(checkSettings(with_({ obstacles_n: 60 })).errors).toEqual([{ code: "too_many_obstacles", field: "obstacles_n", n: 53 }]);
    // Settings from before the opening existed are not played: they lack its numbers.
    const { line_s: _l, line_cross_s: _c, obstacles_n: _o, warn_s: _w, ...old } = S;
    expect(checkSettings(old).errors.map((e) => e.field)).toEqual(["line_s", "line_cross_s", "obstacles_n", "warn_s"]);
    expect(codes({ speed_max: 10, speed_start: 40 })).toEqual(["speed_order"]);
    expect(codes({ obstacles: { meteor: false, block: false, alien: false } })).toEqual(["no_obstacles"]);
    expect(codes({ sprints: [{ ...S.sprints[0]!, distractors: ["rocket.red"] }, ...S.sprints.slice(1)] })).toEqual(["distractor_is_object"]);
    expect(codes({ nonsense: 1 } as never)).toEqual(["not_a_choice"]);
    for (const x of [null, 3, "x", {}, [], { sprints: [null] }]) expect(checkSettings(x).errors.length).toBeGreaterThan(0);
    expect(riderSettings({ game_s: 1 })).toEqual(S);
  });
});

describe("course", () => {
  const c = buildCourse(S, 1);
  it("is the same for the same seed", () => {
    expect(buildCourse(S, 1)).toEqual(c);
    expect(buildCourse(S, 2)).not.toEqual(c);
  });
  it("turns 60% of the time, as much left as right in every stretch, by at most 60 degrees", () => {
    for (const s of c.segments.slice(1)) {
      const t = c.turns.filter((x) => x.from >= s.from && x.to <= s.to + 1e-6);
      const time = (d: number) => t.filter((x) => x.dir === d).reduce((n, x) => n + x.to - x.from, 0);
      expect(time(-1)).toBeCloseTo(time(1), 5);
      expect((time(-1) + time(1)) / (s.to - s.from)).toBeCloseTo(0.6, 5);
      expect(heading(c.turns, s.to)).toBeCloseTo(0, 5);
    }
    for (const t of c.turns) expect(t.angle).toBeLessThanOrEqual(Math.PI / 3 + 1e-9);
  });
  it("shows exactly what the table says, one thing at a time", () => {
    c.segments.filter((s) => s.kind === "sprint").forEach((s, i) => {
      for (let q = 0; q < 4; q++) {
        expect(s.items.filter((x) => x.counts && x.quarter === q).length).toBe(S.sprints[i]!.objects[q]);
        expect(s.items.filter((x) => !x.counts && x.quarter === q).length).toBe(S.sprints[i]!.decoys[q]);
      }
      s.items.forEach((x, k) => k && expect(x.from).toBeGreaterThanOrEqual(s.items[k - 1]!.to - 1e-9));
      expect(s.items[0]!.from).toBeGreaterThanOrEqual(s.from + 5);
      expect(s.items.at(-1)!.to).toBeLessThanOrEqual(s.to);
    });
  });
  it("has 48 obstacles before the extra sprint, 24 on each side, even in every stretch and on every kind of path", () => {
    expect(obstaclesPerStretch(S)).toEqual([8, 10, 10, 10, 10]);
    const main = c.obstacles.filter((o) => !o.extra);
    expect(main.length).toBe(48);
    const left = (a: typeof main) => a.filter((o) => o.x < 0).length;
    expect(left(main)).toBe(24);
    for (const s of c.segments.slice(1, 6)) { const here = main.filter((o) => o.at > s.from && o.at < s.to); expect(left(here)).toBe(here.length / 2); }
    for (const part of ["left", "right", "straight"] as const) {
      const here = main.filter((o) => o.part === part);
      expect(here.length).toBeGreaterThanOrEqual(8);
      expect(Math.abs(2 * left(here) - here.length)).toBeLessThanOrEqual(2);
      for (const o of here) expect(partAt(c.turns, o.at)).toBe(part);
    }
  });
  it("shows no token or helper while an obstacle is in view, and one obstacle at a time", () => {
    for (const s of [S, with_({ obstacles_n: 52 }), with_({ warn_s: 1, obstacles_n: 76 })]) {
      const course = buildCourse(s, 1);
      expect(checkSettings(s).errors).toEqual([]);
      const extras = [...course.tokens, ...course.helpers];
      for (const seg of course.segments.slice(1)) {
        const here = course.obstacles.filter((o) => o.at > seg.from && o.at < seg.to);
        here.forEach((o, i) => {
          expect(o.at - s.warn_s).toBeGreaterThanOrEqual(i ? here[i - 1]!.at + 0.7 : seg.from + 0.5);
          expect(extras.filter((t) => t.at >= o.at - s.warn_s && t.from < o.at)).toEqual([]);
        });
      }
    }
  });
  it("opens with a line on a straight, empty path that swings to both sides, slowly", () => {
    const l = c.line!, xs = Array.from({ length: 451 }, (_, i) => lineX(l, i / 10));
    expect(xs[0]).toBeCloseTo(0);
    expect(Math.max(...xs.map(Math.abs))).toBeCloseTo(LINE_REACH, 1);
    expect(Math.min(Math.max(...xs), -Math.min(...xs))).toBeGreaterThan(LINE_REACH * 0.9);
    expect(Math.max(...xs.slice(1).map((x, i) => Math.abs(x - xs[i]!) * 10))).toBeLessThan(6);
    for (const x of [...c.turns.map((t) => t.from), ...c.obstacles.map((o) => o.at - S.warn_s), ...c.tokens.map((t) => t.from), ...c.helpers.map((h) => h.from)]) expect(x).toBeGreaterThan(45);
  });
});

describe("the ride", () => {
  const good = ride(S, careful);
  it("a careful rider avoids nearly everything, speeds up and gets four questions", () => {
    expect(good.sum.avoided.share!).toBeGreaterThan(0.9);
    expect(good.sum.tokens.share!).toBeGreaterThan(0.7);
    expect(good.record.top_kph).toBeGreaterThanOrEqual(30);
    expect(good.record.top_kph).toBeLessThanOrEqual(S.speed_max + 15);
    expect(good.sum.counting).toEqual({ asked: 4, answered: 4, correct: 4, off_by: 0 });
    // Answering in 2 seconds saves time, which goes to a fifth sprint without a question.
    expect(good.e.segment.kind).toBe("extra");
    expect(good.record.obstacles.some((o) => o.sprint === 5)).toBe(true);
    expect(good.e.clock).toBeCloseTo(285, 1);
  });
  it("staying in the middle hits things, and speed never falls below the starting speed", () => {
    const r = ride(S, middle);
    expect(r.sum.avoided.n).toBe(0); // every obstacle is in the way
    expect(r.sum.reactions).toEqual({ of: 48, n: 0, median_ms: null, spread_ms: null });
    for (const s of r.record.speed) expect(s.kph).toBeGreaterThanOrEqual(S.speed_start);
  });
  it("an unanswered question is saved as unanswered and the ride goes on at the planned second", () => {
    const r = ride(S, careful, 0, () => null);
    expect(r.record.sprints.map((s) => s.answer)).toEqual([null, null, null, null]);
    expect(r.sum.counting).toEqual({ asked: 4, answered: 0, correct: 0, off_by: null });
    expect(r.e.segment.n).toBe(5);
    expect(r.e.at).toBeCloseTo(75 + 4 * 37 + 2, 1);
  });
  it("offers the right number, one more, one less and one clearly wrong", () => {
    for (const s of good.record.sprints) {
      expect(new Set(s.options).size).toBe(4);
      for (const n of [s.correct, s.correct + 1, s.correct - 1]) expect(s.options).toContain(n);
      expect(s.options.some((o) => Math.abs(o - s.correct) >= 4 && o >= 0)).toBe(true);
    }
  });
  it("restarts 20 kph slower after a pit stop, never below the start", () => {
    const e = good.record.speed;
    e.forEach((c, i) => { if (c.cause === "pit_stop") expect(c.kph).toBe(Math.max(S.speed_start, e[i - 1]!.kph - 20)); });
    expect(e.some((c) => c.cause === "pit_stop")).toBe(true);
  });
  it("can finish the sprint it is in instead of stopping exactly", () => {
    const s = with_({ end: "finish_sprint", extra_question: true });
    const r = ride(s, careful);
    expect(r.e.phase).toBe("done");
    expect(r.e.clock).toBeGreaterThanOrEqual(285);
    // The sprint running at 4:45 is finished, and so is its question.
    expect(r.e.at).toBeCloseTo(r.e.segment.to, 5);
    expect(r.record.sprints.length).toBe(r.e.segment.n);
    expect(r.record.sprints.at(-1)!.answer).toBe(r.record.sprints.at(-1)!.correct);
  });
  it("without a fifth sprint the ride ends after the last question", () => {
    const r = ride(with_({ extra_sprint: false }), careful);
    expect(r.e.phase).toBe("done");
    expect(r.e.clock).toBeCloseTo(75 + 4 * 39, 0);
  });
  it("without a ride without counting that measure is left out", () => {
    const r = ride(with_({ free_ride_s: 0 }), careful);
    expect(r.sum.without_counting).toBeNull();
    expect(good.sum.without_counting!.of).toBe(8);
  });
  it("comparisons by color use the sprints with that kind of distractor", () => {
    const r = ride(S, careful, 1, (o, c) => o.find((x) => x === c + 1) ?? c);
    expect(r.sum.same_object).toEqual({ asked: 2, answered: 2, correct: 0, off_by: 1 });
    expect(r.sum.other_object.asked).toBe(2);
  });
  it("nothing is lost: every obstacle on the way is recorded once", () => {
    const passed = good.e.course.obstacles.filter((o) => o.at <= good.e.at);
    expect(good.record.obstacles.length).toBe(passed.length);
  });
});

describe("what obstacles and helpers do", () => {
  /** Rides straight into (or past) things of one type, with helpers taken or left. */
  const only = (type: "meteor" | "block" | "alien", x: Partial<RiderSettings> = {}) => with_({ obstacles: { meteor: type === "meteor", block: type === "block", alien: type === "alien" }, tokens_per_step: 5, speed_step: 20, ...x });
  const into = (e: RideEngine) => { const o = e.course.obstacles.find((x) => x.at > e.at)!; return o.at - e.at < 1.15 ? e.obstacleX(o) : e.course.tokens.find((t) => t.at > e.at)!.x; };
  it("a meteor takes 10 kph, a road block 5 and a narrow path for 10 seconds, an alien no speed", () => {
    for (const [type, loss] of [["meteor", 10], ["block", 5]] as const) {
      const r = ride(only(type, { pack_protects: { meteor: false, block: false, alien: false } }), into);
      const at = r.record.speed.findIndex((s) => s.cause === type && s.kph > S.speed_start);
      expect(r.record.speed[at - 1]!.kph - r.record.speed[at]!.kph).toBe(loss);
      expect(r.record.narrow.length > 0).toBe(type === "block");
      if (type === "block") for (const n of r.record.narrow) expect(n.to_s - n.from_s).toBeGreaterThanOrEqual(9.99);
    }
    const r = ride(only("alien"), into);
    expect(r.record.speed.some((s) => s.cause === "alien")).toBe(false);
    expect(r.record.packs.stolen).toBeGreaterThan(0);
    expect(r.record.packs.used).toBe(0);
  });
  it("a healing pack takes the crash", () => {
    const r = ride(only("meteor"), into);
    expect(r.record.packs.used).toBeGreaterThan(0);
    expect(r.record.obstacles.filter((o) => o.outcome === "protected").length).toBe(r.record.packs.used);
    expect(r.record.packs.used).toBeLessThanOrEqual(r.record.packs.collected);
  });
  it("a ramp jumps over the gap and lands before the next obstacle appears", () => {
    const r = ride(S, careful);
    const ramps = r.record.helpers.filter((h) => h.type === "ramp" && h.collected).length;
    expect(ramps).toBeGreaterThan(0);
    expect(r.record.obstacles.some((o) => o.outcome === "jumped")).toBe(false);
    for (const h of r.e.course.helpers.filter((x) => x.type === "ramp")) {
      const next = r.e.course.obstacles.find((o) => o.at > h.at)!;
      expect(h.at + 0.8).toBeLessThanOrEqual(next.at - S.warn_s + 0.15);
    }
  });
  it("on a narrow path there is always a way past, and the obstacle is still in the way", () => {
    let least = Infinity, seen = 0;
    for (const stand of [-3.8, -1, -0.3, 0, 0.3, 1, 3.8]) {
      const e = new RideEngine({ settings: only("block", { pack_protects: { meteor: false, block: false, alien: false } }), seed: 1 });
      while (e.clock < 280 && e.phase !== "done") {
        if (e.phase === "pit") e.answer(e.pit!.options[0]!);
        e.update(1 / 20, { target: stand });
        const o = e.course.obstacles.find((x) => x.at > e.at && e.inView(x));
        if (!o || o.at - e.at < 0.1) continue;
        expect(Math.abs(e.obstacleX(o) - e.x)).toBeLessThan(REACH.block);
        if (e.narrowUntil < o.at + 0.6) continue;
        seen++;
        least = Math.min(least, Math.max(e.obstacleX(o) - REACH.block + 2, 2 - (e.obstacleX(o) + REACH.block)));
      }
    }
    expect(seen).toBeGreaterThan(1000);
    expect(least).toBeGreaterThanOrEqual(0.9 - 1e-9);
  });
});

describe("the measures", () => {
  const jitter = (id: number) => 0.45 + ((id * 7) % 10) / 40;
  const r = ride(S, driver(jitter));
  it("times nearly every one of the 48 to when the move began, the same at any speed", () => {
    expect(r.sum.reactions.of).toBe(48);
    expect(r.sum.reactions.n).toBeGreaterThanOrEqual(44);
    for (const [i, o] of r.record.obstacles.entries()) if (o.reaction_ms !== null) expect(Math.abs(o.reaction_ms - jitter(i) * 1000)).toBeLessThanOrEqual(50);
    expect(r.record.top_kph).toBeGreaterThan(30);
    expect(r.sum.reactions_by_side.left.of).toBeGreaterThanOrEqual(20);
    expect(r.sum.reactions_by_side.right.of).toBeGreaterThanOrEqual(20);
  });
  it("says how much they vary only from 40 clear reactions on, and leaves the extra sprint out", () => {
    expect(r.sum.reactions.spread_ms!).toBeGreaterThan(50);
    expect(r.sum.reactions.spread_ms!).toBeLessThan(90);
    const some = r.record.obstacles.filter((o) => !o.extra).map((o, i) => ({ ...o, reaction_ms: i < STEADY_FROM - 1 ? 500 : null }));
    expect(summarise({ ...r.record, obstacles: some }).reactions).toEqual({ of: 48, n: 39, median_ms: 500, spread_ms: null });
    expect(r.record.obstacles.some((o) => o.extra)).toBe(true);
  });
  it("a move that began before the obstacle appeared, or a pause, gives no time", () => {
    // Always on the move: never still when something appears.
    const swinging = ride(S, (e) => (e.segment.kind === "line" ? 0 : Math.sin(e.at * 1.2) * 3.8));
    expect(swinging.sum.reactions.n).toBeLessThan(25);
    const e = new RideEngine({ settings: with_({ line_s: 0 }), seed: 1 });
    while (!e.inView(e.course.obstacles[0]!)) e.update(1 / 60, { target: 0 });
    e.update(0.3, { target: 0 });
    e.interrupt();
    e.update(1.9, { target: 3 });
    expect(e.record().obstacles[0]!.reaction_ms).toBeNull();
    expect(e.record().interruptions).toBe(1);
  });
  it("measures the distance from the line as a share of the path, after three seconds to reach it", () => {
    expect(r.record.line!.x.length).toBe(421);
    expect(r.sum.off_line!).toBeLessThan(0.01);
    const beside = ride(S, (e) => (e.segment.kind === "line" ? clamp(lineX(e.course.line!, e.at) + 1.28) : 0));
    expect(beside.sum.off_line!).toBeGreaterThan(0.08);
    expect(beside.sum.off_line!).toBeLessThan(0.101);
    expect(ride(with_({ line_s: 0 }), careful).sum.off_line).toBeNull();
    expect(r.record.speed.every((x) => x.at_s > 45)).toBe(true);
  });
});

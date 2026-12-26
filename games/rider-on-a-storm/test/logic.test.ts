import { describe, expect, it } from "vitest";
import { buildCourse, heading, partAt } from "../src/course.ts";
import { lookAhead, REACH, RideEngine, type RideEvent } from "../src/engine.ts";
import { summarise } from "../src/report.ts";
import { checkSettings, DEFAULT_SETTINGS, riderSettings, sessionSeconds, slotsPerSprint, sprintFacts, sprintsThatFit, timetable, type RiderSettings } from "../src/settings.ts";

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
/** Follows the tokens, and leaves for the free side when an obstacle in view is in the way. */
const careful = (e: RideEngine) => {
  const o = e.course.obstacles.find((x) => x.at > e.at && e.inView(x));
  if (o && o.at - e.at < 0.9) { const x = e.obstacleX(o), side = x > 0 ? -1 : 1; return x + side * (REACH[o.type] + 0.35); }
  const t = e.course.tokens.find((x) => x.at > e.at);
  return t ? t.x : 0;
};

describe("settings", () => {
  it("the starting values are the approved plan and pass without a warning", () => {
    expect(checkSettings(S)).toEqual({ errors: [], warnings: [] });
    expect(slotsPerSprint(S)).toBe(16);
    expect(S.sprints.map((_, i) => [sprintFacts(S, i).objects, sprintFacts(S, i).distractors])).toEqual([[9, 7], [10, 6], [8, 8], [9, 7]]);
    for (const k of ["objects", "decoys"] as const) for (let q = 0; q < 4; q++) expect(S.sprints.reduce((n, r) => n + r[k][q]!, 0)).toBe(k === "objects" ? 9 : 7);
    expect(sprintsThatFit(S)).toBe(4);
    expect(timetable(S).map((r) => `${r.part} ${r.from_s}-${r.to_s}`)).toEqual(["free 0-30", "sprint 30-67", "pit 67-82", "sprint 82-119", "pit 119-134", "sprint 134-171", "pit 171-186", "sprint 186-223", "pit 223-238", "extra 238-240"]);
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
    for (const s of c.segments) {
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
  it("puts about one obstacle every 3 seconds, on both sides and on every kind of path", () => {
    const played = c.obstacles.filter((o) => o.at < 30 + 4 * 37);
    expect(played.length).toBeGreaterThanOrEqual(52);
    expect(played.length).toBeLessThanOrEqual(64);
    for (const part of ["left", "right", "straight"] as const) {
      const here = played.filter((o) => o.part === part);
      expect(here.length).toBeGreaterThanOrEqual(12);
      expect(Math.abs(here.filter((o) => o.x < 0).length - here.filter((o) => o.x > 0).length)).toBeLessThanOrEqual(1);
      for (const o of here) expect(partAt(c.turns, o.at)).toBe(part);
    }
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
    expect(good.sum.reactions).toBeGreaterThan(5);
    // Answering in 2 seconds saves time, which goes to a fifth sprint without a question.
    expect(good.e.segment.kind).toBe("extra");
    expect(good.record.obstacles.some((o) => o.sprint === 5)).toBe(true);
    expect(good.e.clock).toBeCloseTo(240, 1);
  });
  it("staying in the middle hits things, and speed never falls below the starting speed", () => {
    const r = ride(S, middle);
    expect(r.sum.avoided.share!).toBeLessThan(0.8);
    expect(r.sum.avoided.share!).toBeGreaterThan(0.2);
    expect(r.sum.reactions).toBe(0);
    for (const s of r.record.speed) expect(s.kph).toBeGreaterThanOrEqual(S.speed_start);
  });
  it("an unanswered question is saved as unanswered and the ride goes on at the planned second", () => {
    const r = ride(S, careful, 0, () => null);
    expect(r.record.sprints.map((s) => s.answer)).toEqual([null, null, null, null]);
    expect(r.sum.counting).toEqual({ asked: 4, answered: 0, correct: 0, off_by: null });
    expect(r.e.segment.n).toBe(5);
    expect(r.e.at).toBeCloseTo(30 + 4 * 37 + 2, 1);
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
    expect(r.e.clock).toBeGreaterThanOrEqual(240);
    // The sprint running at 4:00 is finished, and so is its question.
    expect(r.e.at).toBeCloseTo(r.e.segment.to, 5);
    expect(r.record.sprints.length).toBe(r.e.segment.n);
    expect(r.record.sprints.at(-1)!.answer).toBe(r.record.sprints.at(-1)!.correct);
  });
  it("without a fifth sprint the ride ends after the last question", () => {
    const r = ride(with_({ extra_sprint: false }), careful);
    expect(r.e.phase).toBe("done");
    expect(r.e.clock).toBeCloseTo(30 + 4 * 39, 0);
  });
  it("without a ride without counting that measure is left out", () => {
    const r = ride(with_({ free_ride_s: 0 }), careful);
    expect(r.sum.without_counting).toBeNull();
    expect(good.sum.without_counting!.of).toBeGreaterThanOrEqual(8);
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
  it("a ramp jumps the next obstacle, which then says nothing about steering", () => {
    const r = ride(only("meteor"), into);
    const jumped = r.record.obstacles.filter((o) => o.outcome === "jumped").length;
    expect(jumped).toBe(r.record.helpers.filter((h) => h.type === "ramp" && h.collected).length);
    expect(jumped).toBeGreaterThan(0);
    expect(r.sum.avoided.of).toBe(r.record.obstacles.length - jumped);
  });
  it("on a narrow path there is always a way past", () => {
    const e = new RideEngine({ settings: only("block"), seed: 1 });
    e.update(8);
    e.narrowFrom = e.at; e.narrowUntil = 1000;
    let least = Infinity;
    while (e.at < 60 && e.phase === "ride") {
      e.update(1 / 20);
      for (const o of e.course.obstacles) if (o.at > e.at + 0.5 && e.inView(o) && o.at > 12) least = Math.min(least, Math.max(e.obstacleX(o) - REACH.block + 2, 2 - (e.obstacleX(o) + REACH.block)));
      if (e.phase !== "ride") break;
    }
    expect(least).toBeGreaterThanOrEqual(0.9 - 1e-9);
  });
  it("things come into view later at higher speed", () => {
    expect(lookAhead(10)).toBe(4);
    expect(lookAhead(60)).toBeLessThan(2);
    expect(lookAhead(100)).toBe(1.5);
  });
});

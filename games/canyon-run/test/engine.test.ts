import { describe, expect, it } from "vitest";
import { seeded } from "@emb/game-sdk/random";
import { ANIMAL_S, raceSettings, type RaceSettings } from "@emb/game-sdk/race/config";
import { RaceEngine, type Controls, type RaceEvent } from "@emb/game-sdk/race/engine";
import { obstacleRow, signRow, summarise, type RaceLog } from "@emb/game-sdk/race/metrics";
import { Road } from "@emb/game-sdk/race/road";
import { CAST } from "../src/cast.ts";
import { PICTURE_SETS } from "../src/pictures.ts";

const IDLE: Controls = { steer: 0, press: false, gas: true, brake: false };
const settings = (own: Record<string, unknown> = {}, p: Record<string, unknown> = {}): RaceSettings =>
  raceSettings({ difficulty: 3, hemisphere: "left", session_mode: "timed", duration_s: 180, ...p, ...Object.fromEntries(Object.entries(own).map(([k, v]) => [`canyon_run.${k}`, v])) }, "canyon_run", PICTURE_SETS);
type Driver = (e: RaceEngine) => Partial<Controls>;
/** Steers around what is in the way and answers signs as told. */
const good: Driver = (e) => {
  const o = e.obstacles.filter((x) => !x.done && e.time - x.shownAt > 0.4).sort((a, b) => a.s - b.s)[0], sign = e.signs.find((s) => s.shownAt !== null && !s.done && s.answerMs === null);
  const away = o && Math.abs(o.to - e.car.u) < o.r + 1.7;
  return { steer: away ? (e.car.u < o.to ? -1 : 1) : !o && Math.abs(e.car.u) > 2 ? -Math.sign(e.car.u) * 0.5 : 0, press: !!sign && sign.go && e.time - sign.shownAt! > 0.5 };
};
function race(s: RaceSettings, drive: Driver, seconds = 180, seed = 5) {
  const e = new RaceEngine(s, new Road(s.bends), CAST, seeded(seed)), events: Array<RaceEvent & { t: number }> = [], log: RaceLog = { obstacles: [], signs: [], animals: [] };
  let widest = 0, straight = true;
  for (let i = 0; i < seconds * 60; i++) {
    for (const x of e.update(1 / 60, { ...IDLE, ...drive(e) })) {
      events.push({ ...x, t: e.time });
      if (x.type === "obstacle_done") log.obstacles.push(obstacleRow(x.obstacle));
      if (x.type === "sign_done") log.signs.push(signRow(x.sign));
      if (x.type === "animal") log.animals.push({ t_ms: Math.round(x.animal.shownAt * 1000), kind: x.animal.kind, side: x.animal.side });
    }
    widest = Math.max(widest, Math.abs(e.car.u));
    if (e.animal && e.animal.k <= 0.75 && !e.road.straight(e.car.s, 5)) straight = false;
  }
  return { e, events, log, widest, straight, m: summarise(log, e) };
}

describe("the race", () => {
  it.each([1, 2, 3, 4, 5])("can be driven well at level %i, and obstacles are always in the way", (difficulty) => {
    const s = settings({}, { difficulty }), well = race(s, good), idle = race(s, () => ({}));
    expect(well.m.obstacles_avoided).toBeGreaterThan(0.85);
    expect(well.m.go_caught).toBe(1);
    expect(well.m.no_go_held).toBe(1);
    expect(well.m.on_road).toBeGreaterThan(0.9);
    expect(well.e.place).toBe(1);
    expect(idle.m.obstacles_avoided).toBeLessThan(0.2);
    expect(idle.m.on_road).toBeGreaterThan(0.95);
    expect(idle.e.place).toBeGreaterThan(4);
  });
  it("starts last and moves up only by driving well", () => {
    expect(new RaceEngine(settings(), new Road("equal"), CAST, seeded(1)).place).toBe(6);
    expect(new RaceEngine(settings({ rivals: 2 }), new Road("equal"), CAST, seeded(1)).place).toBe(3);
  });
  it("sends three of four obstacles from the chosen side, and one in four signs is no-go", () => {
    const { log } = race(settings(), good, 600), r = log.obstacles.filter((o) => o.side === "R").length / log.obstacles.length, no = log.signs.filter((s) => !s.go).length / log.signs.length;
    expect(r).toBeGreaterThan(0.7);
    expect(r).toBeLessThan(0.8);
    expect(no).toBeGreaterThan(0.2);
    expect(no).toBeLessThan(0.3);
    const cold = race(settings({}, { hemisphere: "right" }), good, 300).log.obstacles;
    expect(cold.filter((o) => o.side === "L").length / cold.length).toBeGreaterThan(0.65);
    const even = race(settings({ obstacle_side: "equal" }), good, 300).log.obstacles;
    expect(Math.abs(even.filter((o) => o.side === "L").length / even.length - 0.5)).toBeLessThan(0.08);
  });
  it("keeps signs and obstacles apart until level 4", () => {
    expect(race(settings(), good).log.signs.filter((s) => s.with_obstacle).length).toBeLessThanOrEqual(1);
    expect(race(settings({}, { difficulty: 5 }), good).log.signs.some((s) => s.with_obstacle)).toBe(true);
  });
  it("measures a press from the moment the picture shows, and counts a press on a no-go sign as not held", () => {
    const { m, log } = race(settings(), (e) => ({ press: e.signs.some((s) => s.shownAt !== null && !s.done && s.answerMs === null && e.time - s.shownAt > 0.5) }));
    expect(m.go_caught).toBe(1);
    expect(m.no_go_held).toBe(0);
    for (const s of log.signs) expect(s.answer_ms! / 1000).toBeCloseTo(0.5, 1);
    expect(race(settings(), () => ({})).m.go_caught).toBe(0);
  });
  it("shows animals on straight stretches, on both sides, and never near the car", () => {
    const { log, widest } = race(settings(), good, 600);
    expect(log.animals.length).toBeGreaterThan(14);
    expect(Math.abs(log.animals.filter((a) => a.side === "L").length - log.animals.length / 2)).toBeLessThanOrEqual(1);
    // At the speed of the level an animal is gone before the next bend. Much faster, a bend can come first.
    expect(race(settings({ no_speed_limit: false }), good, 600).straight).toBe(true);
    expect(widest).toBeLessThanOrEqual(12.001);
    const { events } = race(settings({ animals: "many" }), good), gone = events.filter((x) => x.type === "animal_gone");
    expect(gone.length).toBeGreaterThan(7);
    for (const g of gone) if (g.type === "animal_gone") expect(g.t - g.animal.shownAt).toBeGreaterThanOrEqual(ANIMAL_S);
    expect(race(settings({}, { difficulty: 1 }), good).log.animals).toHaveLength(0);
  });
  it("switches the signs once, half way, and only when asked", () => {
    const { events, log, e } = race(settings({ rule_switch: true }), good);
    expect(events.filter((x) => x.type === "switch")).toHaveLength(1);
    expect(e.switchedAt).toBeGreaterThan(88);
    expect(log.signs.some((s) => s.after_switch)).toBe(true);
    expect(race(settings(), good).events.some((x) => x.type === "switch")).toBe(false);
  });
  it("holds the road without steering help, and is the same race for the same seed", () => {
    expect(race(settings({ help: "off" }), () => ({}), 60).widest).toBeLessThanOrEqual(12.001);
    expect(race(settings(), good, 60).log).toEqual(race(settings(), good, 60).log);
  });
  it("does not say more than it measured", () => {
    const { m } = race(settings(), () => ({}), 10);
    expect(m.reaction_variability).toBeNull();
    expect(m.obstacle_reaction_ms).toBeNull();
  });
  it("gives the practice one thing of each kind", () => {
    const s = settings(), e = new RaceEngine(s, new Road("equal"), CAST, seeded(3), true), seen: string[] = [];
    for (let i = 0; i < 20 * 60; i++) for (const x of e.update(1 / 60, { ...IDLE, ...good(e) })) if (x.type === "sign_done") seen.push(x.sign.go ? "go" : "no-go"); else if (x.type === "obstacle_done") seen.push("obstacle");
    expect(new Set(seen)).toEqual(new Set(["go", "no-go", "obstacle"]));
  });
});

describe("no speed limit", () => {
  const top = (own: Record<string, unknown>, seconds: number, difficulty = 3) => race(settings(own, { difficulty, duration_s: seconds }), good, seconds);
  it("keeps getting faster while the player drives well, and the car stays on the road", () => {
    for (const d of [1, 3, 5]) {
      const short = top({}, 180, d), long = top({}, 600, d);
      expect(short.e.topSpeed).toBeGreaterThan(top({ no_speed_limit: false }, 180, d).e.topSpeed * 1.25);
      expect(long.e.topSpeed).toBeGreaterThan(short.e.topSpeed * 1.05);
      expect(long.m.on_road).toBeGreaterThan(0.93);
      expect(long.m.obstacles_avoided).toBeGreaterThan(0.9);
    }
  });
  it("loses some of the gain in a crash", () => {
    expect(race(settings(), () => ({})).e.topSpeed).toBeLessThan(top({}, 180).e.topSpeed * 0.7);
  });
  it("can be switched off: the speed then stays that of the level", () => {
    expect(top({ no_speed_limit: false }, 600).e.topSpeed).toBeLessThanOrEqual(Math.ceil(34 * 1.35 * 3.6) + 1);
  });
});

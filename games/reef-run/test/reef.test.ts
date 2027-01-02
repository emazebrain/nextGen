/** The rules are tested in Canyon Run. This is what is different on the water: a softer boat, its own things, the other side. */
import { describe, expect, it } from "vitest";
import { seeded } from "@emb/game-sdk/random";
import { raceSettings } from "@emb/game-sdk/race/config";
import { RaceEngine, type Controls } from "@emb/game-sdk/race/engine";
import { obstacleRow, signRow, summarise, type RaceLog } from "@emb/game-sdk/race/metrics";
import { Road } from "@emb/game-sdk/race/road";
import { ANIMAL_KINDS, CAST, OBSTACLE_KINDS } from "../src/cast.ts";
import { manifest } from "../src/manifest.ts";
import { PICTURE_SETS } from "../src/pictures.ts";
import { swell } from "../src/scene/waves.ts";
import { strings } from "../src/strings.ts";

const settings = (own: Record<string, unknown> = {}, p: Record<string, unknown> = {}) =>
  raceSettings({ difficulty: 3, hemisphere: "right", session_mode: "timed", duration_s: 180, ...p, ...Object.fromEntries(Object.entries(own).map(([k, v]) => [`reef_run.${k}`, v])) }, "reef_run", PICTURE_SETS); // physical-ok: the trained hemisphere
function race(s: ReturnType<typeof settings>, plays = true, seconds = 180) {
  const e = new RaceEngine(s, new Road(s.bends), CAST, seeded(5)), log: RaceLog = { obstacles: [], signs: [], animals: [] };
  let widest = 0;
  for (let i = 0; i < seconds * 60; i++) {
    const o = e.obstacles.filter((x) => !x.done && e.time - x.shownAt > 0.4).sort((a, b) => a.s - b.s)[0], sign = e.signs.find((x) => x.shownAt !== null && !x.done && x.answerMs === null), away = o && Math.abs(o.to - e.car.u) < o.r + 1.7;
    const c: Controls = { gas: true, brake: false, steer: !plays ? 0 : away ? (e.car.u < o.to ? -1 : 1) : !o && Math.abs(e.car.u) > 2 ? -Math.sign(e.car.u) * 0.5 : 0, press: plays && !!sign && sign.go && e.time - sign.shownAt! > 0.5 };
    for (const x of e.update(1 / 60, c)) {
      if (x.type === "obstacle_done") log.obstacles.push(obstacleRow(x.obstacle));
      if (x.type === "sign_done") log.signs.push(signRow(x.sign));
      if (x.type === "animal") log.animals.push({ t_ms: Math.round(x.animal.shownAt * 1000), kind: x.animal.kind, side: x.animal.side });
    }
    widest = Math.max(widest, Math.abs(e.car.u));
  }
  return { e, log, widest, m: summarise(log, e) };
}

describe("the boat race", () => {
  it.each([1, 2, 3, 4, 5])("can be steered well at level %i, and obstacles are always in the way", (difficulty) => {
    const well = race(settings({}, { difficulty })), idle = race(settings({}, { difficulty }), false);
    expect(well.m.obstacles_avoided).toBeGreaterThan(0.85);
    expect(well.m.go_caught).toBe(1);
    expect(well.m.no_go_held).toBe(1);
    expect(well.m.on_road).toBeGreaterThan(0.9);
    expect(well.widest).toBeLessThanOrEqual(12.01);
    expect(idle.m.obstacles_avoided).toBeLessThan(0.1);
  });
  it("sends three of four obstacles from the left, and only things of the sea", () => { // physical-ok: a side of the screen
    const { log } = race(settings({ animals: "many" })), from = log.obstacles.filter((o) => o.side === "L").length / log.obstacles.length;
    expect(from).toBeGreaterThan(0.65);
    expect(from).toBeLessThan(0.9);
    expect(new Set(log.obstacles.map((o) => o.kind))).toEqual(new Set(OBSTACLE_KINDS));
    expect(new Set(log.animals.map((a) => a.kind))).toEqual(new Set(ANIMAL_KINDS));
  });
  it("has no speed limit unless the therapist sets one", () => {
    expect(race(settings()).m.top_speed).toBeGreaterThan(race(settings({ no_speed_limit: false })).m.top_speed as number);
  });
});
describe("its text and settings", () => {
  it("is for the right side only, with the same words in both languages", () => { // physical-ok: the trained hemisphere
    expect(manifest.capabilities.hemispheres).toEqual(["right"]); // physical-ok: the trained hemisphere
    expect(Object.keys(strings.he)).toEqual(Object.keys(strings.en));
    expect(manifest.paramsSchema.properties.sign_pictures!.enum).toEqual([...PICTURE_SETS]);
    expect(JSON.stringify([strings, manifest.summary])).not.toMatch(/\b(car|cars|road|canyon)\b|כביש|מכונית/i);
  });
  it("keeps the waves low enough to see over", () => {
    for (let i = 0; i < 400; i++) expect(Math.abs(swell(i * 3.1, i * 1.7, i * 0.3))).toBeLessThan(0.4);
  });
});

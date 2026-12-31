/** Eye movement during a ride (ADR 0048), on made-up eyes: what is measured, and what must be called unmeasured. */
import { describe, expect, it } from "vitest";
import type { ScreenLog } from "@emb/game-rider-on-a-storm/report";
import { EyeLogger, type EyeLog, type Seen } from "@emb/game-sdk/eyes";
import { ClockMatch, DEG_PER_EYE_WIDTH, DOTS, calibrate, readFace, readGame, readRide, type Calibration, type EyeSample } from "../src/challenge/eye/analysis.ts";
import { MOST_MOMENTS, goalsOf, heatOf, nearOf, placesOf, traceOf } from "../src/challenge/eye/trace.ts";

const SLOPE = 0.35; // gaze per screen width
let noise = 7;
const rnd = () => ((noise = (noise * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
/** Eyes at a place on the screen (0–1), read a little unsteadily. */
const eye = (t: number, x: number, over: Partial<EyeSample> = {}): EyeSample => ({ t, face: true, h: 0.02 + (x - 0.5) * SLOPE + rnd() * 0.01, yaw: 3, blink: 0.05, ...over });
const dots = (at: (x: number) => number, over: Partial<EyeSample> = {}) => DOTS.map((x, i) => ({ x, samples: Array.from({ length: 12 }, (_, k) => eye(i * 1500 + 700 + k * 66, at(x), over)) }));

/** Two minutes of riding: something every 4 s, left and right in turn, on a game clock 5,000 ms behind the app's. */
const SHIFT = 5000;
const log: ScreenLog = {
  items: Array.from({ length: 28 }, (_, i) => ({ from: 4000 + i * 4000, to: 6000 + i * 4000, x: i % 2 ? 0.85 : 0.15, counts: i % 3 !== 0 })),
  parts: [{ from: 0, to: 30_000, part: "left", counting: false }, { from: 30_000, to: 80_000, part: "right", counting: true }, { from: 80_000, to: 120_000, part: "straight", counting: true }],
};
const ride = (where: (t: number) => number, over: (t: number) => Partial<EyeSample> = () => ({}), hz = 20) => Array.from({ length: 120 * hz }, (_, i) => (i * 1000) / hz).map((t) => eye(t + SHIFT, where(t), over(t)));
/** Looks at each thing 400 ms after it appears, for 600 ms. */
const looker = (sides: Array<-1 | 1>) => (t: number) => {
  const item = log.items.find((i) => t >= i.from + 400 && t < i.from + 1000 && sides.includes(i.x < 0.5 ? -1 : 1));
  return item ? 0.5 + (item.x - 0.5) * 0.9 : 0.5;
};
const cal = calibrate(dots((x) => x));

describe("the dot test", () => {
  it("finds the line from gaze to screen place", () => {
    expect(cal).toMatchObject({ ok: true, home_yaw: 3 });
    expect(cal.slope).toBeCloseTo(SLOPE, 1);
    expect(cal.error).toBeLessThan(0.03);
  });
  it("says why when it can't: no face, or eyes that did not follow", () => {
    expect(calibrate(dots((x) => x, { face: false }))).toMatchObject({ ok: false, reason: "face" });
    expect(calibrate(dots((x) => x).map((d) => ({ ...d, samples: d.samples.slice(0, 3) })))).toMatchObject({ ok: false, reason: "slow" });
    expect(calibrate(dots(() => 0.5))).toMatchObject({ ok: false, reason: "spread" });
    expect(calibrate(dots((x) => 1 - x))).toMatchObject({ ok: false, reason: "spread" });
  });
});

describe("the ride", () => {
  it("eyes that go to everything are seen going to both sides, and hardly ever the other way", () => {
    const r = readRide(cal, ride(looker([-1, 1])), log, SHIFT);
    expect(r).toMatchObject({ status: "measured", reason: null, face: 1, facing: 1 });
    for (const s of [r.left!, r.right!]) {
      expect(s).toMatchObject({ shown: 14, not_measured: 0, looked: 14, by_chance: 0 });
      expect(s.time_ms).toBeGreaterThanOrEqual(395);
      expect(s.time_ms).toBeLessThan(460);
    }
  });
  it("objects that follow one another without a pause, as in a real sprint: where the eyes were for the last one is not straight ahead", () => {
    // Two sprints: 5 s of empty sky, then sixteen 2 s objects back to back, more of them on the left.
    const at = [0.2, 0.2, 0.8, 0.2, 0.2, 0.85, 0.15, 0.2, 0.8, 0.2, 0.2, 0.2, 0.8, 0.15, 0.2, 0.8];
    const busy: ScreenLog = {
      items: [0, 52_000].flatMap((s) => at.map((x, i) => ({ from: s + 5000 + i * 2000, to: s + 7000 + i * 2000, x, counts: true }))),
      parts: [0, 52_000].map((s) => ({ from: s, to: s + 37_000, part: "left" as const, counting: true })),
    };
    const follow = (sides: Array<-1 | 1>) => (t: number) => {
      const item = busy.items.find((i) => t >= i.from + 250 && t < i.to + 250 && sides.includes(i.x < 0.5 ? -1 : 1));
      return item?.x ?? 0.5;
    };
    const both = readRide(cal, ride(follow([-1, 1])), busy, SHIFT);
    expect(both.left).toMatchObject({ shown: 22, not_measured: 0, looked: 22, by_chance: 0 });
    expect(both.right).toMatchObject({ shown: 10, not_measured: 0, looked: 10, by_chance: 0 });
    expect(both.right!.time_ms).toBeGreaterThanOrEqual(245);
    expect(both.right!.time_ms).toBeLessThan(310);
    // Someone who follows only one side must not look like someone who follows both a little.
    const one = readRide(cal, ride(follow([-1])), busy, SHIFT);
    expect([one.left!.looked, one.left!.by_chance, one.right!.looked]).toEqual([22, 0, 0]);
  });
  it("tells the sides apart", () => {
    const r = readRide(cal, ride(looker([1])), log, SHIFT);
    expect(r.right!.looked).toBe(14);
    expect(r.left!.looked).toBe(0);
  });
  it("eyes that never move are measured, and not called a look", () => {
    const r = readRide(cal, ride(() => 0.5), log, SHIFT);
    expect(r.status).toBe("measured");
    expect(r.left!.looked + r.right!.looked + r.left!.by_chance + r.right!.by_chance).toBe(0);
    expect(r.left!.time_ms).toBeNull();
  });
  it("eyes that wander on their own show up as looks by chance too, so the numbers can't pass for looking", () => {
    const r = readRide(cal, ride((t) => 0.5 + 0.4 * Math.sin(t / 250)), log, SHIFT);
    expect(r.left!.by_chance).toBeGreaterThan(10);
  });
  it("slow drift in the chair is not a look", () => {
    const r = readRide(cal, ride((t) => 0.35 + (t / 120_000) * 0.3), log, SHIFT);
    expect(r.left!.looked + r.right!.looked).toBe(0);
  });
  it("a game clock that is off by seconds is what the matching is for", () => {
    expect(readRide(cal, ride(looker([-1, 1])), log, SHIFT - 2000).left!.looked).toBeLessThan(3);
    const m = new ClockMatch();
    expect(m.shift).toBeNull();
    for (const [frame, late] of [[100, 40], [1100, 3], [2100, 25]] as const) m.add(frame + SHIFT + late, frame);
    m.add(9999, undefined);
    expect(m.shift).toBe(SHIFT + 3);
  });
  it("where the eyes were, by part of the ride", () => {
    const r = readRide(cal, ride((t) => (t < 30_000 ? 0.2 : 0.5)), log, SHIFT);
    expect(r.parts!.left!.left).toBeGreaterThan(0.95);
    expect(r.parts!.right!.middle).toBeGreaterThan(0.95);
    expect(r.parts!.free!.pictures).toBe(600);
  });
});

describe("could not measure is never 'did not look'", () => {
  const perfect = looker([-1, 1]);
  it("a face lost for part of the ride leaves those objects out of the count", () => {
    const r = readRide(cal, ride(perfect, (t) => ({ face: t < 60_000 })), log, SHIFT);
    expect(r.face).toBeCloseTo(0.5, 1);
    expect(r.left!.not_measured).toBe(7);
    expect(r.left!.looked).toBe(7);
  });
  it("a face lost for most of it gives no eye results at all", () => {
    expect(readRide(cal, ride(perfect, () => ({ face: false })), log, SHIFT)).toMatchObject({ status: "not_measured", reason: "face_lost", left: null, facing: null });
    expect(readRide(cal, [], log, SHIFT)).toMatchObject({ status: "not_measured", reason: "few_pictures" });
  });
  it("closing lids can't be read either", () => {
    const r = readRide(cal, ride(perfect, () => ({ blink: 0.8 })), log, SHIFT);
    expect(r).toMatchObject({ status: "partly", reason: "few_objects" });
    expect(r.left!.not_measured).toBe(14);
  });
  it("too few pictures a second, or no dot test, leaves only what can still be told", () => {
    expect(readRide(cal, ride(perfect, () => ({}), 4), log, SHIFT)).toMatchObject({ status: "partly", reason: "few_pictures", left: null });
    const r = readRide({ ok: false, reason: "spread", slope: 0, g0: 0, error: 1, home_yaw: 0 }, ride(perfect), log, SHIFT);
    expect(r).toMatchObject({ status: "partly", reason: "no_calibration", left: null, parts: null, facing: 1 });
  });
  it("a dot test that missed by a lot measures nothing about objects", () => {
    const loose: Calibration = { ...cal, error: 0.3 };
    expect(readRide(loose, ride(perfect), log, SHIFT)).toMatchObject({ status: "partly", reason: "few_objects" });
  });
  it("turning away shows as not facing the screen", () => {
    expect(readRide(cal, ride(perfect, (t) => (t > 90_000 ? { yaw: 45 } : {})), log, SHIFT).facing).toBeCloseTo(0.75, 1);
  });
});

describe("one picture", () => {
  /** Eye corners as the camera sees them, with the irises moved by `dx` of an eye's width in the picture. */
  const face = (dx: number) => {
    const p = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
    const at = (i: number, x: number) => (p[i] = { x, y: 0.4 });
    at(33, 0.4), at(133, 0.46), at(362, 0.54), at(263, 0.6), at(468, 0.43 + dx * 0.06), at(473, 0.57 + dx * 0.06);
    return p;
  };
  it("the camera is not a mirror: irises towards the picture's left mean the viewer looks right", () => {
    expect(readFace(face(-0.2), undefined, 16 / 9).h).toBeCloseTo(0.2, 5);
    expect(readFace(face(0), undefined, 16 / 9)).toMatchObject({ h: expect.closeTo(0, 5), yaw: 0 });
  });
  it("each eye on its own: the one on the picture's left is the player's right eye", () => {
    const p = face(0);
    p[468] = { x: 0.43 - 0.012, y: 0.4 };
    expect(readFace(p, undefined, 16 / 9)).toMatchObject({ h: expect.closeTo(0.1, 5), left: expect.closeTo(0, 5), right: expect.closeTo(0.2, 5) });
  });
  it("turning the head while looking at the same place roughly cancels out", () => {
    expect(13 / DEG_PER_EYE_WIDTH).toBeCloseTo(0.1, 5);
  });
});

// ------------------------------------------------------------------------------------------------ the short games (ADR 0056)
/** Eyes at `where(t)` for `s` seconds of a game. */
const eyes = (s: number, where: (t: number) => number, over: (t: number) => Partial<EyeSample> = () => ({}), hz = 20) => Array.from({ length: s * hz }, (_, i) => (i * 1000) / hz).map((t) => eye(t + SHIFT, where(t), over(t)));
const EMPTY: EyeLog = { play: [], marks: [], items: [], searches: [], line: [] };

describe("the game's log", () => {
  const run = (rows: Array<[number, Seen | null | "cut"]>) => {
    const l = new EyeLogger();
    for (const [t, s] of rows) if (s === "cut") l.cut();
    else l.add(t, s);
    return l.log;
  };
  it("one span for as long as the same thing is there, up to the picture without it", () => {
    const a: Seen = { as: "item", key: "1", x: 0.21234 }, b: Seen = { as: "item", key: "2", x: 0.8 };
    expect(run([[0, { as: "mark", key: "" }], [16, { as: "mark", key: "" }], [32, a], [48, a], [64, b], [80, null]])).toEqual({
      play: [{ from: 0, to: 80 }], marks: [{ from: 0, to: 32 }], items: [{ from: 32, to: 64, x: 0.212 }, { from: 64, to: 80, x: 0.8 }], searches: [], line: [], things: [], taps: [],
    });
  });
  it("a pause is not play, leaves out the thing it cut short, and keeps the search it interrupted in two parts", () => {
    const s: Seen = { as: "search", key: "0" };
    expect(run([[0, s], [100, s], [100, "cut"], [9000, s], [9100, s], [9116, { as: "item", key: "1", x: 0.2 }], [9200, "cut"]])).toMatchObject({
      play: [{ from: 0, to: 100 }, { from: 9000, to: 9116 }], searches: [{ from: 0, to: 100 }, { from: 9000, to: 9116 }], items: [],
    });
  });
  it("the line ten times a second", () => {
    expect(run(Array.from({ length: 60 }, (_, i) => [i * 17, { as: "line", x: 0.5 }])).line).toHaveLength(10);
  });
  it("the things of a search: a wanted one until it is found, the others all the time; a quick round is no search", () => {
    const sky = (found: boolean): Seen => ({ as: "search", key: "0", things: [{ x: 0.2, wanted: !found }, { x: 0.7, wanted: false }] }), round: Seen = { as: "find", key: "1", things: [{ x: 0.9, wanted: true }] };
    const l = run([[0, sky(false)], [100, sky(false)], [200, sky(true)], [300, sky(true)], [400, null], [500, round], [600, round], [600, "cut"], [900, round], [950, round]]);
    expect(l.things).toEqual([{ from: 0, to: 200, x: 0.2, wanted: true }, { from: 0, to: 400, x: 0.7, wanted: false }, { from: 500, to: 600, x: 0.9, wanted: true }, { from: 900, to: 950, x: 0.9, wanted: true }]);
    expect(l.searches).toEqual([{ from: 0, to: 400 }]);
  });
});

describe("stars that light up one by one", () => {
  // Fourteen routes of five stars, one a second, each after a mark of 1.5 s. The third star is on the same side as the second.
  const X = [0.2, 0.8, 0.75, 0.48, 0.2];
  const signal: EyeLog = {
    ...EMPTY,
    play: [{ from: 0, to: 14 * 9000 }],
    marks: Array.from({ length: 14 }, (_, k) => ({ from: k * 9000, to: k * 9000 + 1500 })),
    items: Array.from({ length: 14 }, (_, k) => X.map((x, i) => ({ from: k * 9000 + 1500 + i * 1000, to: k * 9000 + 2500 + i * 1000, x }))).flat(),
  };
  const follow = (sides: Array<-1 | 1>) => (t: number) => {
    const i = signal.items.find((s) => t >= s.from + 250 && t < s.to + 250);
    return i && sides.includes(i.x < 0.5 ? -1 : 1) ? i.x : 0.5;
  };
  it("someone who watches them all, without the star that follows one on the same side and the one near the middle", () => {
    const r = readGame(cal, eyes(126, follow([-1, 1])), signal, SHIFT);
    expect(r).toMatchObject({ status: "measured", reason: null, facing: 1, parts: null, left: { shown: 28, not_measured: 0, looked: 28, by_chance: 0 }, right: { shown: 14, not_measured: 0, looked: 14, by_chance: 0 } });
    expect(r).not.toHaveProperty("search");
    expect(r).not.toHaveProperty("follow");
  });
  it("someone who watches one side only, and someone who looks at the middle", () => {
    expect(readGame(cal, eyes(126, follow([1])), signal, SHIFT)).toMatchObject({ left: { looked: 0 }, right: { looked: 14 } });
    expect(readGame(cal, eyes(126, () => 0.5), signal, SHIFT)).toMatchObject({ status: "measured", left: { looked: 0, by_chance: 0 }, right: { looked: 0, by_chance: 0 } });
  });
  it("needs ten clear pictures a second", () => {
    expect(readGame(cal, eyes(126, follow([-1, 1]), undefined, 8), signal, SHIFT)).toMatchObject({ status: "partly", reason: "few_pictures", facing: 1, left: null, right: null });
    expect(readGame(cal, eyes(126, follow([-1, 1]), (t) => ({ blink: t % 200 < 120 ? 0.9 : 0 })), signal, SHIFT)).toMatchObject({ reason: "few_pictures", left: null });
  });
});

describe("where the eyes spend time during a search", () => {
  const sky: EyeLog = {
    ...EMPTY,
    play: [{ from: 0, to: 99_000 }],
    marks: Array.from({ length: 6 }, (_, k) => ({ from: k * 16_500, to: k * 16_500 + 1500 })),
    searches: Array.from({ length: 6 }, (_, k) => ({ from: k * 16_500 + 1500, to: (k + 1) * 16_500 })),
  };
  /** Half of the time on the left, a third in the middle, the rest on the right. */
  const scan = (t: number) => {
    const s = t % 16_500;
    return s < 1500 ? 0.5 : (s - 1500) % 3000 < 1500 ? 0.15 : (s - 1500) % 3000 < 2500 ? 0.5 : 0.85;
  };
  it("shares of the thirds", () => {
    const r = readGame(cal, eyes(99, scan), sky, SHIFT);
    expect(r).toMatchObject({ status: "measured", left: null });
    expect(r.search!.left).toBeCloseTo(0.5, 1);
    expect(r.search!.middle).toBeCloseTo(0.33, 1);
    expect(r.search!.right).toBeCloseTo(0.17, 1);
  });
  it("moving in the chair between two skies does not shift the thirds, because every mark says where the middle is", () => {
    const moved = eyes(99, scan).map((s) => (s.t - SHIFT >= 49_500 ? { ...s, h: s.h + 0.12 } : s));
    // Between two marks the middle moves evenly, so only the sky before the move is a little off.
    const r = readGame(cal, moved, sky, SHIFT), still = readGame(cal, eyes(99, scan), sky, SHIFT);
    for (const k of ["left", "middle", "right"] as const) expect(Math.abs(r.search![k] - still.search![k])).toBeLessThan(0.08);
  });
  it("could not measure: a rough dot check, no marks seen, or no face", () => {
    expect(readGame({ ...cal, error: 0.14 }, eyes(99, scan), sky, SHIFT)).toMatchObject({ status: "partly", reason: "rough_dots", search: null, facing: 1 });
    expect(readGame(cal, eyes(99, scan, (t) => ({ blink: t % 16_500 < 1500 ? 0.9 : 0 })), sky, SHIFT)).toMatchObject({ status: "partly", reason: "few_pictures", search: null });
    expect(readGame(cal, eyes(99, scan, () => ({ face: false })), sky, SHIFT)).toMatchObject({ status: "not_measured", reason: "face_lost", facing: null, search: null });
    expect(readGame(null, eyes(99, scan), sky, SHIFT)).toMatchObject({ status: "partly", reason: "no_calibration", facing: 1, search: null });
  });
});

describe("eyes that follow a line", () => {
  const at = (t: number) => 0.5 + 0.36 * (0.78 * Math.sin(t / 1432) + 0.22 * Math.sin((t / 1432) * 2.3 + 1));
  const line: EyeLog = { ...EMPTY, play: [{ from: 0, to: 60_000 }], line: Array.from({ length: 450 }, (_, i) => [i * 100, at(i * 100)]) };
  const score = (where: (t: number) => number, over?: (t: number) => Partial<EyeSample>, hz?: number) => readGame(cal, eyes(60, where, over, hz), line, SHIFT);
  it("near 1 for someone who follows it, also a little late or ahead", () => {
    expect(score(at)).toMatchObject({ status: "measured", reason: null });
    for (const late of [0, 300, -400]) expect(score((t) => at(t - late)).follow).toBeGreaterThan(0.95);
  });
  it("in between for eyes that only go half of the way with it, half of the time", () => {
    const r = score((t) => (t % 9000 < 4500 ? at(t) : 0.5)).follow!;
    expect(r).toBeGreaterThan(0.4);
    expect(r).toBeLessThan(0.9);
  });
  it("low for eyes that stay, go against it, or wander on their own", () => {
    expect(score(() => 0.5).follow).toBeLessThan(0.2);
    expect(score((t) => 1 - at(t)).follow).toBe(0);
    expect(score((t) => 0.5 + 0.35 * Math.sin(t / 700)).follow).toBeLessThan(0.3);
  });
  it("three pictures a second are enough for a slow line, one or two are not", () => {
    expect(score(at, undefined, 3).follow).toBeGreaterThan(0.95);
    expect(score(at, undefined, 1.5)).toMatchObject({ reason: "few_pictures", follow: null });
  });
  it("eyes lost for half of the line are not a low number", () => {
    expect(score(at, (t) => ({ face: t > 25_000 }))).toMatchObject({ status: "partly", reason: "few_pictures", follow: null });
  });
  it("is measured in a ride too, from the line at its start", () => {
    const ridden = (where: (t: number) => number) => readRide(cal, [...eyes(45, where).map((s) => ({ ...s, t: s.t - 45_000 })), ...ride(looker([-1, 1]))], { ...log, line: line.line.map(([t, x]) => [t - 45_000, x]) }, SHIFT);
    expect(ridden((t) => at(t)).follow).toBeGreaterThan(0.95);
    expect(ridden(() => 0.5).follow).toBeLessThan(0.2);
    expect(ridden(() => 0.5).left!.looked).toBe(14);
    expect(readRide(cal, ride(looker([-1, 1])), log, SHIFT)).not.toHaveProperty("follow");
  });
});

it("a game with nothing to look for measures only facing the screen", () => {
  const plain: EyeLog = { ...EMPTY, play: [{ from: 0, to: 20_000 }, { from: 40_000, to: 60_000 }] };
  expect(readGame(cal, eyes(60, () => 0.5, (t) => ({ yaw: t >= 10_000 && t < 40_000 ? 45 : 3 })), plain, SHIFT)).toMatchObject({ status: "measured", facing: 0.75, left: null, parts: null });
});

describe("what the charts are drawn from", () => {
  const items: EyeLog = { ...EMPTY, play: [{ from: 0, to: 20_000 }, { from: 30_000, to: 50_000 }], items: [{ from: 5000, to: 7000, x: 0.1 }, { from: 35_000, to: 37_000, x: 0.9 }] };
  const watch = (t: number) => (t >= 5000 && t < 7000 ? 0.1 : t >= 35_000 && t < 37_000 ? 0.9 : 0.5);
  const at = (t: ReturnType<typeof readGame>, ms: number) => t.trace!.eyes![Math.floor(ms / t.trace!.step_ms)];

  it("the eyes beside what was on the screen, with the pause taken out", () => {
    const r = readGame(cal, eyes(50, watch), items, SHIFT), t = r.trace!;
    expect(t.eyes).toHaveLength(400);
    expect(t.items).toEqual([[5000, 7000, 10], [25_000, 27_000, 90]]);
    expect(t.cuts).toEqual([20_000]);
    expect(at(r, 6000)).toBeGreaterThan(3);
    expect(at(r, 6000)).toBeLessThan(17);
    expect(at(r, 26_000)).toBeGreaterThan(83);
    expect(Math.abs(at(r, 15_000)! - 50)).toBeLessThan(7);
    expect(t.facing).toEqual(Array(40).fill(2));
  });
  it("a blink or a lost face is a gap, and never a place", () => {
    const r = readGame(cal, eyes(50, watch, (t) => (t < 2000 ? { blink: 0.9 } : t >= 10_000 && t < 13_000 ? { face: false } : t >= 15_000 && t < 17_000 ? { yaw: 50 } : {})), items, SHIFT);
    expect(at(r, 1000)).toBeNull();
    expect(at(r, 11_000)).toBeNull();
    expect(r.trace!.facing.slice(9, 18)).toEqual([2, 0, 0, 0, 2, 2, 1, 1, 2]);
  });
  it("pictures that come unevenly make no gaps", () => {
    const shown = { items: [], searches: [{ from: 0, to: 10_000 }], line: [] };
    // Nothing between 1.0 and 1.1 s, and closed eyes between 2.0 and 2.1 s.
    const pictures = Array.from({ length: 200 }, (_, i) => ({ t: i * 50, x: i === 40 || i === 41 ? null : 0.4, facing: true })).filter((p) => p.t !== 1000 && p.t !== 1050);
    const t = traceOf([{ from: 0, to: 10_000 }], pictures, shown, true);
    expect(t.eyes![10]).toBe(40);
    expect(t.eyes!.flatMap((x, i) => (x === null ? [i] : []))).toEqual([20]);
  });
  it("no left and right without a good dot check, or where nothing on the screen says where to look", () => {
    for (const r of [readGame(null, eyes(50, watch), items, SHIFT), readGame({ ...cal, error: 0.14 }, eyes(50, watch), items, SHIFT), readGame(cal, eyes(50, watch), { ...items, items: [] }, SHIFT)]) {
      expect(r.trace).toMatchObject({ eyes: null, items: [], searches: [], line: [] });
      expect(r.trace!.facing).toEqual(Array(40).fill(2));
      expect(heatOf(r.trace!)).toBeNull();
    }
    expect(readGame(cal, eyes(50, watch, () => ({ face: false })), items, SHIFT).trace).toBeUndefined();
  });
  it("the heat map counts only the searches where there are any", () => {
    const search: EyeLog = { ...EMPTY, play: [{ from: 0, to: 40_000 }], marks: [{ from: 0, to: 2000 }], searches: [{ from: 10_000, to: 40_000 }] };
    const h = heatOf(readGame(cal, eyes(40, (t) => (t < 10_000 ? 0.5 : 0.22)), search, SHIFT).trace!)!;
    expect(h.searching).toBe(true);
    expect(h.shares.reduce((a, b) => a + b)).toBeCloseTo(1, 5);
    expect(h.shares.slice(2, 7).reduce((a, b) => a + b)).toBeGreaterThan(0.95);
    expect(heatOf(readGame(cal, eyes(50, watch), items, SHIFT).trace!)).toMatchObject({ searching: false });
  });
  it("a ride: the line first, then the ride without its pit stops", () => {
    const line = Array.from({ length: 300 }, (_, i) => [i * 100 - 40_000, 0.5 + 0.3 * Math.sin(i / 15)] as [number, number]);
    const where = (t: number) => (t < -10_000 ? line[Math.min(299, Math.max(0, Math.round((t + 40_000) / 100)))]![1] : 0.5);
    const r = readRide(cal, [...eyes(40, (t) => where(t - 40_000)).map((s) => ({ ...s, t: s.t - 40_000 })), ...ride(looker([-1, 1]))], { ...log, line }, SHIFT), t = r.trace!;
    expect(t.line_from).toBe(0);
    expect(t.line).toHaveLength(300);
    expect(t.line).not.toContain(null);
    // The road turned at 30 and 80 s, which is no pause.
    expect(t.cuts).toEqual([29_900]);
    expect(t.items[0]).toEqual([33_900, 35_900, 15]);
    for (const i of [20, 100, 200]) expect(Math.abs(t.eyes![i]! - t.line[i]!)).toBeLessThan(8);
  });
  describe("each eye on its own, and where they should be (ADR 0070)", () => {
    // The left eye goes all the way to the thing, the right one stays in the middle and is read a little unlike the left.
    const two = (t: number, l: number, r: number, over: Partial<EyeSample> = {}): EyeSample => {
      const left = { h: 0.05 + (l - 0.5) * SLOPE + rnd() * 0.005, blink: 0.05 }, right = { h: -0.03 + (r - 0.5) * 0.3 + rnd() * 0.005, blink: 0.05 };
      return { t, face: true, yaw: 3, h: (left.h + right.h) / 2, blink: 0.05, each: { left, right }, ...over };
    };
    const twoDots = (right: (x: number) => number) => calibrate(DOTS.map((x, i) => ({ x, samples: Array.from({ length: 12 }, (_, k) => two(i * 1500 + 700 + k * 66, x, right(x))) })));
    const sky: EyeLog = {
      ...EMPTY, play: [{ from: 0, to: 40_000 }], marks: [{ from: 0, to: 2000 }], searches: [{ from: 2000, to: 40_000 }],
      things: [...[0.1, 0.9, 0.1, 0.9, 0.1, 0.9].map((x, i) => ({ from: 2000, to: 8000 + i * 6000, x, wanted: true })), { from: 2000, to: 40_000, x: 0.4, wanted: false }],
      taps: [0.1, 0.9, 0.1, 0.9, 0.1, 0.9].map((x, i) => [8000 + i * 6000, x]),
    };
    const goal = (t: number) => (t < 2000 || t >= 38_000 ? 0.5 : Math.floor((t - 2000) / 6000) % 2 ? 0.9 : 0.1);
    const seen = (over?: (t: number) => Partial<EyeSample>) => Array.from({ length: 800 }, (_, i) => i * 50).map((t) => two(t + SHIFT, goal(t), 0.5, over?.(t)));
    const cal2 = twoDots((x) => x);

    it("two lines that differ, the things to find, and the taps", () => {
      const r = readGame(cal2, seen(), sky, SHIFT), t = r.trace!, p = placesOf(t)!;
      expect(r.dot_errors!.left).toBeLessThan(0.05);
      expect(Math.abs(p.left![50]! - 10)).toBeLessThan(6);
      expect(Math.abs(p.left![100]! - 90)).toBeLessThan(6);
      expect(p.right!.every((x) => Math.abs(x! - 50) < 8)).toBe(true);
      expect(p.both![50]).toBe(Math.round((p.left![50]! + p.right![50]!) / 2));
      expect(t.wanted![1]).toEqual([2000, 14_000, 90]);
      expect(t.others).toEqual([[2000, 40_000, [40]]]);
      expect(t.taps![0]).toEqual([8000, 10]);
      expect(heatOf(t, "left")!.shares[10]).toBeLessThan(0.1);
      expect(heatOf(t, "right")!.shares[10]).toBeGreaterThan(0.5);
      expect(goalsOf(t)!.flatMap((v, i) => (v ? [i] : []))).toEqual([2, 18]);
    });
    it("how near they came, beside eyes that stayed in the middle", () => {
      const t = readGame(cal2, seen(), sky, SHIFT).trace!;
      expect(nearOf(t, "left").taps).toMatchObject({ n: 6, still: 40 });
      expect(nearOf(t, "left").taps!.off).toBeLessThan(6);
      expect(nearOf(t, "right").taps!.off).toBeGreaterThan(34);
      expect(nearOf(t, "left")).not.toHaveProperty("line");
      expect(nearOf({ ...t, taps: t.taps!.slice(0, 4) }, "left").taps).toBeNull();
    });
    it("an eye that is shut is a gap in its own line only", () => {
      const p = placesOf(readGame(cal2, seen((t) => (t >= 10_000 && t < 12_000 ? { each: { left: { h: 0, blink: 0.9 }, right: { h: -0.03, blink: 0.05 } } } : {})), sky, SHIFT).trace!)!;
      expect(p.left![110]).toBeNull();
      expect(p.right![110]).not.toBeNull();
      expect(p.both![110]).toBe(p.right![110]);
    });
    it("an eye that can't follow the dots has no line, and results from before still have one for both", () => {
      const r = readGame(twoDots(() => 0.5), seen(), sky, SHIFT);
      expect(r.dot_errors!.right).toBeNull();
      expect(Object.keys(placesOf(r.trace!)!)).toEqual(["both", "left"]);
      expect(Object.keys(placesOf(readGame(cal, eyes(40, goal), sky, SHIFT).trace!)!)).toEqual(["both"]);
    });
    it("the line and the single things count too", () => {
      const at = (t: number) => 0.5 + 0.3 * Math.sin(t / 1500), line: EyeLog = { ...EMPTY, play: [{ from: 0, to: 30_000 }], line: Array.from({ length: 300 }, (_, i) => [i * 100, at(i * 100)]) };
      const near = nearOf(readGame(cal, eyes(30, at), line, SHIFT).trace!, "both").line!;
      expect(near.off).toBeLessThan(6);
      expect(near.still).toBeGreaterThan(15);
    });
  });
  it("the longest game fits in what the server takes", () => {
    const ms = 1_200_000, k = Array.from({ length: 600 }, (_, i) => i * 2000);
    const t = traceOf([{ from: 0, to: ms }], Array.from({ length: ms / 40 }, (_, i) => ({ t: i * 40, x: 1, left: 1, right: 1, facing: true })), { items: k.map((from) => ({ from, to: from + 2000, x: 1 })), searches: [], line: Array.from({ length: 600 }, (_, i) => [i * 100, 1] as const) }, true);
    expect(t.pairs!.n).toBeLessThanOrEqual(MOST_MOMENTS);
    expect(JSON.stringify(t).length).toBeLessThan(40_000);
  });
});

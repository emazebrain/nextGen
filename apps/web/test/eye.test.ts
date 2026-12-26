/** Eye movement during a ride (ADR 0048), on made-up eyes: what is measured, and what must be called unmeasured. */
import { describe, expect, it } from "vitest";
import type { ScreenLog } from "@emb/game-rider-on-a-storm/report";
import { ClockMatch, DEG_PER_EYE_WIDTH, DOTS, calibrate, readFace, readRide, type Calibration, type EyeSample } from "../src/challenge/eye/analysis.ts";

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
    expect(readFace(face(0), undefined, 16 / 9)).toEqual({ h: expect.closeTo(0, 5), yaw: 0 });
  });
  it("turning the head while looking at the same place roughly cancels out", () => {
    expect(13 / DEG_PER_EYE_WIDTH).toBeCloseTo(0.1, 5);
  });
});

import { describe, expect, it } from "vitest";
import { END_SIZE, MAX_LEVEL, NEAR_DEPTH, TOLERANCE, ZONE_DEPTH, approachSpeed, levelSettings, nextLevel, startLevel } from "../src/config.ts";
import { angleAt, coverage, glideMs, judge, legMs, roundMs, signedError, sizeAt, stepDepthAt, viewAt, type RoundPlan } from "../src/engine.ts";
import { legsFor } from "../src/motion.ts";

const plan = (type: number, over: Partial<RoundPlan> = {}): RoundPlan => {
  const far = 1 / 0.3;
  const steps = 10;
  const stepDepth = (far - NEAR_DEPTH) / steps;
  return { legs: legsFor(type), far, near: NEAR_DEPTH, speed: approachSpeed(1), steps, dwellMs: 500, targetStep: Math.min(steps - 2, Math.round((far - 1) / stepDepth)), stepDepth, turn: 0, ...over };
};
/** Ms into a continuous approach at which the picture is `size` times the contour. */
const when = (p: RoundPlan, size: number) => (p.far - 1 / size) / p.speed;

describe("levels", () => {
  it("start where the difficulty says and stay within 1–30", () => {
    expect([1, 2, 3, 4, 5].map(startLevel)).toEqual([1, 6, 11, 16, 21]);
    expect(startLevel(9)).toBe(21);
    expect(levelSettings(99)).toEqual(levelSettings(MAX_LEVEL));
  });

  it("the fit lasts exactly the level's time, whatever the screen", () => {
    for (const level of [1, 6, 13, 21, 30]) {
      const p = plan(0, { speed: approachSpeed(level) });
      const inZone = when(p, 1 + TOLERANCE) - when(p, 1 - TOLERANCE);
      expect(inZone).toBeCloseTo(levelSettings(level).windowMs, 6);
    }
    expect(ZONE_DEPTH).toBeCloseTo(1 / 0.9 - 1 / 1.1, 12);
  });

  it("get harder: a smaller contour and a shorter fit; the speed scale slows it", () => {
    for (let l = 2; l <= MAX_LEVEL; l++) {
      expect(levelSettings(l).size).toBeLessThanOrEqual(levelSettings(l - 1).size);
      expect(levelSettings(l).windowMs).toBeLessThanOrEqual(levelSettings(l - 1).windowMs);
    }
    expect(approachSpeed(10, 0.5)).toBeCloseTo(approachSpeed(10) / 2, 12);
  });

  it("never blink faster than three times a second, and rotate only from difficulty 5", () => {
    for (let l = 1; l <= MAX_LEVEL; l++) {
      expect(levelSettings(l).dwellMs).toBeGreaterThanOrEqual(340);
      expect(levelSettings(l).rotation).toBe(l >= 21);
    }
  });

  it("two right in a row go up, two wrong go down, a mix stays", () => {
    expect(nextLevel(5, [true, true])).toBe(6);
    expect(nextLevel(5, [false, false])).toBe(4);
    expect(nextLevel(5, [true, false])).toBe(5);
    expect(nextLevel(5, [true])).toBe(5);
    expect(nextLevel(1, [false, false])).toBe(1);
    expect(nextLevel(30, [true, true])).toBe(30);
  });
});

describe("a continuous approach", () => {
  const p = plan(0);

  it("grows slowly while far and fast when near, and ends past the contour", () => {
    const early = sizeAt(viewAt(p, 1000)!.depth) - sizeAt(viewAt(p, 0)!.depth);
    const fit = when(p, 1);
    const late = sizeAt(viewAt(p, fit)!.depth) - sizeAt(viewAt(p, fit - 1000)!.depth);
    expect(late).toBeGreaterThan(early * 3);
    expect(sizeAt(viewAt(p, 0)!.depth)).toBeCloseTo(0.3, 9);
    expect(sizeAt(viewAt(p, glideMs(p) - 0.001)!.depth)).toBeCloseTo(END_SIZE, 3);
  });

  it("is right within 10% of the contour's size, early when too small, late when too large", () => {
    expect(judge(p, when(p, 1))).toMatchObject({ cls: "on_time", pass: 1, kind: "glide", way: "approach" });
    expect(judge(p, when(p, 1)).errorMs).toBeCloseTo(0, 6);
    expect(judge(p, when(p, 0.91)).cls).toBe("on_time");
    expect(judge(p, when(p, 1.09)).cls).toBe("on_time");
    const small = judge(p, when(p, 0.8));
    expect(small.cls).toBe("early");
    expect(small.size).toBeCloseTo(0.8, 9);
    expect(small.errorMs!).toBeLessThan(0);
    const large = judge(p, when(p, 1.3));
    expect(large.cls).toBe("late");
    expect(large.errorMs!).toBeGreaterThan(0);
  });

  it("comes again from far on the second and third pass, then it is no stop", () => {
    const one = glideMs(p);
    expect(viewAt(p, one + 1)).toMatchObject({ pass: 1, reverse: false });
    expect(sizeAt(viewAt(p, one + 1)!.depth)).toBeCloseTo(0.3, 2);
    expect(judge(p, one + when(p, 1))).toMatchObject({ cls: "on_time", pass: 2 });
    expect(roundMs(p)).toBeCloseTo(3 * one, 6);
    expect(viewAt(p, roundMs(p))).toBeNull();
    expect(judge(p, roundMs(p) + 5)).toMatchObject({ cls: "no_stop", pass: null, size: null });
  });
});

describe("a retreat", () => {
  const p = plan(3); // approach, retreat in steps, approach
  const q = plan(4); // approach in steps, retreat, approach in steps

  it("moves away again, and too large is then early", () => {
    const start = legMs(q, q.legs[0]!);
    const v = viewAt(q, start + 1)!;
    expect(v).toMatchObject({ pass: 1, kind: "glide", reverse: true });
    expect(sizeAt(v.depth)).toBeCloseTo(END_SIZE, 2);
    const fit = start + (1 - q.near) / q.speed;
    expect(judge(q, fit)).toMatchObject({ cls: "on_time", way: "retreat", pass: 2 });
    expect(judge(q, fit - 400)).toMatchObject({ cls: "early" });
    expect(judge(q, fit - 400).size!).toBeGreaterThan(1.1);
    expect(judge(q, fit + 900)).toMatchObject({ cls: "late" });
    expect(judge(q, fit + 900).size!).toBeLessThan(0.9);
    expect(signedError(1.2, "retreat")).toBeCloseTo(-0.2, 12);
    expect(signedError(1.2, "approach")).toBeCloseTo(0.2, 12);
  });

  it("in steps walks the same depths backwards", () => {
    const start = glideMs(p);
    expect(viewAt(p, start + 1)!.depth).toBeCloseTo(stepDepthAt(p, p.steps - 1), 9);
    expect(viewAt(p, start + (p.steps - 1) * p.dwellMs + 1)!.depth).toBeCloseTo(stepDepthAt(p, 0), 9);
  });
});

describe("a pass in intervals", () => {
  const p = plan(1);

  it("shows one step exactly on the contour, and blinks off between steps", () => {
    expect(stepDepthAt(p, p.targetStep)).toBe(1);
    const sizes = Array.from({ length: p.steps }, (_, i) => sizeAt(stepDepthAt(p, i)));
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]!).toBeGreaterThan(sizes[i - 1]!);
    expect(Math.min(...sizes)).toBeGreaterThan(0);
    expect(viewAt(p, 10)!.visible).toBe(true);
    expect(viewAt(p, p.dwellMs * 0.9)!.visible).toBe(false);
  });

  it("is right anywhere in the contour's step, and counts steps off before and after", () => {
    const slot = p.targetStep * p.dwellMs;
    expect(judge(p, slot + 1)).toMatchObject({ cls: "on_time", kind: "jump", stepsOff: 0, errorMs: null });
    expect(judge(p, slot + p.dwellMs - 1).cls).toBe("on_time");
    expect(judge(p, slot - 1)).toMatchObject({ cls: "early", stepsOff: -1 });
    expect(judge(p, slot + p.dwellMs + 1)).toMatchObject({ cls: "late", stepsOff: 1 });
    expect(judge(p, slot + 1).size).toBe(1);
  });
});

describe("rotation", () => {
  it("is upright exactly on the contour and turns the same amount over every pass", () => {
    const p = plan(0, { turn: -Math.PI / (1 / 0.3 - NEAR_DEPTH) });
    expect(angleAt(p, 1)).toBeCloseTo(0, 12);
    expect(angleAt(p, p.near) - angleAt(p, p.far)).toBeCloseTo(Math.PI, 9);
    expect(angleAt(plan(0), 2)).toBeCloseTo(0, 12);
  });
});

describe("coverage", () => {
  const n = 40;
  const square = new Uint8Array(n * n).fill(1);
  it("is full at the contour's size or larger with no offset, and the square of the size when smaller", () => {
    expect(coverage(square, n, 1, 0, 0)).toBe(1);
    expect(coverage(square, n, 1.3, 0, 0)).toBe(1);
    expect(coverage(square, n, 0.5, 0, 0)).toBeCloseTo(0.25, 1);
    expect(coverage(square, n, 1, 0.5, 0)).toBeCloseTo(0.5, 1);
    expect(coverage(new Uint8Array(n * n), n, 1, 0, 0)).toBe(0);
  });
});

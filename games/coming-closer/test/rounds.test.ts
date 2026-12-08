import { describe, expect, it } from "vitest";
import { PICTURES } from "@emb/game-sdk/objects";
import { NEAR_DEPTH, START_SIZE } from "../src/config.ts";
import { sizeAt, stepDepthAt } from "../src/engine.ts";
import { driftFor, placeContour, positionAt, unit, DIRECTION_LIST, type Field } from "../src/motion.ts";
import { planRound, type RoundContext } from "../src/rounds.ts";

const field: Field = { x: 0, y: 92, w: 1024, h: 676 };
const button = { x: 78, y: 690, r: 62 };
function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ctx = (seed: number, over: Partial<RoundContext> = {}): RoundContext => ({ level: 8, picture: PICTURES[0]!, field, rng: rngFrom(seed), hemisphere: "right", avoid: button, ...over });

describe("planning a round", () => {
  it("is the same for the same seed", () => {
    expect(planRound(ctx(7))).toEqual(planRound(ctx(7)));
    expect(planRound(ctx(7))).not.toEqual(planRound(ctx(8)));
  });

  it("without a brain region: continuous, toward the hemisphere, the contour on the hemisphere's side, no rotation below level 21", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const right = planRound(ctx(seed));
      expect(right).toMatchObject({ movementType: 0, direction: "ltr", rotation: "none" });
      expect(right.centre.x).toBeLessThan(field.w / 2);
      const left = planRound(ctx(seed, { hemisphere: "left", avoid: { ...button, x: field.w - 78 } }));
      expect(left.direction).toBe("rtl");
      expect(left.centre.x).toBeGreaterThan(field.w / 2);
    }
  });

  it("takes direction and movement type from the brain region's pairs, and leans to its target location", () => {
    const motion = [{ movement_types: [0, 3], directions: ["ttb" as const, "tldbr" as const] }, { movement_types: [1], directions: ["btt" as const] }];
    const seen = new Set<string>();
    for (let seed = 1; seed <= 80; seed++) {
      const r = planRound(ctx(seed, { motion, targetLocations: ["NE"] }));
      seen.add(`${r.movementType}:${r.direction}`);
      expect(r.centre.x).toBeGreaterThan(field.w / 2);
      expect(r.centre.y).toBeLessThan(field.y + field.h / 2);
    }
    expect([...seen].sort()).toEqual(["0:tldbr", "0:ttb", "1:btt", "3:tldbr", "3:ttb"]);
  });

  it("a fixed movement type keeps to directions the table lists for that kind of movement", () => {
    const motion = [{ movement_types: [0], directions: ["ltr" as const] }, { movement_types: [1], directions: ["rtl" as const] }];
    for (let seed = 1; seed <= 20; seed++) {
      expect(planRound(ctx(seed, { motion, movementType: 1 }))).toMatchObject({ movementType: 1, direction: "rtl" });
      expect(planRound(ctx(seed, { motion, movementType: 0 }))).toMatchObject({ movementType: 0, direction: "ltr" });
    }
  });

  it("keeps the whole contour on screen and clear of the Stop button, at every level and place", () => {
    for (const f of [field, { x: 0, y: 92, w: 390, h: 660 }, { x: 0, y: 92, w: 844, h: 298 }]) {
      for (const loc of ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const) {
        for (const level of [1, 15, 30]) {
          for (let seed = 1; seed <= 6; seed++) {
            const b = { x: 78, y: f.y + f.h - 78, r: 62 };
            const r = planRound(ctx(seed, { field: f, level, targetLocations: [loc], avoid: b }));
            const half = r.size / 2;
            expect(r.centre.x - half).toBeGreaterThanOrEqual(f.x - 1);
            expect(r.centre.x + half).toBeLessThanOrEqual(f.x + f.w + 1);
            expect(r.centre.y - half).toBeGreaterThanOrEqual(f.y - 1);
            expect(r.centre.y + half).toBeLessThanOrEqual(f.y + f.h + 1);
            expect(Math.hypot(r.centre.x - b.x, r.centre.y - b.y), `${f.w}x${f.h} ${loc} L${level}`).toBeGreaterThanOrEqual(b.r + half);
          }
        }
      }
    }
  });

  it("starts at a different size each round, and always has a step exactly on the contour", () => {
    const sizes = new Set<number>();
    for (let seed = 1; seed <= 30; seed++) {
      const r = planRound(ctx(seed, { movementType: 1 }));
      sizes.add(Math.round(r.startSize * 100));
      expect(r.startSize).toBeGreaterThanOrEqual(START_SIZE[0]);
      expect(r.startSize).toBeLessThanOrEqual(START_SIZE[1]);
      expect(r.plan.near).toBe(NEAR_DEPTH);
      expect(stepDepthAt(r.plan, r.plan.targetStep)).toBe(1);
      expect(r.plan.targetStep).toBeGreaterThanOrEqual(1);
      expect(r.plan.targetStep).toBeLessThanOrEqual(r.plan.steps - 2);
      expect(sizeAt(stepDepthAt(r.plan, r.plan.steps - 1))).toBeGreaterThan(1.1);
    }
    expect(sizes.size).toBeGreaterThan(5);
  });

  it("rotates from level 21: by the region's rotation, else clockwise for right and counter-clockwise for left; never in practice", () => {
    expect(planRound(ctx(3, { level: 20 })).rotation).toBe("none");
    const cw = planRound(ctx(3, { level: 21 }));
    expect(cw.rotation).toBe("cw");
    expect(cw.plan.turn).toBeLessThan(0);
    expect(cw.plan.turn * (cw.plan.near - cw.plan.far)).toBeCloseTo(Math.PI, 9);
    expect(planRound(ctx(3, { level: 25, hemisphere: "left", avoid: { ...button, x: 946 } })).rotation).toBe("ccw");
    expect(planRound(ctx(3, { level: 25, rotation: "ccw" })).rotation).toBe("ccw");
    expect(planRound(ctx(3, { level: 25, noRotation: true }))).toMatchObject({ rotation: "none", plan: { turn: 0 } });
    const calm = planRound(ctx(3, { level: 25, reducedMotion: true }));
    expect(Math.abs(calm.plan.turn * (calm.plan.far - calm.plan.near))).toBeCloseTo(Math.PI / 2, 9);
  });

  it("slows with the platform's speed scale", () => {
    const full = planRound(ctx(5, { movementType: 1 }));
    const half = planRound(ctx(5, { movementType: 1, speedScale: 0.5 }));
    expect(half.plan.speed).toBeCloseTo(full.plan.speed / 2, 12);
    expect(half.plan.dwellMs).toBe(full.plan.dwellMs * 2);
  });
});

describe("drift", () => {
  it("lands on the contour's centre at the contour's size, comes from behind it and carries on past", () => {
    const centre = { x: 500, y: 400 };
    for (const d of DIRECTION_LIST) {
      const drift = driftFor(d, field, centre, 200);
      const u = unit(d);
      expect(Math.hypot(u.x, u.y)).toBeCloseTo(1, 12);
      expect(positionAt(centre, d, drift, 1)).toEqual(centre);
      const before = positionAt(centre, d, drift, 0.3);
      const after = positionAt(centre, d, drift, 1.5);
      expect((before.x - centre.x) * u.x + (before.y - centre.y) * u.y).toBeLessThan(0);
      expect((after.x - centre.x) * u.x + (after.y - centre.y) * u.y).toBeGreaterThan(0);
    }
  });

  it("is shortened near an edge so the picture starts on screen", () => {
    const nearEdge = { x: 120, y: 400 };
    const drift = driftFor("ltr", field, nearEdge, 200);
    expect(drift).toBeLessThan(200 * 1.1);
    expect(positionAt(nearEdge, "ltr", drift, 0.25).x).toBeGreaterThanOrEqual(0);
    expect(driftFor("ltr", field, { x: 600, y: 400 }, 200)).toBeCloseTo(220, 9);
  });

  it("places the contour in the middle when there is nothing to lean to", () => {
    const p = placeContour(field, 200, undefined, [0.5, 0.5]);
    expect(p).toEqual({ x: field.w / 2, y: field.y + field.h / 2 });
  });
});

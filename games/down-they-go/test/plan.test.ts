import { describe, expect, it } from "vitest";
import { PICTURES, canRecolour, poolFor } from "@emb/game-sdk/objects";
import { Planner, shareForA, type PlanContext } from "../src/plan.ts";

function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ctx = (seed: number, over: Partial<PlanContext> = {}): PlanContext => ({ pool: poolFor("right", "en", null), canVary: canRecolour, rng: rngFrom(seed), hemisphere: "right", ...over });
const run = (p: Planner, level: number, n: number) => Array.from({ length: n }, (_, i) => p.next(level, i));

describe("a set of references", () => {
  it("is two different pictures of one category, from the hemisphere's categories", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const set = new Planner(ctx(seed)).current;
      expect(set.a).not.toBe(set.b);
      expect(set.a.category).toBe(set.category);
      expect(set.b.category).toBe(set.category);
      expect(["objects_3d", "shapes", "sports", "road_signs", "arrows"]).toContain(set.category);
      expect(set.others.every((p) => p.category === set.category && p !== set.a && p !== set.b)).toBe(true);
    }
  });

  it("is the same for the same seed, and changes category when a new set is made", () => {
    expect(new Planner(ctx(4)).current).toEqual(new Planner(ctx(4)).current);
    const p = new Planner(ctx(9));
    const first = p.current.category;
    expect(p.newSet().category).not.toBe(first);
    expect(p.current.no).toBe(2);
  });

  it("keeps to the therapist's category when one is fixed", () => {
    const p = new Planner(ctx(3, { pool: poolFor("right", "en", "shapes") }));
    expect(p.current.category).toBe("shapes");
    expect(p.newSet().category).toBe("shapes");
  });

  it("without a brain region the pictures fall, and matches lean to the hemisphere's side", () => {
    const right = new Planner(ctx(2)).current;
    expect(right).toMatchObject({ direction: "ttb", travel: "ttb", slant: 0, movementType: 0 });
    expect(right.shareA).toBeCloseTo(2 / 3, 9); // right hemisphere: west, which is reference A when falling
    expect(new Planner(ctx(2, { hemisphere: "left", pool: poolFor("left", "en", null) })).current.shareA).toBeCloseTo(1 / 3, 9);
  });

  it("takes direction and movement type from the brain region, and the lean from its target location", () => {
    const motion = [{ movement_types: [1], directions: ["ltr" as const] }, { movement_types: [0, 3], directions: ["bldtr" as const] }];
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const s = new Planner(ctx(seed, { motion, targetLocations: ["S"] })).current;
      seen.add(`${s.direction}:${s.travel}:${s.slant}:${s.movementType}`);
      expect(s.shareA).toBeCloseTo(s.travel === "ltr" ? 1 / 3 : 0.5, 9); // south = the lower reference (B) when sideways
    }
    expect([...seen].sort()).toEqual(["bldtr:btt:-1:0", "bldtr:btt:-1:3", "ltr:ltr:0:1"]);
    expect(shareForA("rtl", "N", "right")).toBeCloseTo(2 / 3, 9);
    expect(shareForA("ttb", "N", "right")).toBe(0.5);
    expect(shareForA("ttb", "NE", "right")).toBeCloseTo(1 / 3, 9);
  });

  it("a movement type the therapist fixed keeps to the directions listed for it", () => {
    const motion = [{ movement_types: [0], directions: ["ttb" as const] }, { movement_types: [1], directions: ["rtl" as const] }];
    for (let seed = 1; seed <= 20; seed++) expect(new Planner(ctx(seed, { motion, movementType: 1 })).current).toMatchObject({ movementType: 1, direction: "rtl" });
  });
});

describe("the stream of pictures", () => {
  it("at level 1 is matches only, about two thirds to the leaning side", () => {
    const p = new Planner(ctx(5));
    const items = run(p, 1, 600);
    expect(items.every((i) => i.kind === "a" || i.kind === "b")).toBe(true);
    const a = items.filter((i) => i.kind === "a").length / items.length;
    expect(a).toBeGreaterThan(0.6);
    expect(a).toBeLessThan(0.73);
    expect(items.every((i) => i.hue === 0 && i.steps === 0 && i.spin === 0)).toBe(true);
  });

  it("brings in mismatches by level, and colour variants only where the references can be recoloured", () => {
    const shapes = new Planner(ctx(7, { pool: poolFor("right", "en", "shapes") }));
    const items = run(shapes, 16, 2000);
    const none = items.filter((i) => i.kind === "other" || i.kind === "colour");
    expect(none.length / items.length).toBeGreaterThan(0.25);
    expect(none.length / items.length).toBeLessThan(0.35);
    const colour = items.filter((i) => i.kind === "colour");
    expect(colour.length / none.length).toBeGreaterThan(0.4);
    expect(colour.length / none.length).toBeLessThan(0.6);
    for (const i of colour) {
      expect([shapes.current.a.id, shapes.current.b.id]).toContain(i.picture);
      expect([120, 240, 180]).toContain(i.hue);
    }
    for (const i of items.filter((x) => x.kind === "other")) expect([shapes.current.a.id, shapes.current.b.id]).not.toContain(i.picture);

    const sports = new Planner(ctx(7, { pool: poolFor("right", "en", "sports") }));
    expect(run(sports, 30, 800).some((i) => i.kind === "colour")).toBe(false);
  });

  it("honours the therapist's switches, black and white, and practice", () => {
    const pool = poolFor("right", "en", "shapes");
    expect(run(new Planner(ctx(3, { pool, noMatch: false })), 30, 400).every((i) => i.kind === "a" || i.kind === "b")).toBe(true);
    expect(run(new Planner(ctx(3, { pool, colourVariants: false })), 30, 400).some((i) => i.kind === "colour")).toBe(false);
    expect(run(new Planner(ctx(3, { pool, canVary: () => false })), 30, 400).some((i) => i.kind === "colour")).toBe(false);
    const p = new Planner(ctx(3, { pool }));
    const practice = Array.from({ length: 200 }, (_, i) => p.next(30, i, { matchesOnly: true }));
    expect(practice.every((i) => (i.kind === "a" || i.kind === "b") && i.spin === 0)).toBe(true);
  });

  it("moves in intervals by the movement type, alternating in the mixed types, and turns from level 21", () => {
    const pool = poolFor("right", "en", "shapes");
    const steps = (type: number) => run(new Planner(ctx(3, { pool, movementType: type })), 8, 4).map((i) => i.steps > 0);
    expect(steps(0)).toEqual([false, false, false, false]);
    expect(steps(1)).toEqual([true, true, true, true]);
    expect(steps(3)).toEqual([false, true, false, true]);
    expect(steps(4)).toEqual([true, false, true, false]);
    expect(run(new Planner(ctx(3, { pool })), 20, 3).every((i) => i.spin === 0)).toBe(true);
    expect(run(new Planner(ctx(3, { pool })), 21, 3).every((i) => i.spin === 1)).toBe(true); // right hemisphere: clockwise
    expect(run(new Planner(ctx(3, { pool, rotation: "ccw" })), 21, 3).every((i) => i.spin === -1)).toBe(true);
    expect(run(new Planner(ctx(3, { pool: poolFor("left", "en", "numbers"), hemisphere: "left" })), 25, 3).every((i) => i.spin === -1)).toBe(true);
  });

  it("works with a category of only two pictures: no different-picture mismatch can be made", () => {
    const two = PICTURES.filter((p) => p.category === "sports").slice(0, 2);
    const items = run(new Planner(ctx(3, { pool: two })), 30, 300);
    expect(items.every((i) => i.kind === "a" || i.kind === "b")).toBe(true);
    expect(() => new Planner(ctx(3, { pool: two.slice(0, 1) }))).toThrow();
  });
});

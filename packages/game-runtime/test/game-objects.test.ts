/**
 * Game objects selection by hemisphere (ADR 0040): the one table every game takes its pictures by. Written out here in
 * full so that changing it is a deliberate act, seen in review, and not a side effect of editing a game.
 */
import { describe, expect, it } from "vitest";
import { CATEGORIES, CATEGORY_HEMISPHERE, PICTURES, poolFor } from "@emb/game-sdk/objects";

describe("game objects selection by hemisphere", () => {
  it("is the product owner's table", () => {
    expect(CATEGORY_HEMISPHERE).toEqual({
      flat_objects: "left",
      objects_3d: "right",
      cartoon_faces: "left",
      letters: "left",
      numbers: "left",
      operations: "left",
      shapes: "right",
      cartoons: "left",
      sports: "right",
      road_signs: "right",
      arrows: "right",
      everyday: "left",
    });
    expect([...CATEGORIES].sort()).toEqual(Object.keys(CATEGORY_HEMISPHERE).sort());
  });

  it("gives each hemisphere only its own categories, with pictures in every one", () => {
    for (const side of ["left", "right"] as const) {
      const pool = poolFor(side, "en", null);
      expect(new Set(pool.map((p) => CATEGORY_HEMISPHERE[p.category]))).toEqual(new Set([side]));
      for (const c of CATEGORIES.filter((k) => CATEGORY_HEMISPHERE[k] === side)) expect(pool.some((p) => p.category === c), c).toBe(true);
    }
    expect(new Set(PICTURES.map((p) => p.id)).size).toBe(PICTURES.length);
  });

  it("follows the patient's language for letters, and a fixed category overrides the side", () => {
    expect(poolFor("left", "he", "letters").every((p) => p.script === "hebrew")).toBe(true);
    expect(poolFor("left", "en", "letters").every((p) => p.script === "latin")).toBe(true);
    expect(poolFor("left", "en", "shapes").every((p) => p.category === "shapes")).toBe(true);
  });
});

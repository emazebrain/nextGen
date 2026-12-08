/**
 * Game objects selection by hemisphere (ADR 0040): the one table every game takes its pictures by. Written out here in
 * full so that changing it is a deliberate act, seen in review, and not a side effect of editing a game.
 */
import { describe, expect, it } from "vitest";
import { CATEGORIES, CATEGORY_HEMISPHERE, HUE_SHIFTS, PICTURES, RECOLOURABLE, canRecolour, colourfulness, poolFor, shiftHue } from "@emb/game-sdk/objects";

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

describe("colour variants", () => {
  it("exist only for categories that read as the same picture in another colour", () => {
    expect([...RECOLOURABLE].sort()).toEqual(["arrows", "flat_objects", "letters", "numbers", "operations", "road_signs", "shapes"]);
    for (const c of ["cartoons", "cartoon_faces", "objects_3d", "sports", "everyday"]) expect(PICTURES.filter((p) => p.category === c).some(canRecolour), c).toBe(false);
    expect(HUE_SHIFTS).toEqual([120, 240, 180]);
  });

  it("turn the hue and leave greys, brightness and transparency alone", () => {
    const px = new Uint8ClampedArray([255, 0, 0, 255, 128, 128, 128, 255, 0, 0, 255, 0, 200, 100, 50, 255]);
    shiftHue(px, 120);
    expect([...px.slice(0, 4)]).toEqual([0, 255, 0, 255]); // red → green
    expect([...px.slice(4, 8)]).toEqual([128, 128, 128, 255]); // a grey stays a grey
    expect([...px.slice(8, 12)]).toEqual([0, 0, 255, 0]); // fully transparent: untouched
    const back = new Uint8ClampedArray([200, 100, 50, 255]);
    shiftHue(back, 120);
    shiftHue(back, 240);
    for (const [i, v] of [200, 100, 50, 255].entries()) expect(Math.abs(back[i]! - v)).toBeLessThanOrEqual(2);
  });

  it("measure how colourful a picture is, ignoring see-through pixels", () => {
    expect(colourfulness(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]))).toBe(1);
    expect(colourfulness(new Uint8ClampedArray([90, 90, 90, 255, 255, 0, 0, 10]))).toBe(0);
    expect(colourfulness(new Uint8ClampedArray([]))).toBe(0);
  });
});

/** Where things are on screen in Down They Go (spec 2026-12-08). Pure geometry; y grows downward. */
import type { RegionDirection } from "@emb/game-sdk";
import type { Action } from "./engine.ts";

export interface Point {
  x: number;
  y: number;
}
export interface Field {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The way pictures travel: falling, rising, or moving sideways. */
export type Travel = "ttb" | "btt" | "ltr" | "rtl";
/** Where a reference is, physically. Reference A is the left or the upper one; B the right or the lower one. */
export type Where = "left" | "right" | "up" | "down";

/**
 * A brain-region direction as a way of travel. A diagonal uses its vertical part, with the lane slanted along the
 * diagonal: `slant` is -1 when it enters from the left, 1 from the right, 0 when it is straight.
 */
export function travelFor(direction: RegionDirection): { travel: Travel; slant: -1 | 0 | 1 } {
  switch (direction) {
    case "ttb":
    case "btt":
    case "ltr":
    case "rtl":
      return { travel: direction, slant: 0 };
    case "tldbr":
      return { travel: "ttb", slant: -1 };
    case "trdbl":
      return { travel: "ttb", slant: 1 };
    case "bldtr":
      return { travel: "btt", slant: -1 };
    case "brdtl":
      return { travel: "btt", slant: 1 };
  }
}

export const vertical = (travel: Travel): boolean => travel === "ttb" || travel === "btt";

/** The physical side of reference A and of reference B for a way of travel. */
export function sides(travel: Travel): { a: Where; b: Where } {
  return vertical(travel) ? { a: "left", b: "right" } : { a: "up", b: "down" };
}

export interface Layout {
  /** Side length of a travelling picture, of a reference plate, and of a picture on the pile. */
  item: number;
  ref: number;
  pile: number;
  /** Where a picture enters the lane and where the lane ends. */
  start: Point;
  end: Point;
  /** The two references, in the two corners at the far end of the travel. */
  a: Point;
  b: Point;
  /** The lane, as a band to draw. */
  lane: { x: number; y: number; w: number; h: number };
}

const clampTo = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function layoutFor(field: Field, travel: Travel, slant: -1 | 0 | 1 = 0): Layout {
  const short = Math.min(field.w, field.h);
  const ref = clampTo(short * 0.27, 72, 190);
  const item = clampTo(short * 0.22, 64, 170);
  const pile = item * 0.62;
  const m = Math.max(8, short * 0.018);
  const cx = field.x + field.w / 2;
  const cy = field.y + field.h / 2;
  const near = ref / 2 + m;
  if (vertical(travel)) {
    const down = travel === "ttb";
    const farY = down ? field.y + field.h - near : field.y + near;
    const laneW = Math.max(item * 1.3, Math.min(field.w - 2 * (ref + 2 * m), item * 1.7));
    return {
      item,
      ref,
      pile,
      start: { x: cx + slant * field.w * 0.16, y: down ? field.y - item / 2 : field.y + field.h + item / 2 },
      end: { x: cx, y: down ? field.y + field.h - pile / 2 - m : field.y + pile / 2 + m },
      a: { x: field.x + near, y: farY },
      b: { x: field.x + field.w - near, y: farY },
      lane: { x: cx - laneW / 2, y: field.y, w: laneW, h: field.h },
    };
  }
  const right = travel === "ltr";
  const farX = right ? field.x + field.w - near : field.x + near;
  const laneH = Math.max(item * 1.3, Math.min(field.h - 2 * (ref + 2 * m), item * 1.7));
  return {
    item,
    ref,
    pile,
    start: { x: right ? field.x - item / 2 : field.x + field.w + item / 2, y: cy },
    end: { x: right ? field.x + field.w - pile / 2 - m : field.x + pile / 2 + m, y: cy },
    a: { x: farX, y: field.y + near },
    b: { x: farX, y: field.y + field.h - near },
    lane: { x: field.x, y: cy - laneH / 2, w: field.w, h: laneH },
  };
}

/** Where a picture is when it is `progress` of the way along the lane. */
export function positionAt(layout: Layout, progress: number): Point {
  return { x: layout.start.x + (layout.end.x - layout.start.x) * progress, y: layout.start.y + (layout.end.y - layout.start.y) * progress };
}

/** Where the k-th picture on the pile sits (k = 0 is at the far end), stacked back along the lane. */
export function pileSlot(layout: Layout, travel: Travel, k: number): Point {
  const back = layout.pile * 1.04 * k;
  switch (travel) {
    case "ttb":
      return { x: layout.end.x, y: layout.end.y - back };
    case "btt":
      return { x: layout.end.x, y: layout.end.y + back };
    case "ltr":
      return { x: layout.end.x - back, y: layout.end.y };
    case "rtl":
      return { x: layout.end.x + back, y: layout.end.y };
  }
}

/**
 * What a swipe (or an arrow key) of (dx, dy) means for a way of travel: across the lane it sends the picture to the
 * reference on that side; along the lane, either way, it flicks the picture away. Null when it has no clear direction.
 */
export function actionFor(travel: Travel, dx: number, dy: number): Action | null {
  if (dx === 0 && dy === 0) return null;
  const across = vertical(travel) ? dx : dy;
  const along = vertical(travel) ? dy : dx;
  if (Math.abs(across) > Math.abs(along)) return across < 0 ? "a" : "b";
  return "flick";
}

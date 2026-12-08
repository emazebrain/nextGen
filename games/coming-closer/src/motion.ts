/** Geometry and passes for Coming Closer (spec 2026-12-08). Pure: screen coordinates, y grows downward. */
import type { RegionCompass, RegionDirection } from "@emb/game-sdk";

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

export const DIRECTION_LIST: RegionDirection[] = ["ltr", "rtl", "ttb", "btt", "tldbr", "trdbl", "bldtr", "brdtl"];

/** Which way each direction runs, as signs. Diagonals follow the field's own diagonal (see `pathFor`). */
const SIGN: Record<RegionDirection, Point> = {
  ltr: { x: 1, y: 0 },
  rtl: { x: -1, y: 0 },
  ttb: { x: 0, y: 1 },
  btt: { x: 0, y: -1 },
  tldbr: { x: 1, y: 1 },
  trdbl: { x: -1, y: 1 },
  bldtr: { x: 1, y: -1 },
  brdtl: { x: -1, y: -1 },
};

/** The six movement types, by their stored number (product owner, 2026-11-23). */
export const MOVEMENT_TYPES = ["continuous", "intervals", "continuous-continuous", "continuous-intervals", "intervals-continuous", "intervals-intervals"] as const;
export type MovementType = 0 | 1 | 2 | 3 | 4 | 5;

export type LegKind = "glide" | "jump";
export interface Leg {
  kind: LegKind;
  /** True when the pass is a retreat: the picture moves away again. */
  reverse: boolean;
}

/**
 * The three passes of a round. One-word types approach from far each time; two-word types approach by the first
 * word, retreat by the second, then approach by the first again.
 */
export function legsFor(type: number): Leg[] {
  const fwd = (kind: LegKind): Leg => ({ kind, reverse: false });
  const back = (kind: LegKind): Leg => ({ kind, reverse: true });
  switch (type) {
    case 1:
      return [fwd("jump"), fwd("jump"), fwd("jump")];
    case 2:
      return [fwd("glide"), back("glide"), fwd("glide")];
    case 3:
      return [fwd("glide"), back("jump"), fwd("glide")];
    case 4:
      return [fwd("jump"), back("glide"), fwd("jump")];
    case 5:
      return [fwd("jump"), back("jump"), fwd("jump")];
    default:
      return [fwd("glide"), fwd("glide"), fwd("glide")];
  }
}

/** The unit vector a direction drifts along. Diagonals run at 45°. */
export function unit(direction: RegionDirection): Point {
  const s = SIGN[direction] ?? SIGN.ltr;
  const n = Math.hypot(s.x, s.y);
  return { x: s.x / n, y: s.y / n };
}

/** Whether a picture should be drawn mirrored so it faces the way it travels. Vertical travel never mirrors. */
export function mirrored(faces: "left" | "right" | null, direction: RegionDirection, reverse: boolean): boolean {
  if (!faces) return false;
  const dx = SIGN[direction].x * (reverse ? -1 : 1);
  if (dx === 0) return false;
  return faces === "left" ? dx > 0 : dx < 0;
}

const COMPASS: Record<RegionCompass, Point> = {
  N: { x: 0, y: -1 },
  NE: { x: 1, y: -1 },
  E: { x: 1, y: 0 },
  SE: { x: 1, y: 1 },
  S: { x: 0, y: 1 },
  SW: { x: -1, y: 1 },
  W: { x: -1, y: 0 },
  NW: { x: -1, y: -1 },
};

export const REVERSE: Record<RegionDirection, RegionDirection> = { ltr: "rtl", rtl: "ltr", ttb: "btt", btt: "ttb", tldbr: "brdtl", brdtl: "tldbr", trdbl: "bldtr", bldtr: "trdbl" };

export interface MotionPair {
  movement_types: number[];
  directions: RegionDirection[];
}

/**
 * The directions a round may start in for a given movement type, so the pairing always obeys the eye-movement rule
 * (product owner, 2026-11-26): a continuous pass heads toward the hemisphere being worked, a pass in intervals away
 * from it. The brain region's table already pairs them that way, so:
 *   1. the directions the table lists with this very type;
 *   2. else the directions it lists with a type that starts the same way (gliding or jumping);
 *   3. else its other directions, reversed (the same line, travelled the other way);
 *   4. with no region: left–right, toward the hemisphere when the round starts gliding and away when it starts jumping.
 */
export function directionsForType(type: number, motion: readonly MotionPair[] | undefined, hemisphere: "left" | "right"): RegionDirection[] {
  const pairs = (motion ?? []).filter((m) => m.directions.length > 0);
  const starts = (t: number) => legsFor(t)[0]!.kind;
  const exact = pairs.filter((m) => m.movement_types.includes(type)).flatMap((m) => m.directions);
  if (exact.length) return exact;
  const alike = pairs.filter((m) => m.movement_types.some((t) => starts(t) === starts(type))).flatMap((m) => m.directions);
  if (alike.length) return alike;
  const others = pairs.flatMap((m) => m.directions).map((d) => REVERSE[d]);
  if (others.length) return others;
  const toward: RegionDirection = hemisphere === "right" ? "ltr" : "rtl";
  return [starts(type) === "glide" ? toward : REVERSE[toward]];
}

const inside = (p: Point, f: Field, m: number): boolean => p.x >= f.x + m && p.x <= f.x + f.w - m && p.y >= f.y + m && p.y <= f.y + f.h - m;

export interface Avoid {
  x: number;
  y: number;
  r: number;
}

/**
 * Where the contour sits: toward the target location (a compass point), inside the field with the whole contour
 * showing, and clear of the Stop button. `jitter` (two numbers in 0..1) moves it a little from round to round.
 */
export function placeContour(field: Field, size: number, location: RegionCompass | undefined, jitter: [number, number], avoid?: Avoid): Point {
  const m = size * 0.56;
  const half = { x: Math.max(0, field.w / 2 - m), y: Math.max(0, field.h / 2 - m) };
  const lean = location ? COMPASS[location] : { x: 0, y: 0 };
  // Most of the way toward the target location, plus a small random shift so the place is not learned.
  const p = {
    x: field.x + field.w / 2 + half.x * (lean.x * 0.6 + (jitter[0] - 0.5) * 0.5),
    y: field.y + field.h / 2 + half.y * (lean.y * 0.6 + (jitter[1] - 0.5) * 0.5),
  };
  const clampIn = () => {
    p.x = Math.max(field.x + Math.min(m, field.w / 2), Math.min(field.x + field.w - Math.min(m, field.w / 2), p.x));
    p.y = Math.max(field.y + Math.min(m, field.h / 2), Math.min(field.y + field.h - Math.min(m, field.h / 2), p.y));
  };
  clampIn();
  if (avoid) {
    const clear = avoid.r + size * 0.62;
    for (let i = 0; i < 24; i++) {
      const dx = p.x - avoid.x;
      const dy = p.y - avoid.y;
      const dist = Math.hypot(dx, dy);
      if (dist >= clear) break;
      // Away from the button; when the edge blocks that way, slide toward the middle of the field.
      const k = (clear - dist + 2) / Math.max(1, dist);
      p.x += dx * k + (field.x + field.w / 2 - p.x) * 0.12;
      p.y += dy * k + (field.y + field.h / 2 - p.y) * 0.12;
      clampIn();
    }
  }
  return p;
}

/**
 * How far the picture drifts, in px per unit of size: at size s its centre is `drift × (s − 1)` along the direction
 * from the contour's centre, so it comes from behind the contour, lands on it at s = 1 and carries on. That is the
 * line a real object approaching from that side would follow on screen. Kept short enough that the far end of the
 * line (where the picture would vanish into the distance) is inside the field.
 */
export function driftFor(direction: RegionDirection, field: Field, centre: Point, size: number): number {
  const u = unit(direction);
  let drift = size * 1.1;
  for (let i = 0; i < 12 && drift > size * 0.3; i++) {
    if (inside({ x: centre.x - u.x * drift, y: centre.y - u.y * drift }, field, size * 0.1)) break;
    drift *= 0.85;
  }
  return Math.max(size * 0.3, drift);
}

/** The picture's centre when it is `size` times the contour's size. */
export function positionAt(centre: Point, direction: RegionDirection, drift: number, size: number): Point {
  const u = unit(direction);
  return { x: centre.x + u.x * drift * (size - 1), y: centre.y + u.y * drift * (size - 1) };
}

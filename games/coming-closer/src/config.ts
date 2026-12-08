/** Difficulty for Coming Closer (spec 2026-12-08): a level sets how long the picture fits its contour. */
export const MAX_LEVEL = 30;

/** A stop is right when the picture's size is within this share of the contour's size. */
export const TOLERANCE = 0.1;
/** How large the picture gets before a pass ends, as a share of the contour's size: it has "passed" the viewer. */
export const END_SIZE = 1.6;
/** The picture starts a round at a size drawn from this range (share of the contour's), so there is no learned beat. */
export const START_SIZE: [number, number] = [0.25, 0.4];
/** In a pass in intervals the picture shows for this share of the time on each step, then blinks off. */
export const STEP_VISIBLE = 0.7;
/** A step never shows for less than this, so the blinking stays under three a second. */
export const MIN_DWELL_MS = 340;
/** How long the picture stays frozen after a stop, before the next round. */
export const FREEZE_MS = 500;
export const PASSES = 3;
/** The picture turns as it comes from this level on: where difficulty 5 starts (product owner, 2026-12-08). */
export const ROTATION_FROM_LEVEL = 21;
/** How far the picture turns over one pass, in radians: half a turn, or a quarter with reduced motion. */
export const TURN = Math.PI;
export const TURN_REDUCED = Math.PI / 2;

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Depth. The contour is at depth 1; a picture at depth d is drawn at 1/d of the contour's size, as an object that far
 * away looks. The right zone, in depth, is from 1/(1+TOLERANCE) to 1/(1−TOLERANCE).
 */
export const ZONE_DEPTH = 1 / (1 - TOLERANCE) - 1 / (1 + TOLERANCE);
export const NEAR_DEPTH = 1 / END_SIZE;

export interface LevelSettings {
  /** Contour size as a share of the play field's short side. */
  size: number;
  /** Continuous: how long the picture stays inside the right zone, in ms. Speed follows from this. */
  windowMs: number;
  /** Intervals: how many depths a pass shows (8–12). */
  steps: number;
  /** Intervals: time on each step, in ms. */
  dwellMs: number;
  rotation: boolean;
}

/** Values at levels 1, 6, 11, 16, 21, 26 and the end point after 30; levels in between step evenly. */
const ANCHORS: Omit<LevelSettings, "rotation">[] = [
  { size: 0.4, windowMs: 420, steps: 8, dwellMs: 650 },
  { size: 0.37, windowMs: 340, steps: 9, dwellMs: 550 },
  { size: 0.34, windowMs: 270, steps: 10, dwellMs: 450 },
  { size: 0.31, windowMs: 210, steps: 10, dwellMs: 380 },
  { size: 0.28, windowMs: 160, steps: 11, dwellMs: 340 },
  { size: 0.26, windowMs: 115, steps: 12, dwellMs: 340 },
  { size: 0.24, windowMs: 100, steps: 12, dwellMs: 340 },
];

export function levelSettings(level: number): LevelSettings {
  const lv = clamp(Math.round(level), 1, MAX_LEVEL);
  const l = lv - 1;
  const band = Math.floor(l / 5);
  const f = (l % 5) / 5;
  const a = ANCHORS[band]!;
  const b = ANCHORS[band + 1]!;
  const mix = (x: number, y: number) => x + (y - x) * f;
  return {
    size: mix(a.size, b.size),
    windowMs: Math.round(mix(a.windowMs, b.windowMs)),
    steps: a.steps,
    dwellMs: Math.max(MIN_DWELL_MS, Math.round(mix(a.dwellMs, b.dwellMs))),
    rotation: lv >= ROTATION_FROM_LEVEL,
  };
}

/** Approach speed in depth units per ms: the right zone is ZONE_DEPTH deep and lasts the level's window. */
export function approachSpeed(level: number, speedScale = 1): number {
  return (ZONE_DEPTH / levelSettings(level).windowMs) * clamp(speedScale, 0.5, 1);
}

/** The assignment's difficulty (1–5) picks the starting level: 1, 6, 11, 16, 21. */
export function startLevel(difficulty: number): number {
  return (clamp(Math.round(difficulty), 1, 5) - 1) * 5 + 1;
}

/** Two on-time stops in a row go up a level; two wrong in a row go down. */
export function nextLevel(level: number, sinceChange: boolean[]): number {
  if (sinceChange.length < 2) return level;
  const [a, b] = sinceChange.slice(-2);
  if (a && b) return clamp(level + 1, 1, MAX_LEVEL);
  if (!a && !b) return clamp(level - 1, 1, MAX_LEVEL);
  return level;
}

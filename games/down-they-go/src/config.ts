/** Difficulty for Down They Go (spec 2026-12-08): a level sets how fast pictures cross the lane and what they are. */
export const MAX_LEVEL = 30;
/** This many pictures on the pile cost a life, and the pile clears. */
export const PILE_LIMIT = 3;
/** The two references change after this many pictures. */
export const SET_SIZE = 10;
/** Never more than this many pictures in the lane at once. */
export const MAX_IN_LANE = 2;
/** In intervals a picture never moves faster than this, so its jumps stay under three a second. */
export const MIN_STEP_MS = 340;
/** At the first levels the next picture comes this long after the last one was dealt with. */
export const SERIAL_PAUSE_MS = 350;
/** The picture turns as it travels from this level on: where difficulty 5 starts, as in Coming Closer. */
export const ROTATION_FROM_LEVEL = 21;
/** How much of the matches belong to the reference nearest the brain region's target location. */
export const LEAN = 2 / 3;
/** Four right in a row go up a level; two wrong in a row go down. */
export const UP_AFTER = 4;
export const DOWN_AFTER = 2;

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export interface LevelSettings {
  /** Time to cross the lane, in ms. */
  crossMs: number;
  /** Time from one picture appearing to the next, in ms; null = the next comes once the last is dealt with. */
  gapMs: number | null;
  /** Share of pictures that match neither reference. */
  noMatch: number;
  /** Of those, the share that are a reference in another colour (where colour variants exist). */
  colourShare: number;
  /** Intervals: how many steps a crossing takes. */
  steps: number;
  rotation: boolean;
}

/** Values at levels 1, 6, 11, 16, 21, 26 and the end point after 30; levels in between step evenly. */
const ANCHORS = [
  { crossMs: 5000, gapMs: 3200, noMatch: 0, colourShare: 0 },
  { crossMs: 4000, gapMs: 2600, noMatch: 0.15, colourShare: 0 },
  { crossMs: 3200, gapMs: 2000, noMatch: 0.25, colourShare: 1 / 3 },
  { crossMs: 2600, gapMs: 1600, noMatch: 0.3, colourShare: 0.5 },
  { crossMs: 2100, gapMs: 1300, noMatch: 0.35, colourShare: 0.5 },
  { crossMs: 1700, gapMs: 1100, noMatch: 0.35, colourShare: 2 / 3 },
  { crossMs: 1400, gapMs: 900, noMatch: 0.35, colourShare: 2 / 3 },
];

export function levelSettings(level: number, speedScale = 1): LevelSettings {
  const lv = clamp(Math.round(level), 1, MAX_LEVEL);
  const l = lv - 1;
  const band = Math.floor(l / 5);
  const f = (l % 5) / 5;
  const a = ANCHORS[band]!;
  const b = ANCHORS[band + 1]!;
  const mix = (x: number, y: number) => x + (y - x) * f;
  const scale = clamp(speedScale, 0.5, 1);
  const crossMs = Math.round(mix(a.crossMs, b.crossMs) / scale);
  return {
    crossMs,
    // Levels 1–5: one picture at a time.
    gapMs: lv <= 5 ? null : Math.round(mix(a.gapMs, b.gapMs) / scale),
    // Level 1 has no mismatches at all; they come in gently from level 2.
    noMatch: mix(a.noMatch, b.noMatch),
    // Colour variants start at level 11, not before.
    colourShare: lv < 11 ? 0 : mix(a.colourShare, b.colourShare),
    steps: clamp(Math.floor(crossMs / MIN_STEP_MS), 3, 8),
    rotation: lv >= ROTATION_FROM_LEVEL,
  };
}

/** The assignment's difficulty (1–5) picks the starting level: 1, 6, 11, 16, 21. */
export function startLevel(difficulty: number): number {
  return (clamp(Math.round(difficulty), 1, 5) - 1) * 5 + 1;
}

/** The level after a picture: `right` and `wrong` are the runs of right and wrong answers since the last change. */
export function nextLevel(level: number, right: number, wrong: number, maxLevel = MAX_LEVEL): number {
  if (right >= UP_AFTER) return clamp(level + 1, 1, Math.min(maxLevel, MAX_LEVEL));
  if (wrong >= DOWN_AFTER) return clamp(level - 1, 1, MAX_LEVEL);
  return level;
}

/**
 * Down They Go as pure logic (spec 2026-12-08). No clock and no drawing: the renderer owns time (it stops while paused)
 * and tells the sorter what time it is and what the child did; the sorter says what happened.
 *
 * Pictures cross a lane toward its far end. A swipe acts on the leading picture: toward reference A, toward
 * reference B, or a flick along the lane. A picture dealt with wrongly, or not at all, lands on the pile; a full
 * pile is reported and clears.
 */
import { DOWN_AFTER, MAX_IN_LANE, MAX_LEVEL, PILE_LIMIT, SERIAL_PAUSE_MS, UP_AFTER, levelSettings, nextLevel } from "./config.ts";

/** What a picture is, relative to the two references. */
export type Kind = "a" | "b" | "other" | "colour";
/** What the child did: swiped toward A, toward B, or flicked along the lane. */
export type Action = "a" | "b" | "flick";
/** The kinds of mistake, each pointing somewhere different (see Results in the spec). */
export type Slip = "wrong_side" | "wrong_flick" | "false_sort" | "colour_slip" | "missed";

export interface Item {
  id: number;
  kind: Kind;
  picture: string;
  category: string;
  /** Degrees the hue is turned; 0 for the picture's own colours. */
  hue: number;
  spawnAt: number;
  crossMs: number;
  /** Steps per crossing when it moves in intervals; 0 = continuous. */
  steps: number;
  /** -1, 0 or 1: turning counter-clockwise, not at all, clockwise. */
  spin: -1 | 0 | 1;
  level: number;
  set: number;
}

/** What should be done with a picture of this kind. */
export const expected = (kind: Kind): Action => (kind === "a" ? "a" : kind === "b" ? "b" : "flick");

/** Judges what was done (null = nothing, it reached the far end). */
export function classify(kind: Kind, action: Action | null): { correct: boolean; slip: Slip | null } {
  if (action === null) return { correct: false, slip: "missed" };
  if (action === expected(kind)) return { correct: true, slip: null };
  if (kind === "a" || kind === "b") return { correct: false, slip: action === "flick" ? "wrong_flick" : "wrong_side" };
  return { correct: false, slip: kind === "colour" ? "colour_slip" : "false_sort" };
}

/** How far along the lane a picture is at time `t`: 0 at the start, 1 at the far end. In intervals it moves in jumps. */
export function progressAt(item: Pick<Item, "spawnAt" | "crossMs" | "steps">, t: number): number {
  const p = Math.max(0, Math.min(1, (t - item.spawnAt) / item.crossMs));
  if (!item.steps) return p;
  // A step at a time, shown from the first step on, reaching the far end only when its time is up.
  return p >= 1 ? 1 : Math.floor(p * item.steps) / item.steps;
}

export type SorterEvent =
  | { type: "spawn"; item: Item }
  | { type: "resolved"; item: Item; action: Action | null; correct: boolean; slip: Slip | null; rtMs: number | null; at: number }
  | { type: "pile"; count: number; full: boolean }
  | { type: "level"; from: number; to: number };

export interface SorterOptions {
  level: number;
  maxLevel?: number;
  speedScale?: number;
  /** Makes the next picture. The planner decides its kind and picture; the sorter gives it its timing. */
  next: (level: number, index: number) => Omit<Item, "id" | "spawnAt" | "crossMs" | "level">;
  /** Practice: the level never changes and nothing piles up. */
  practice?: boolean;
}

export class Sorter {
  level: number;
  pile = 0;
  /** While true no new picture appears (the renderer holds the lane to change the references). */
  hold = false;
  private active: Item[] = [];
  private count = 0;
  private lastSpawn = -Infinity;
  private lastResolved = -Infinity;
  private right = 0;
  private wrong = 0;
  private readonly maxLevel: number;

  constructor(private readonly o: SorterOptions) {
    this.level = o.level;
    this.maxLevel = o.maxLevel ?? MAX_LEVEL;
  }

  /** The pictures in the lane, leading one first. */
  get items(): readonly Item[] {
    return this.active;
  }

  /** The picture a swipe acts on: the one that has been in the lane longest, so is nearest the far end. */
  get lead(): Item | null {
    return this.active[0] ?? null;
  }

  /** Moves time on to `t`: pictures that reached the far end land on the pile; a new one appears when it is due. */
  tick(t: number): SorterEvent[] {
    const out: SorterEvent[] = [];
    for (const item of [...this.active]) {
      if (t - item.spawnAt >= item.crossMs) out.push(...this.settle(item, null, t));
    }
    const s = levelSettings(this.level, this.o.speedScale);
    const due =
      this.active.length === 0
        ? t - this.lastResolved >= SERIAL_PAUSE_MS || this.count === 0
        : s.gapMs !== null && this.active.length < MAX_IN_LANE && t - this.lastSpawn >= s.gapMs;
    if (due && !this.hold) {
      const made = this.o.next(this.level, this.count);
      const item: Item = { ...made, id: ++this.count, spawnAt: t, crossMs: s.crossMs, level: this.level };
      this.active.push(item);
      this.lastSpawn = t;
      out.push({ type: "spawn", item });
    }
    return out;
  }

  /** The child swiped at time `t`. Acts on the leading picture; nothing happens when the lane is empty. */
  swipe(t: number, action: Action): SorterEvent[] {
    const item = this.lead;
    return item ? this.settle(item, action, t) : [];
  }

  private settle(item: Item, action: Action | null, t: number): SorterEvent[] {
    this.active = this.active.filter((i) => i !== item);
    this.lastResolved = t;
    const { correct, slip } = classify(item.kind, action);
    const out: SorterEvent[] = [{ type: "resolved", item, action, correct, slip, rtMs: action === null ? null : Math.round(t - item.spawnAt), at: progressAt(item, t) }];
    if (this.o.practice) return out;
    if (!correct) {
      this.pile += 1;
      const full = this.pile >= PILE_LIMIT;
      out.push({ type: "pile", count: this.pile, full });
      if (full) this.pile = 0;
    }
    this.right = correct ? this.right + 1 : 0;
    this.wrong = correct ? 0 : this.wrong + 1;
    const to = nextLevel(this.level, this.right, this.wrong, this.maxLevel);
    if (to !== this.level) {
      out.push({ type: "level", from: this.level, to });
      this.level = to;
      this.right = 0;
      this.wrong = 0;
    } else if (this.right >= UP_AFTER || this.wrong >= DOWN_AFTER) {
      // At the top or bottom level the run starts again, so the count does not grow without end.
      this.right = 0;
      this.wrong = 0;
    }
    return out;
  }
}

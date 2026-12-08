/**
 * A round of Coming Closer as pure functions of time (spec 2026-12-08). The renderer owns the clock (it stops while
 * paused) and asks how deep the picture is and how a stop at time t is judged. No clock, no I/O, no randomness.
 *
 * Depth: the contour is at depth 1. The picture approaches at constant speed in depth, from `far` to `near`, and is
 * drawn at 1/depth of the contour's size, so it grows slowly while far and fast when near, as an approaching object
 * does. A retreat runs the same line backwards.
 */
import { PASSES, STEP_VISIBLE, TOLERANCE } from "./config.ts";
import type { Leg, LegKind } from "./motion.ts";

export interface RoundPlan {
  legs: Leg[];
  /** Depth where an approach starts (> 1) and where it ends (< 1). */
  far: number;
  near: number;
  /** Continuous: depth units per ms. */
  speed: number;
  /** Intervals: steps per pass, time on each, the contour's step (counted from the far end), depth between steps. */
  steps: number;
  dwellMs: number;
  targetStep: number;
  stepDepth: number;
  /** Radians the picture is turned per unit of depth away from the contour (signed; 0 = no rotation). */
  turn: number;
}

export type StopClass = "early" | "on_time" | "late" | "no_stop";
export type Way = "approach" | "retreat";

export interface StopResult {
  cls: StopClass;
  /** 1–3; the pass the stop came on. Null when there was no stop. */
  pass: number | null;
  kind: LegKind | null;
  way: Way | null;
  /** Continuous only: ms between the stop and the moment the picture fitted exactly (negative = early). */
  errorMs: number | null;
  /** The picture's size at the stop, as a share of the contour's (1 = exact). Null when there was no stop. */
  size: number | null;
  /** Intervals only: how many steps off (negative = before the contour's step). */
  stepsOff: number | null;
  /** Where the picture is frozen. */
  depth: number | null;
}

export interface View {
  /** 0-based pass. */
  pass: number;
  kind: LegKind;
  reverse: boolean;
  depth: number;
  visible: boolean;
}

export const sizeAt = (depth: number): number => 1 / depth;
export const glideMs = (plan: RoundPlan): number => (plan.far - plan.near) / plan.speed;
export const legMs = (plan: RoundPlan, leg: Leg): number => (leg.kind === "glide" ? glideMs(plan) : plan.steps * plan.dwellMs);
export const roundMs = (plan: RoundPlan): number => plan.legs.reduce((s, l) => s + legMs(plan, l), 0);

/** The depth of step `i`, counted from the far end. Step `targetStep` is exactly on the contour. */
export const stepDepthAt = (plan: RoundPlan, i: number): number => 1 + (plan.targetStep - i) * plan.stepDepth;

/** How far the picture is turned at a depth: upright (0) exactly on the contour. */
export const angleAt = (plan: RoundPlan, depth: number): number => plan.turn * (depth - 1);

function locate(plan: RoundPlan, t: number): { index: number; leg: Leg; into: number } | null {
  let start = 0;
  for (let i = 0; i < plan.legs.length && i < PASSES; i++) {
    const leg = plan.legs[i]!;
    const ms = legMs(plan, leg);
    if (t < start + ms) return { index: i, leg, into: Math.max(0, t - start) };
    start += ms;
  }
  return null;
}

/** Which step (counted from the far end) a pass in intervals is on, `into` ms after it began. */
function stepAt(plan: RoundPlan, leg: Leg, into: number): number {
  const n = Math.min(plan.steps - 1, Math.floor(into / plan.dwellMs));
  return leg.reverse ? plan.steps - 1 - n : n;
}

const glideDepth = (plan: RoundPlan, leg: Leg, into: number): number => (leg.reverse ? plan.near + plan.speed * into : plan.far - plan.speed * into);

/** How deep the picture is at `t` ms into the round, or null once all three passes have gone by. */
export function viewAt(plan: RoundPlan, t: number): View | null {
  const at = locate(plan, t);
  if (!at) return null;
  const { index, leg, into } = at;
  if (leg.kind === "glide") return { pass: index, kind: "glide", reverse: leg.reverse, depth: glideDepth(plan, leg, into), visible: true };
  const inSlot = (into % plan.dwellMs) / plan.dwellMs;
  return { pass: index, kind: "jump", reverse: leg.reverse, depth: stepDepthAt(plan, stepAt(plan, leg, into)), visible: inSlot < STEP_VISIBLE };
}

/** Judges a stop at `t` ms into the round. After the third pass it is "no stop". */
export function judge(plan: RoundPlan, t: number): StopResult {
  const at = locate(plan, t);
  if (!at) return { cls: "no_stop", pass: null, kind: null, way: null, errorMs: null, size: null, stepsOff: null, depth: null };
  const { index, leg, into } = at;
  const way: Way = leg.reverse ? "retreat" : "approach";
  if (leg.kind === "glide") {
    const depth = glideDepth(plan, leg, into);
    const size = sizeAt(depth);
    const fitAt = (leg.reverse ? 1 - plan.near : plan.far - 1) / plan.speed;
    // Too small on the way in is early; too small on the way out is late.
    const before = leg.reverse ? size > 1 : size < 1;
    const cls: StopClass = Math.abs(size - 1) <= TOLERANCE + 1e-9 ? "on_time" : before ? "early" : "late";
    return { cls, pass: index + 1, kind: "glide", way, errorMs: into - fitAt, size, stepsOff: null, depth };
  }
  const step = stepAt(plan, leg, into);
  // Counted along the way of travel, so "before" is always negative.
  const stepsOff = (step - plan.targetStep) * (leg.reverse ? -1 : 1);
  const depth = stepDepthAt(plan, step);
  const cls: StopClass = stepsOff === 0 ? "on_time" : stepsOff < 0 ? "early" : "late";
  return { cls, pass: index + 1, kind: "jump", way, errorMs: null, size: sizeAt(depth), stepsOff, depth };
}

/**
 * The stop's error in the early/late sense, as a share of the contour's size: negative = early, positive = late,
 * whichever way the picture was travelling. On an approach early means still too small; on a retreat, still too large.
 */
export function signedError(size: number, way: Way): number {
  return way === "approach" ? size - 1 : 1 - size;
}

/**
 * Share of the contour's inside covered by the picture when it is `size` times the contour's size and its centre is
 * off by (dx, dy) contour lengths. `mask` is the picture's own shape on an n × n grid (non-zero = solid).
 */
export function coverage(mask: Uint8Array, n: number, size: number, dx: number, dy: number): number {
  const c = (n - 1) / 2;
  let solid = 0;
  let covered = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!mask[y * n + x]) continue;
      solid++;
      const px = Math.round(c + (x - c - dx * n) / size);
      const py = Math.round(c + (y - c - dy * n) / size);
      if (px >= 0 && px < n && py >= 0 && py < n && mask[py * n + px]) covered++;
    }
  }
  return solid === 0 ? 0 : covered / solid;
}

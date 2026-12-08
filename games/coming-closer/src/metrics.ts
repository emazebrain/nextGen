/**
 * Session measures for Coming Closer, from the round records (spec 2026-12-08, "Results"). Pure.
 *
 * The headline is the picture's size at the stop, which is the depth judgement itself and means the same at every
 * level and screen size: how far off (depth_error), which way (depth_bias: negative = early) and how steady
 * (depth_spread). Timing in ms is kept as a supporting measure.
 */
import { signedError, type StopClass, type Way } from "./engine.ts";
import type { LegKind } from "./motion.ts";

export interface RoundRecord {
  level: number;
  picture: string;
  category: string;
  direction: string;
  movementType: number;
  rotation: "none" | "cw" | "ccw";
  cls: StopClass;
  /** 1–3, or null when there was no stop. */
  pass: number | null;
  /** The kind of pass the stop came on; for a round with no stop, the kind of its last pass. */
  kind: LegKind;
  /** Approach or retreat at the stop; for a round with no stop, the way of its last pass. */
  way: Way;
  /** Continuous stops only: signed timing error in ms (negative = early). */
  errorMs: number | null;
  /** The picture's size at the stop as a share of the contour's (1 = exact); null when there was no stop. */
  size: number | null;
  /** Stops in intervals only: steps off (negative = before). */
  stepsOff: number | null;
  /** Share of the contour's inside covered at the stop (0–1); null when there was no stop. */
  coverage: number | null;
  strayTaps: number;
}

export const METRIC_KEYS = [
  "accuracy", "depth_error", "depth_bias", "depth_spread", "early_rate", "late_rate", "no_stop_rate",
  "timing_error_ms", "timing_bias_ms", "timing_spread_ms", "first_pass_rate",
  "approach_accuracy", "retreat_accuracy", "continuous_accuracy", "interval_accuracy", "rotation_accuracy",
  "stray_taps", "highest_level", "best_streak",
] as const;

const mean = (v: number[]): number | null => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);
const share = (part: number, whole: number): number | null => (whole ? part / whole : null);
const round = (v: number | null, digits = 0): number | null => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const spread = (v: number[]): number | null => {
  if (v.length < 2) return null;
  const m = mean(v)!;
  return Math.sqrt(v.reduce((s, e) => s + (e - m) ** 2, 0) / (v.length - 1));
};
const onTimeShare = (rows: RoundRecord[]): number | null => share(rows.filter((r) => r.cls === "on_time").length, rows.length);

export function computeMetrics(records: RoundRecord[]): Record<(typeof METRIC_KEYS)[number], number | null> {
  const n = records.length;
  const count = (cls: StopClass) => records.filter((r) => r.cls === cls).length;
  const onTime = records.filter((r) => r.cls === "on_time");
  // Signed in the early/late sense, whichever way the picture was travelling.
  const depth = records.filter((r) => r.size !== null).map((r) => signedError(r.size!, r.way));
  const ms = records.filter((r) => r.errorMs !== null).map((r) => r.errorMs!);
  let streak = 0;
  let best = 0;
  for (const r of records) {
    streak = r.cls === "on_time" ? streak + 1 : 0;
    best = Math.max(best, streak);
  }
  return {
    accuracy: round(share(onTime.length, n), 3),
    depth_error: round(mean(depth.map(Math.abs)), 3),
    depth_bias: round(mean(depth), 3),
    depth_spread: round(spread(depth), 3),
    early_rate: round(share(count("early"), n), 3),
    late_rate: round(share(count("late"), n), 3),
    no_stop_rate: round(share(count("no_stop"), n), 3),
    timing_error_ms: round(mean(ms.map(Math.abs))),
    timing_bias_ms: round(mean(ms)),
    timing_spread_ms: round(spread(ms)),
    first_pass_rate: round(share(onTime.filter((r) => r.pass === 1).length, onTime.length), 3),
    approach_accuracy: round(onTimeShare(records.filter((r) => r.way === "approach")), 3),
    retreat_accuracy: round(onTimeShare(records.filter((r) => r.way === "retreat")), 3),
    continuous_accuracy: round(onTimeShare(records.filter((r) => r.kind === "glide")), 3),
    interval_accuracy: round(onTimeShare(records.filter((r) => r.kind === "jump")), 3),
    rotation_accuracy: round(onTimeShare(records.filter((r) => r.rotation !== "none")), 3),
    stray_taps: n ? records.reduce((s, r) => s + r.strayTaps, 0) : null,
    highest_level: n ? Math.max(...records.map((r) => r.level)) : null,
    best_streak: n ? best : null,
  };
}

/**
 * One entry per round, for the therapist's stop strip and breakdown table: the signed error (negative = early) as a
 * share of the contour's size, or null when there was no stop, with what kind of round it was. Small on purpose: it
 * travels with the session's measures.
 *   e: error · c: class (e/o/l/n) · w: approach or retreat (a/r) · k: continuous or steps (c/s) · r: rotated (0/1)
 *   d: direction · l: level
 */
export interface StopMark {
  e: number | null;
  c: "e" | "o" | "l" | "n";
  w: "a" | "r";
  k: "c" | "s";
  r: 0 | 1;
  d: string;
  l: number;
}

const CLS: Record<StopClass, StopMark["c"]> = { early: "e", on_time: "o", late: "l", no_stop: "n" };

export function stopMarks(records: RoundRecord[]): StopMark[] {
  return records.map((r) => ({
    e: r.size === null ? null : Math.round(signedError(r.size, r.way) * 1000) / 1000,
    c: CLS[r.cls],
    w: r.way === "approach" ? "a" : "r",
    k: r.kind === "glide" ? "c" : "s",
    r: r.rotation === "none" ? 0 : 1,
    d: r.direction,
    l: r.level,
  }));
}

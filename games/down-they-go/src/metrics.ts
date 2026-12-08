/**
 * Session measures for Down They Go, from one record per picture (spec 2026-12-08, "Results"). Pure.
 *
 * This is a reaction game, so response time is a main measure. The other question is what kind of slip the child
 * makes: to the other reference (recognition), sorting a picture that matched neither (holding back), sorting a
 * colour variant (attention to detail), or not acting in time.
 */
import type { Action, Kind, Slip } from "./engine.ts";
import type { Travel, Where } from "./layout.ts";

export interface ItemRecord {
  level: number;
  picture: string;
  category: string;
  kind: Kind;
  /** Where the matching reference was, physically; null for a picture that matched neither. */
  where: Where | null;
  /** What the child did; null = nothing. */
  action: Action | null;
  correct: boolean;
  slip: Slip | null;
  /** Ms from the picture appearing to the swipe; null when there was none. */
  rtMs: number | null;
  /** How far along the lane the picture was at the swipe (0–1). */
  at: number;
  travel: Travel;
  stepped: boolean;
  rotated: boolean;
}

export const METRIC_KEYS = [
  "accuracy", "rt_spread_ms", "wrong_side_rate", "false_sort_rate", "colour_slip_rate", "wrong_flick_rate", "missed_rate",
  "left_accuracy", "right_accuracy", "up_accuracy", "down_accuracy", "left_rt_ms", "right_rt_ms", "up_rt_ms", "down_rt_ms",
  "piles", "sorted_per_minute", "stray_taps", "highest_level", "best_streak",
] as const;

const share = (part: number, whole: number): number | null => (whole ? part / whole : null);
const round = (v: number | null, digits = 0): number | null => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const median = (v: number[]): number | null => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const spread = (v: number[]): number | null => {
  if (v.length < 2) return null;
  const m = v.reduce((s, x) => s + x, 0) / v.length;
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
};

export interface Extras {
  piles: number;
  strayTaps: number;
  /** Time actually played, in ms. */
  activeMs: number;
}

export function computeMetrics(records: ItemRecord[], extra: Extras): Record<(typeof METRIC_KEYS)[number], number | null> {
  const n = records.length;
  const matches = records.filter((r) => r.kind === "a" || r.kind === "b");
  const others = records.filter((r) => r.kind === "other");
  const colours = records.filter((r) => r.kind === "colour");
  const slips = (rows: ItemRecord[], slip: Slip) => rows.filter((r) => r.slip === slip).length;
  const right = records.filter((r) => r.correct);
  const rt = (rows: ItemRecord[]) => rows.filter((r) => r.correct && r.rtMs !== null).map((r) => r.rtMs!);
  const at = (where: Where) => matches.filter((r) => r.where === where);
  let streak = 0;
  let best = 0;
  for (const r of records) {
    streak = r.correct ? streak + 1 : 0;
    best = Math.max(best, streak);
  }
  return {
    accuracy: round(share(right.length, n), 3),
    rt_spread_ms: round(spread(rt(records))),
    wrong_side_rate: round(share(slips(matches, "wrong_side"), matches.length), 3),
    false_sort_rate: round(share(slips(others, "false_sort"), others.length), 3),
    colour_slip_rate: round(share(slips(colours, "colour_slip"), colours.length), 3),
    wrong_flick_rate: round(share(slips(matches, "wrong_flick"), matches.length), 3),
    missed_rate: round(share(slips(records, "missed"), n), 3),
    left_accuracy: round(share(at("left").filter((r) => r.correct).length, at("left").length), 3),
    right_accuracy: round(share(at("right").filter((r) => r.correct).length, at("right").length), 3),
    up_accuracy: round(share(at("up").filter((r) => r.correct).length, at("up").length), 3),
    down_accuracy: round(share(at("down").filter((r) => r.correct).length, at("down").length), 3),
    left_rt_ms: round(median(rt(at("left")))),
    right_rt_ms: round(median(rt(at("right")))),
    up_rt_ms: round(median(rt(at("up")))),
    down_rt_ms: round(median(rt(at("down")))),
    piles: n ? extra.piles : null,
    sorted_per_minute: n && extra.activeMs > 0 ? round(right.length / (extra.activeMs / 60000), 1) : null,
    stray_taps: n ? extra.strayTaps : null,
    highest_level: n ? Math.max(...records.map((r) => r.level)) : null,
    best_streak: n ? best : null,
  };
}

/** The counts behind the rates, for the therapist's card: how many pictures of each kind, and how many slips of each kind. */
export function slipCounts(records: ItemRecord[]): { shown: number; matches: number; others: number; colours: number; wrong_side: number; wrong_flick: number; false_sort: number; colour_slip: number; missed: number } {
  const c = (slip: Slip) => records.filter((r) => r.slip === slip).length;
  return {
    shown: records.length,
    matches: records.filter((r) => r.kind === "a" || r.kind === "b").length,
    others: records.filter((r) => r.kind === "other").length,
    colours: records.filter((r) => r.kind === "colour").length,
    wrong_side: c("wrong_side"),
    wrong_flick: c("wrong_flick"),
    false_sort: c("false_sort"),
    colour_slip: c("colour_slip"),
    missed: c("missed"),
  };
}

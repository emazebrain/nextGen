import { describe, expect, it } from "vitest";
import { METRIC_KEYS, computeMetrics, slipCounts, type ItemRecord } from "../src/metrics.ts";

const row = (over: Partial<ItemRecord>): ItemRecord => ({ level: 6, picture: "p", category: "shapes", kind: "a", where: "left", action: "a", correct: true, slip: null, rtMs: 900, at: 0.3, travel: "ttb", stepped: false, rotated: false, ...over });
const extra = { piles: 0, strayTaps: 0, activeMs: 60000 };

describe("session measures", () => {
  it("are all empty for a session with no pictures", () => {
    const m = computeMetrics([], extra);
    expect(Object.keys(m).sort()).toEqual([...METRIC_KEYS].sort());
    for (const k of METRIC_KEYS) expect(m[k], k).toBeNull();
  });

  it("give each kind of slip as a share of the pictures it could happen to", () => {
    const rows = [
      row({}),
      row({ kind: "b", where: "right", action: "b" }),
      row({ kind: "b", where: "right", action: "a", correct: false, slip: "wrong_side" }),
      row({ action: "flick", correct: false, slip: "wrong_flick" }),
      row({ kind: "other", where: null, action: "flick" }),
      row({ kind: "other", where: null, action: "b", correct: false, slip: "false_sort" }),
      row({ kind: "colour", where: null, action: "a", correct: false, slip: "colour_slip" }),
      row({ kind: "colour", where: null, action: "flick" }),
      row({ action: null, correct: false, slip: "missed", rtMs: null, at: 1 }),
      row({ kind: "other", where: null, action: null, correct: false, slip: "missed", rtMs: null, at: 1 }),
    ];
    const m = computeMetrics(rows, { piles: 2, strayTaps: 3, activeMs: 120000 });
    expect(m).toMatchObject({ accuracy: 0.4, wrong_side_rate: 0.2, wrong_flick_rate: 0.2, false_sort_rate: 0.333, colour_slip_rate: 0.5, missed_rate: 0.2, piles: 2, stray_taps: 3, sorted_per_minute: 2, highest_level: 6, best_streak: 2 });
    expect(slipCounts(rows)).toEqual({ shown: 10, matches: 5, others: 3, colours: 2, wrong_side: 1, wrong_flick: 1, false_sort: 1, colour_slip: 1, missed: 2 });
  });

  it("compare the sides by where the matching reference was, in accuracy and typical time", () => {
    const m = computeMetrics(
      [
        row({ rtMs: 800 }),
        row({ rtMs: 1000 }),
        row({ rtMs: 1200 }),
        row({ kind: "b", where: "right", action: "b", rtMs: 1500 }),
        row({ kind: "b", where: "right", action: "a", correct: false, slip: "wrong_side", rtMs: 400 }),
        row({ where: "up", travel: "ltr", rtMs: 700 }),
        row({ kind: "b", where: "down", travel: "ltr", action: null, correct: false, slip: "missed", rtMs: null }),
      ],
      extra,
    );
    expect(m).toMatchObject({ left_accuracy: 1, right_accuracy: 0.5, up_accuracy: 1, down_accuracy: 0, left_rt_ms: 1000, right_rt_ms: 1500, up_rt_ms: 700, down_rt_ms: null });
  });

  it("leave a rate empty when no such picture was shown, and time spread until two right answers", () => {
    const m = computeMetrics([row({})], extra);
    expect(m).toMatchObject({ false_sort_rate: null, colour_slip_rate: null, right_accuracy: null, rt_spread_ms: null, wrong_side_rate: 0 });
    expect(computeMetrics([row({ rtMs: 800 }), row({ rtMs: 1000 })], extra).rt_spread_ms).toBe(141);
  });
});

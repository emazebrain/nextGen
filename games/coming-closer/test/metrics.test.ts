import { describe, expect, it } from "vitest";
import { METRIC_KEYS, computeMetrics, stopMarks, type RoundRecord } from "../src/metrics.ts";

const row = (over: Partial<RoundRecord>): RoundRecord => ({ level: 5, picture: "key", category: "everyday", direction: "ltr", movementType: 0, rotation: "none", cls: "on_time", pass: 1, kind: "glide", way: "approach", errorMs: 0, size: 1, stepsOff: null, coverage: 1, strayTaps: 0, ...over });

describe("session measures", () => {
  it("are all empty for a session with no rounds", () => {
    const m = computeMetrics([]);
    expect(Object.keys(m).sort()).toEqual([...METRIC_KEYS].sort());
    for (const k of METRIC_KEYS) expect(m[k], k).toBeNull();
  });

  it("lead with the size at the stop: how far off, which way, how steady", () => {
    const m = computeMetrics([
      row({ cls: "early", size: 0.8, errorMs: -300 }),
      row({ cls: "early", size: 0.8, errorMs: -300 }),
      row({ cls: "on_time", size: 1, errorMs: 0 }),
      row({ cls: "late", size: 1.2, errorMs: 150 }),
    ]);
    expect(m.depth_error).toBeCloseTo(0.15, 6);
    expect(m.depth_bias).toBeCloseTo(-0.05, 6); // tends early
    expect(m.depth_spread).toBeCloseTo(0.191, 3);
    expect(m).toMatchObject({ accuracy: 0.25, early_rate: 0.5, late_rate: 0.25, no_stop_rate: 0, timing_error_ms: 188, timing_bias_ms: -112 });
  });

  it("call too large on a retreat early, as it is", () => {
    const m = computeMetrics([row({ cls: "early", way: "retreat", size: 1.3, pass: 2 })]);
    expect(m.depth_bias).toBeCloseTo(-0.3, 6);
    expect(stopMarks([row({ cls: "early", way: "retreat", size: 1.3, pass: 2 })])[0]).toMatchObject({ e: -0.3, c: "e", w: "r" });
  });

  it("break accuracy down by way of travel, kind of movement and rotation", () => {
    const m = computeMetrics([
      row({}),
      row({ cls: "late", size: 1.3 }),
      row({ way: "retreat", pass: 2 }),
      row({ kind: "jump", errorMs: null, stepsOff: 0 }),
      row({ kind: "jump", cls: "early", errorMs: null, stepsOff: -1, size: 0.79 }),
      row({ rotation: "cw", level: 22 }),
      row({ cls: "no_stop", pass: null, size: null, errorMs: null, coverage: null, strayTaps: 2 }),
    ]);
    expect(m).toMatchObject({ approach_accuracy: 0.5, retreat_accuracy: 1, continuous_accuracy: 0.6, interval_accuracy: 0.5, rotation_accuracy: 1, first_pass_rate: 0.75, stray_taps: 2, highest_level: 22, best_streak: 2 });
    expect(m.no_stop_rate).toBeCloseTo(0.143, 3);
  });

  it("leave timing in ms to continuous stops, and steadiness out until there are two stops", () => {
    const m = computeMetrics([row({ kind: "jump", errorMs: null, stepsOff: 0 })]);
    expect(m).toMatchObject({ timing_error_ms: null, timing_bias_ms: null, timing_spread_ms: null, depth_spread: null, depth_error: 0 });
  });

  it("give the stop strip one small mark per round", () => {
    const marks = stopMarks([row({ cls: "late", size: 1.234, rotation: "ccw", direction: "ttb", level: 23 }), row({ cls: "no_stop", pass: null, size: null, kind: "jump", way: "retreat" })]);
    expect(marks).toEqual([
      { e: 0.234, c: "l", w: "a", k: "c", r: 1, d: "ttb", l: 23 },
      { e: null, c: "n", w: "r", k: "s", r: 0, d: "ltr", l: 5 },
    ]);
  });
});

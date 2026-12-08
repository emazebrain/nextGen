import { describe, expect, it } from "vitest";
import { MAX_LEVEL, PILE_LIMIT, SERIAL_PAUSE_MS, levelSettings, nextLevel, startLevel } from "../src/config.ts";
import { Sorter, classify, expected, progressAt, type Kind, type SorterEvent } from "../src/engine.ts";

const stream = (kinds: Kind[]) => (_level: number, index: number) => ({ kind: kinds[index % kinds.length]!, picture: "p", category: "shapes", hue: 0, steps: 0, spin: 0 as const, set: 1 });
const of = <T extends SorterEvent["type"]>(events: SorterEvent[], type: T) => events.filter((e): e is Extract<SorterEvent, { type: T }> => e.type === type);

describe("levels", () => {
  it("start where the difficulty says", () => {
    expect([1, 2, 3, 4, 5].map(startLevel)).toEqual([1, 6, 11, 16, 21]);
  });

  it("get faster, bring in mismatches from level 2 and colour variants from level 11, and rotate from 21", () => {
    for (let l = 2; l <= MAX_LEVEL; l++) expect(levelSettings(l).crossMs).toBeLessThanOrEqual(levelSettings(l - 1).crossMs);
    expect(levelSettings(1)).toMatchObject({ crossMs: 5000, gapMs: null, noMatch: 0, colourShare: 0, rotation: false });
    expect(levelSettings(5).gapMs).toBeNull();
    expect(levelSettings(6)).toMatchObject({ crossMs: 4000, gapMs: 2600, noMatch: 0.15, colourShare: 0 });
    expect(levelSettings(10).colourShare).toBe(0);
    expect(levelSettings(11).colourShare).toBeCloseTo(1 / 3, 9);
    expect(levelSettings(20).rotation).toBe(false);
    expect(levelSettings(21).rotation).toBe(true);
    expect(levelSettings(30).crossMs).toBeGreaterThanOrEqual(1400);
  });

  it("never step faster than three times a second in intervals, and slow with the speed scale", () => {
    for (let l = 1; l <= MAX_LEVEL; l++) {
      const s = levelSettings(l);
      expect(s.crossMs / s.steps).toBeGreaterThanOrEqual(340);
      expect(s.steps).toBeGreaterThanOrEqual(3);
    }
    expect(levelSettings(6, 0.5).crossMs).toBe(8000);
  });

  it("go up after four right in a row and down after two wrong", () => {
    expect(nextLevel(5, 4, 0)).toBe(6);
    expect(nextLevel(5, 3, 0)).toBe(5);
    expect(nextLevel(5, 0, 2)).toBe(4);
    expect(nextLevel(1, 0, 2)).toBe(1);
    expect(nextLevel(30, 4, 0)).toBe(30);
    expect(nextLevel(8, 4, 0, 8)).toBe(8);
  });
});

describe("judging", () => {
  it("knows what each kind of picture needs and names each kind of slip", () => {
    expect((["a", "b", "other", "colour"] as const).map(expected)).toEqual(["a", "b", "flick", "flick"]);
    expect(classify("a", "a")).toEqual({ correct: true, slip: null });
    expect(classify("a", "b")).toEqual({ correct: false, slip: "wrong_side" });
    expect(classify("b", "flick")).toEqual({ correct: false, slip: "wrong_flick" });
    expect(classify("other", "flick")).toEqual({ correct: true, slip: null });
    expect(classify("other", "a")).toEqual({ correct: false, slip: "false_sort" });
    expect(classify("colour", "b")).toEqual({ correct: false, slip: "colour_slip" });
    expect(classify("a", null)).toEqual({ correct: false, slip: "missed" });
  });
});

describe("travel", () => {
  it("is smooth when continuous and in jumps when in intervals, reaching the end only when time is up", () => {
    const smooth = { spawnAt: 1000, crossMs: 4000, steps: 0 };
    expect(progressAt(smooth, 1000)).toBe(0);
    expect(progressAt(smooth, 3000)).toBe(0.5);
    expect(progressAt(smooth, 9000)).toBe(1);
    const jumps = { spawnAt: 0, crossMs: 4000, steps: 8 };
    expect(progressAt(jumps, 499)).toBe(0);
    expect(progressAt(jumps, 500)).toBe(0.125);
    expect(progressAt(jumps, 3999)).toBe(0.875);
    expect(progressAt(jumps, 4000)).toBe(1);
  });
});

describe("the sorter", () => {
  it("at the first levels sends one picture at a time, the next a moment after the last is dealt with", () => {
    const s = new Sorter({ level: 1, next: stream(["a"]) });
    expect(of(s.tick(0), "spawn")).toHaveLength(1);
    expect(s.tick(2000)).toEqual([]);
    const done = s.swipe(2100, "a");
    expect(of(done, "resolved")[0]).toMatchObject({ correct: true, rtMs: 2100, action: "a" });
    expect(s.tick(2100 + SERIAL_PAUSE_MS - 1)).toEqual([]);
    expect(of(s.tick(2100 + SERIAL_PAUSE_MS), "spawn")).toHaveLength(1);
  });

  it("from level 6 lets a second picture follow, and never a third", () => {
    const s = new Sorter({ level: 6, next: stream(["a"]) });
    s.tick(0);
    expect(s.tick(2599)).toEqual([]);
    expect(of(s.tick(2600), "spawn")).toHaveLength(1);
    expect(s.items).toHaveLength(2);
    expect(of(s.tick(3900), "spawn")).toHaveLength(0);
  });

  it("acts on the leading picture, and ignores a swipe on an empty lane", () => {
    const s = new Sorter({ level: 6, next: stream(["a", "b"]) });
    expect(s.swipe(0, "a")).toEqual([]);
    s.tick(0);
    s.tick(2600);
    expect(s.lead?.kind).toBe("a");
    expect(of(s.swipe(2700, "a"), "resolved")[0]!.item.id).toBe(1);
    expect(s.lead?.kind).toBe("b");
  });

  it("puts a wrong swipe and a missed picture on the pile, and a full pile is reported and clears", () => {
    const s = new Sorter({ level: 3, next: stream(["a"]) });
    s.tick(0);
    const wrong = s.swipe(500, "b");
    expect(of(wrong, "resolved")[0]).toMatchObject({ correct: false, slip: "wrong_side" });
    expect(of(wrong, "pile")[0]).toEqual({ type: "pile", count: 1, full: false });
    s.tick(1000);
    const missed = s.tick(1000 + levelSettings(s.level).crossMs);
    expect(of(missed, "resolved")[0]).toMatchObject({ action: null, slip: "missed", rtMs: null, at: 1 });
    expect(of(missed, "pile")[0]).toMatchObject({ count: 2, full: false });
    const t = 20000;
    s.tick(t);
    const third = s.swipe(t + 100, "flick");
    expect(of(third, "pile")[0]).toEqual({ type: "pile", count: PILE_LIMIT, full: true });
    expect(s.pile).toBe(0);
  });

  it("a right answer leaves the pile as it is", () => {
    const s = new Sorter({ level: 3, next: stream(["other"]) });
    s.tick(0);
    s.swipe(100, "a");
    s.tick(1000);
    expect(of(s.swipe(1100, "flick"), "pile")).toEqual([]);
    expect(s.pile).toBe(1);
  });

  it("moves the level by the staircase and never above the step's highest level", () => {
    const s = new Sorter({ level: 3, maxLevel: 4, next: stream(["a"]) });
    let t = 0;
    const play = (action: "a" | "b") => {
      s.tick(t);
      const ev = s.swipe(t + 50, action);
      t += 1000;
      return ev;
    };
    play("a");
    play("a");
    play("a");
    expect(of(play("a"), "level")[0]).toEqual({ type: "level", from: 3, to: 4 });
    for (let i = 0; i < 4; i++) expect(of(play("a"), "level")).toEqual([]);
    expect(s.level).toBe(4);
    play("b");
    expect(of(play("b"), "level")[0]).toEqual({ type: "level", from: 4, to: 3 });
  });

  it("in practice neither piles up nor changes level", () => {
    const s = new Sorter({ level: 1, practice: true, next: stream(["a"]) });
    s.tick(0);
    const ev = s.swipe(100, "b");
    expect(of(ev, "pile")).toEqual([]);
    expect(of(ev, "resolved")[0]!.correct).toBe(false);
    expect(s.pile).toBe(0);
  });
});

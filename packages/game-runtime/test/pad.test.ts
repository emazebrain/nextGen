import { gamePlan as starPlan, placesOf as starsOf } from "../../../games/star-route/src/charts.ts";
import { DEFAULT_SETTINGS as STAR, LIMITS } from "../../../games/star-route/src/settings.ts";
import { STARS } from "../../../games/signal-keeper/src/routes.ts";
import { gamePlan as skyPlan, placesOf as skyOf } from "../../../games/crowded-sky/src/sky.ts";
import { DEFAULT_SETTINGS as SKY } from "../../../games/crowded-sky/src/settings.ts";
import { describe, expect, it } from "vitest";
import { nextSpot, PadReader, sideOf, type Spot } from "@emb/game-sdk/pad";

describe("reading a controller", () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false })), axes = [0, 0];
  const pad = { connected: true, buttons, axes };
  it("reports a press once, and nothing that was held at the first look", () => {
    buttons[0]!.pressed = true;
    const r = new PadReader({ getGamepads: () => [null, pad] });
    expect(r.poll()).toEqual([]);
    buttons[0]!.pressed = false;
    r.poll();
    buttons[0]!.pressed = true;
    expect([r.poll(), r.poll()]).toEqual([["a"], []]);
    buttons[0]!.pressed = false;
  });
  it("turns a push of the stick into one direction, also with a shaky thumb", () => {
    const r = new PadReader({ getGamepads: () => [pad] });
    const at = (x: number, y = 0) => ((axes[0] = x), (axes[1] = y), r.poll());
    expect([at(0), at(0.4), at(0.7), at(0.5), at(0.7), at(0.1), at(-0.9), at(0), at(0.3, -0.9), at(0)]).toEqual([[], [], ["right"], [], [], [], ["left"], [], ["up"], []]);
  });
  it("knows the sides, and lives without controllers", () => {
    expect((["left", "x", "lb", "right", "b", "rb", "a", "up"] as const).map(sideOf)).toEqual(["left", "left", "left", "right", "right", "right", null, null]);
    const r = new PadReader({ getGamepads: () => { throw new Error("blocked"); } });
    expect([r.poll(), r.connected]).toEqual([[], false]);
  });
});

describe("the jumping frame (ADR 0076)", () => {
  /** Pushes to get from the middle to every thing, or Infinity. */
  const pushes = (spots: Spot[], middle: Spot) => {
    const far = spots.map(() => Infinity);
    let now: Array<{ at: Spot; n: number }> = [{ at: middle, n: 0 }];
    while (now.length) {
      const next: typeof now = [];
      for (const { at, n } of now)
        for (const push of ["left", "right", "up", "down"] as const) {
          const i = nextSpot(spots, at, push);
          if (i !== null && far[i] === Infinity) {
            far[i] = n + 1;
            next.push({ at: spots[i]!, n: n + 1 });
          }
        }
      now = next;
    }
    return far;
  };
  it("goes to the nearest thing that way, and stays at the edge", () => {
    const spots: Spot[] = [[0, 0], [100, 10], [200, 0], [100, 100]];
    expect([nextSpot(spots, [0, 0], "right"), nextSpot(spots, [100, 10], "down"), nextSpot(spots, [100, 10], "left"), nextSpot(spots, [0, 0], "left"), nextSpot(spots, [0, 0], "a")]).toEqual([1, 3, 0, null, null]);
  });
  it("reaches every thing of the Challenge Games, on a wide and a tall screen", () => {
    const most: Record<string, number> = {};
    const check = (name: string, spots: Spot[], middle: Spot) => (most[name] = Math.max(most[name] ?? 0, ...pushes(spots, middle)));
    check("signal", STARS.map(([x, y]) => [x * 300, -y * 300] as const), [0, 0]);
    for (const [wide, w, h] of [[true, 1100, 600], [false, 740, 900]] as const) {
      const px = (things: ReadonlyArray<readonly [number, number, number]>) => things.map(([, x, y]) => [(x * w) / 1000, (y * h) / 1000] as const);
      for (let n = LIMITS.round1_n[0]; n <= LIMITS.round1_n[1]; n++) for (const r of starPlan({ ...STAR, round1_n: n, round2_n: n, round3_n: n, round4_n: n }).rounds) check("stars", px(starsOf(r, wide)), [w / 2, h / 2]);
      for (const c of starPlan(STAR).charts) check("chart", px(c), [w / 2, h / 2]);
      const plan = skyPlan(SKY);
      for (const s of plan.skies) check("sky", px(skyOf(s, wide)), [w / 2, h / 2]);
      for (const r of plan.rounds) check("round", px(skyOf(r, wide)), [w / 2, h / 2]);
    }
    expect(Object.values(most).every(Number.isFinite)).toBe(true);
    expect(most).toMatchInlineSnapshot(`
      {
        "chart": 7,
        "round": 3,
        "signal": 2,
        "sky": 7,
        "stars": 3,
      }
    `);
  });
});

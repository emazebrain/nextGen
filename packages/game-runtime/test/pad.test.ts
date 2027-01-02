import { describe, expect, it } from "vitest";
import { PadReader, sideOf } from "@emb/game-sdk/pad";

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

import { describe, expect, it } from "vitest";
import { LENGTH, Road, type Bends } from "@emb/game-sdk/race/road";

const all: Bends[] = ["right", "left", "equal"];
describe("the road", () => {
  it.each(all)("has no step where a round ends (%s)", (b) => {
    const r = new Road(b), a = r.at(LENGTH - 0.01), c = r.at(LENGTH + 0.01);
    expect(Math.hypot(a.x - c.x, a.z - c.z)).toBeLessThan(0.1);
    expect(a.tx * c.tx + a.tz * c.tz).toBeGreaterThan(0.999);
    for (const u of [-30, -12, 0, 12, 30]) expect(Math.abs(r.ground(LENGTH - 0.01, u) - r.ground(LENGTH + 0.01, u))).toBeLessThan(0.05);
  });
  it("turns to the chosen side three times in four", () => {
    const share = (b: Bends) => {
      const r = new Road(b);
      let right = 0, all = 0;
      for (let s = 0; s < LENGTH; s += 2) {
        const c = r.curve(s);
        all += Math.abs(c);
        if (c > 0) right += c;
      }
      return right / all;
    };
    expect(share("right")).toBeCloseTo(0.75, 1);
    expect(share("left")).toBeCloseTo(0.25, 1);
    expect(share("equal")).toBeCloseTo(0.5, 1);
  });
  it.each(all)("never comes near another part of itself (%s)", (b) => {
    const r = new Road(b), pts = Array.from({ length: Math.round((LENGTH * 2) / 20) }, (_, i) => r.at(i * 20));
    let near = Infinity;
    pts.forEach((p, i) => pts.forEach((q, j) => {
      if (j - i > 20 && (b === "equal" || (j - i) * 20 < LENGTH - 400)) near = Math.min(near, Math.hypot(p.x - q.x, p.z - q.z));
    }));
    expect(near).toBeGreaterThan(190);
  });
  it("finds its way back from a place beside it", () => {
    const r = new Road("equal");
    for (const s of [30, 900, LENGTH + 250]) {
      const p = r.beside(s, 4), at = r.locate(p.x, p.z, s + 9);
      expect(at.s).toBeCloseTo(s, 0);
      expect(at.u).toBeCloseTo(4, 1);
    }
  });
});

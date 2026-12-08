import { describe, expect, it } from "vitest";
import { actionFor, layoutFor, pileSlot, positionAt, sides, travelFor, type Field, type Travel } from "../src/layout.ts";

const fields: Field[] = [
  { x: 0, y: 92, w: 1280, h: 628 },
  { x: 0, y: 92, w: 390, h: 660 },
  { x: 0, y: 92, w: 844, h: 298 },
];
const travels: Travel[] = ["ttb", "btt", "ltr", "rtl"];

describe("references", () => {
  it("sit in the two corners at the far end of the travel", () => {
    const f = fields[0]!;
    const near = (v: number, edge: number, ref: number) => Math.abs(v - edge) < ref;
    const down = layoutFor(f, "ttb");
    expect(near(down.a.x, f.x, down.ref) && near(down.a.y, f.y + f.h, down.ref)).toBe(true); // bottom left
    expect(near(down.b.x, f.x + f.w, down.ref) && near(down.b.y, f.y + f.h, down.ref)).toBe(true); // bottom right
    const up = layoutFor(f, "btt");
    expect(near(up.a.x, f.x, up.ref) && near(up.a.y, f.y, up.ref)).toBe(true); // top left
    expect(near(up.b.x, f.x + f.w, up.ref) && near(up.b.y, f.y, up.ref)).toBe(true); // top right
    const right = layoutFor(f, "ltr");
    expect(near(right.a.x, f.x + f.w, right.ref) && near(right.a.y, f.y, right.ref)).toBe(true); // top right
    expect(near(right.b.x, f.x + f.w, right.ref) && near(right.b.y, f.y + f.h, right.ref)).toBe(true); // bottom right
    const left = layoutFor(f, "rtl");
    expect(near(left.a.x, f.x, left.ref) && near(left.a.y, f.y, left.ref)).toBe(true); // top left
    expect(near(left.b.x, f.x, left.ref) && near(left.b.y, f.y + f.h, left.ref)).toBe(true); // bottom left
    expect(sides("ttb")).toEqual({ a: "left", b: "right" });
    expect(sides("rtl")).toEqual({ a: "up", b: "down" });
  });

  it("stay wholly on screen, clear of the lane's end, on every screen and way of travel", () => {
    for (const f of fields) {
      for (const t of travels) {
        const l = layoutFor(f, t);
        for (const p of [l.a, l.b]) {
          expect(p.x - l.ref / 2).toBeGreaterThanOrEqual(f.x);
          expect(p.x + l.ref / 2).toBeLessThanOrEqual(f.x + f.w);
          expect(p.y - l.ref / 2).toBeGreaterThanOrEqual(f.y);
          expect(p.y + l.ref / 2).toBeLessThanOrEqual(f.y + f.h);
          // The pile at the lane's end does not sit on a reference.
          expect(Math.hypot(p.x - l.end.x, p.y - l.end.y), `${f.w}x${f.h} ${t}`).toBeGreaterThan(l.ref / 2 + l.pile / 2);
        }
      }
    }
  });
});

describe("the lane", () => {
  it("starts off screen, ends inside it, and a slanted lane ends in the same place", () => {
    const f = fields[0]!;
    const l = layoutFor(f, "ttb");
    expect(l.start.y).toBeLessThan(f.y);
    expect(positionAt(l, 0)).toEqual(l.start);
    expect(positionAt(l, 1)).toEqual(l.end);
    expect(positionAt(l, 0.5).y).toBeCloseTo((l.start.y + l.end.y) / 2, 9);
    const slanted = layoutFor(f, "ttb", -1);
    expect(slanted.start.x).toBeLessThan(l.start.x);
    expect(slanted.end).toEqual(l.end);
    expect(layoutFor(f, "ltr").start.x).toBeLessThan(f.x);
    expect(layoutFor(f, "rtl").start.x).toBeGreaterThan(f.x + f.w);
  });

  it("stacks the pile back from the far end, all of it on screen", () => {
    for (const f of fields) {
      for (const t of travels) {
        const l = layoutFor(f, t);
        for (let k = 0; k < 3; k++) {
          const p = pileSlot(l, t, k);
          expect(p.x - l.pile / 2).toBeGreaterThanOrEqual(f.x - 0.5);
          expect(p.x + l.pile / 2).toBeLessThanOrEqual(f.x + f.w + 0.5);
          expect(p.y - l.pile / 2).toBeGreaterThanOrEqual(f.y - 0.5);
          expect(p.y + l.pile / 2).toBeLessThanOrEqual(f.y + f.h + 0.5);
        }
        expect(pileSlot(l, t, 0)).toEqual(l.end);
      }
    }
  });

  it("takes a diagonal as falling or rising with a slant", () => {
    expect(travelFor("ttb")).toEqual({ travel: "ttb", slant: 0 });
    expect(travelFor("tldbr")).toEqual({ travel: "ttb", slant: -1 });
    expect(travelFor("trdbl")).toEqual({ travel: "ttb", slant: 1 });
    expect(travelFor("bldtr")).toEqual({ travel: "btt", slant: -1 });
    expect(travelFor("brdtl")).toEqual({ travel: "btt", slant: 1 });
    expect(travelFor("rtl")).toEqual({ travel: "rtl", slant: 0 });
  });
});

describe("a swipe", () => {
  it("across the lane goes to that side's reference; along it, either way, is a flick", () => {
    expect(actionFor("ttb", -80, 10)).toBe("a"); // left
    expect(actionFor("ttb", 80, -30)).toBe("b"); // right
    expect(actionFor("ttb", 5, 90)).toBe("flick");
    expect(actionFor("btt", 5, -90)).toBe("flick");
    expect(actionFor("ltr", 10, -80)).toBe("a"); // up
    expect(actionFor("ltr", -10, 80)).toBe("b"); // down
    expect(actionFor("rtl", 90, 5)).toBe("flick");
    expect(actionFor("rtl", -90, 5)).toBe("flick");
    expect(actionFor("ttb", 0, 0)).toBeNull();
  });
});

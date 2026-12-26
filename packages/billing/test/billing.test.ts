/** The agreed billing rules, as examples (billing design document). */
import { describe, expect, it } from "vitest";
import { discountErrors, discountTotal, type Discount, BASIC, MELILLO, billableMinutes, minuteLines, priceListErrors, statement, stepProgress, type PriceList } from "../src/index.ts";

const sum = (lines: { amount_cents: number }[]) => lines.reduce((s, l) => s + l.amount_cents, 0);

describe("steps", () => {
  it("each step prices only the minutes inside it: the owner's example, 17 minutes = $15.25", () => {
    const p: PriceList = { licence_cents: 0, home_cents: 0, step_logic: "graduated", steps: [{ from_minute: 1, mills_per_minute: 1000 }, { from_minute: 11, mills_per_minute: 750 }] };
    const lines = minuteLines(p, 17);
    expect(lines.map((l) => [l.from_minute, l.to_minute, l.quantity, l.amount_cents])).toEqual([[1, 10, 10, 1000], [11, 17, 7, 525]]);
    expect(sum(lines)).toBe(1525);
  });

  it("Basic: 2,500 minutes cost $586.00 and 7,000 cost $1,526.00", () => {
    expect(minuteLines(BASIC, 2500).map((l) => [l.quantity, l.unit, l.amount_cents])).toEqual([[600, 250, 15000], [600, 240, 14400], [600, 230, 13800], [700, 220, 15400]]);
    expect(sum(minuteLines(BASIC, 2500))).toBe(58600);
    expect(sum(minuteLines(BASIC, 7000))).toBe(152600);
  });

  it("Melillo: $0.20 below 3,000 minutes, then $0.13, $0.12, $0.10; 7,000 minutes cost $1,110.00", () => {
    expect(sum(minuteLines(MELILLO, 3000))).toBe(60000);
    expect(sum(minuteLines(MELILLO, 7000))).toBe(111000);
    expect(minuteLines(MELILLO, 12000).at(-1)).toMatchObject({ from_minute: 10001, to_minute: 12000, unit: 100, amount_cents: 20000 });
  });

  it("the last step has no end, and exactly on a boundary the next step is not entered", () => {
    expect(minuteLines(BASIC, 600)).toHaveLength(1);
    expect(minuteLines(BASIC, 601).map((l) => l.quantity)).toEqual([600, 1]);
    expect(minuteLines(BASIC, 20000).at(-1)).toMatchObject({ from_minute: 6001, to_minute: 20000, unit: 200 });
    expect(minuteLines(BASIC, 0)).toEqual([]);
  });

  it("the other logic prices every minute at the step reached", () => {
    const volume = { ...BASIC, step_logic: "volume" as const };
    expect(minuteLines(volume, 1500)).toEqual([{ kind: "minutes", quantity: 1500, unit: 230, from_minute: 1, to_minute: 1500, amount_cents: 34500 }]);
  });

  it("a price with a fraction of a cent is exact, rounded to the cent once per line", () => {
    const p: PriceList = { licence_cents: 0, home_cents: 0, step_logic: "graduated", steps: [{ from_minute: 1, mills_per_minute: 125 }] };
    expect(sum(minuteLines(p, 3))).toBe(38); // 37.5 cents, half up
    expect(sum(minuteLines(p, 4))).toBe(50);
  });
});

describe("statement", () => {
  it("the worked example: 4 therapists, 2,500 minutes, 6 at-home accounts on Basic = $1,192.00", () => {
    const s = statement(BASIC, { therapists: 4, minutes: 2500, home_accounts: 6 });
    expect(s.lines.map((l) => [l.kind, l.quantity, l.amount_cents])).toEqual([
      ["licence", 4, 39600],
      ["minutes", 600, 15000],
      ["minutes", 600, 14400],
      ["minutes", 600, 13800],
      ["minutes", 700, 15400],
      ["home", 6, 21000],
    ]);
    expect(s.total_cents).toBe(119200);
  });

  it("the demo clinic: 3 therapists, 1,120 minutes, 4 accounts = $711.80; nothing used, nothing owed", () => {
    expect(statement(BASIC, { therapists: 3, minutes: 1120, home_accounts: 4 }).total_cents).toBe(71180);
    expect(statement(BASIC, { therapists: 0, minutes: 0, home_accounts: 0 })).toEqual({ lines: [], total_cents: 0 });
  });

  it("Melillo charges $28 per at-home account", () => {
    expect(statement(MELILLO, { therapists: 1, minutes: 0, home_accounts: 2 }).total_cents).toBe(9900 + 5600);
  });

  it("optional settings: free minutes come off the front, then a discount, then a minimum", () => {
    const free = { ...BASIC, included_minutes: 300 };
    expect(sum(minuteLines(free, 1000))).toBe(15000 + 2400); // 700 charged: 600 × $0.25 + 100 × $0.24
    expect(sum(minuteLines(free, 200))).toBe(0);
    const off = statement({ ...BASIC, discount_percent: 10 }, { therapists: 1, minutes: 0, home_accounts: 0 });
    expect(off.lines.at(-1)).toEqual({ kind: "discount", quantity: 10, amount_cents: -990 });
    expect(off.total_cents).toBe(8910);
    const min = statement({ ...BASIC, minimum_cents: 20000 }, { therapists: 1, minutes: 0, home_accounts: 0 });
    expect(min.lines.at(-1)).toEqual({ kind: "minimum", quantity: 1, amount_cents: 10100 });
    expect(min.total_cents).toBe(20000);
  });
});

describe("minutes actually played", () => {
  it("each session is rounded up to the next whole minute; nothing played costs nothing", () => {
    expect(billableMinutes(12 * 60 + 10)).toBe(13);
    expect(billableMinutes(12 * 60)).toBe(12);
    expect(billableMinutes(1)).toBe(1);
    expect(billableMinutes(0)).toBe(0);
    expect(billableMinutes(-5)).toBe(0);
  });
});

describe("where the month stands", () => {
  it("says the current price and how far the next, cheaper step is", () => {
    expect(stepProgress(BASIC, 212)).toEqual({ mills_per_minute: 250, next_at: 601, minutes_to_next: 388, next_mills: 240 });
    expect(stepProgress(BASIC, 600)).toMatchObject({ mills_per_minute: 240, next_at: 1201 });
    expect(stepProgress(BASIC, 9000)).toEqual({ mills_per_minute: 200, next_at: null, minutes_to_next: null, next_mills: null });
  });
});

describe("a price list must make sense", () => {
  it("accepts the two packages in use and names what is wrong with a bad one", () => {
    expect(priceListErrors(BASIC)).toEqual([]);
    expect(priceListErrors(MELILLO)).toEqual([]);
    expect(priceListErrors({ ...BASIC, steps: [] })).toEqual(["steps_missing"]);
    expect(priceListErrors({ ...BASIC, steps: [{ from_minute: 5, mills_per_minute: 250 }] })).toEqual(["first_step_not_1"]);
    expect(priceListErrors({ ...BASIC, steps: [{ from_minute: 1, mills_per_minute: 250 }, { from_minute: 1, mills_per_minute: 240 }] })).toEqual(["steps_not_ascending"]);
    expect(priceListErrors({ ...BASIC, licence_cents: -1, discount_percent: 120 })).toEqual(["licence_invalid", "discount_invalid"]);
  });
});

describe("a clinic's discounts", () => {
  const counts = { therapists: 3, minutes: 800, home_accounts: 4 };
  // BASIC: licences 3 × $99 = $297; minutes 600 × $0.25 + 200 × $0.24 = $198; at-home 4 × $35 = $140; total $635.
  const d = (applies_to: Discount["applies_to"], form: Discount["form"], value: number, extra: Partial<Discount> = {}): Discount => ({ applies_to, form, value, label: "Offer", ...extra });
  const offs = (s: ReturnType<typeof statement>) => s.lines.filter((l) => l.kind === "discount").map((l) => l.amount_cents);

  it("changes nothing when there are none", () => {
    expect(statement(BASIC, counts, [])).toEqual(statement(BASIC, counts));
    expect(statement(BASIC, counts).total_cents).toBe(63500);
  });

  it("takes a percentage off one charge, on its own line directly under that charge", () => {
    const s = statement(BASIC, counts, [d("licence", "percent", 50, { id: "x", month_index: 2, month_count: 3 })]);
    expect(s.lines.map((l) => l.kind)).toEqual(["licence", "discount", "minutes", "minutes", "home"]);
    expect(s.lines[1]).toEqual({ kind: "discount", quantity: 50, amount_cents: -14850, discount: { id: "x", applies_to: "licence", form: "percent", value: 50, label: "Offer", month_index: 2, month_count: 3 } });
    expect(s.total_cents).toBe(63500 - 14850);
  });

  it("takes a fixed amount off, never more than the charge", () => {
    expect(offs(statement(BASIC, counts, [d("home", "amount", 5000)]))).toEqual([-5000]);
    const s = statement(BASIC, counts, [d("home", "amount", 99999)]);
    expect(offs(s)).toEqual([-14000]);
    expect(s.total_cents).toBe(63500 - 14000);
  });

  it("free therapists and free at-home accounts cost nothing, up to the number there are", () => {
    expect(offs(statement(BASIC, counts, [d("licence", "free_units", 1)]))).toEqual([-9900]);
    expect(offs(statement(BASIC, counts, [d("licence", "free_units", 10)]))).toEqual([-29700]);
    expect(offs(statement(BASIC, counts, [d("home", "free_units", 3)]))).toEqual([-10500]);
  });

  it("free minutes are the first minutes of the month, at their own step prices", () => {
    expect(offs(statement(BASIC, counts, [d("minutes", "free_units", 200)]))).toEqual([-5000]);
    // 700 free: 600 at $0.25 and 100 at $0.24.
    expect(offs(statement(BASIC, counts, [d("minutes", "free_units", 700)]))).toEqual([-17400]);
    // More free minutes than were played: the whole minutes charge and no more.
    expect(offs(statement(BASIC, counts, [d("minutes", "free_units", 5000)]))).toEqual([-19800]);
    // The package's included minutes come first; the free ones are the first that would be charged.
    expect(offs(statement({ ...BASIC, included_minutes: 100 }, counts, [d("minutes", "free_units", 200)]))).toEqual([-5000]);
    // One price for the whole month: every free minute is worth that price.
    expect(offs(statement({ ...BASIC, step_logic: "volume" }, counts, [d("minutes", "free_units", 200)]))).toEqual([-4800]);
  });

  it("a percentage or an amount on minutes applies to the whole minutes charge, after its steps", () => {
    const s = statement(BASIC, counts, [d("minutes", "percent", 15)]);
    expect(s.lines.map((l) => l.kind)).toEqual(["licence", "minutes", "minutes", "discount", "home"]);
    expect(offs(s)).toEqual([-2970]);
    expect(offs(statement(BASIC, counts, [d("minutes", "amount", 5000)]))).toEqual([-5000]);
  });

  it("one discount per charge can run together, and the whole-statement one comes last", () => {
    const s = statement(BASIC, counts, [d("total", "percent", 10), d("licence", "percent", 50), d("minutes", "free_units", 200), d("home", "amount", 4000)]);
    expect(s.lines.map((l) => l.discount?.applies_to ?? l.kind)).toEqual(["licence", "licence", "minutes", "minutes", "minutes", "home", "home", "total"]);
    // 297 − 148.50 + 198 − 50 + 140 − 40 = 396.50; 10% of it = 39.65.
    expect(offs(s)).toEqual([-14850, -5000, -4000, -3965]);
    expect(s.total_cents).toBe(39650 - 3965);
    expect(discountTotal(s.lines)).toBe(14850 + 5000 + 4000 + 3965);
    expect(s.lines.reduce((sum, l) => sum + l.amount_cents, 0)).toBe(s.total_cents);
  });

  it("comes after the package's own percentage when it is on the whole statement, and before the minimum", () => {
    const s = statement({ ...BASIC, discount_percent: 10 }, counts, [d("total", "amount", 10000)]);
    // 635 − 63.50 = 571.50; − 100 = 471.50.
    expect(offs(s)).toEqual([-6350, -10000]);
    expect(s.lines[s.lines.length - 2]!.discount).toBeUndefined();
    expect(s.total_cents).toBe(47150);
    const m = statement({ ...BASIC, minimum_cents: 60000 }, counts, [d("total", "percent", 50)]);
    expect(m.lines.at(-1)).toMatchObject({ kind: "minimum", amount_cents: 60000 - 31750 });
    expect(m.total_cents).toBe(60000);
  });

  it("never makes the statement negative and leaves no line when it takes nothing off", () => {
    expect(statement(BASIC, counts, [d("total", "amount", 9_999_999)]).total_cents).toBe(0);
    expect(statement(BASIC, counts, [d("total", "percent", 100)]).total_cents).toBe(0);
    const none = statement(BASIC, { therapists: 0, minutes: 0, home_accounts: 2 }, [d("licence", "percent", 50), d("minutes", "free_units", 100)]);
    expect(none.lines.map((l) => l.kind)).toEqual(["home"]);
  });

  it("rounds a percentage to the cent once, half up", () => {
    // 12.5% of $99.00 = $12.375 → $12.38.
    expect(offs(statement(BASIC, { therapists: 1, minutes: 0, home_accounts: 0 }, [d("licence", "percent", 12.5)]))).toEqual([-1238]);
    // 33.33% of $297.00 = $98.9901 → $98.99.
    expect(offs(statement(BASIC, counts, [d("licence", "percent", 33.33)]))).toEqual([-9899]);
  });

  it("says what is wrong with a discount, and ignores one that is wrong", () => {
    expect(discountErrors(d("licence", "percent", 50))).toEqual([]);
    expect(discountErrors(d("total", "free_units", 5))).toEqual(["free_units_on_total"]);
    expect(discountErrors(d("minutes", "percent", 120))).toEqual(["value_invalid"]);
    expect(discountErrors(d("minutes", "percent", 12.345))).toEqual(["value_invalid"]);
    expect(discountErrors(d("minutes", "amount", 10.5))).toEqual(["value_invalid"]);
    expect(discountErrors(d("minutes", "free_units", 0))).toEqual(["value_invalid"]);
    expect(statement(BASIC, counts, [d("total", "free_units", 5)]).total_cents).toBe(63500);
  });
});

describe("Challenge Games", () => {
  const month = { therapists: 1, minutes: 100, home_accounts: 0 };
  const challenges = [{ sets: 3, price_cents: 1200 }];

  it("adds finished sets as their own line, at the price each was started at", () => {
    const without = statement(BASIC, month);
    const s = statement(BASIC, { ...month, challenges: [...challenges, { sets: 1, price_cents: 1500 }] });
    expect(s.lines.filter((l) => l.kind === "challenge")).toEqual([
      { kind: "challenge", quantity: 3, unit: 1200, amount_cents: 3600 },
      { kind: "challenge", quantity: 1, unit: 1500, amount_cents: 1500 },
    ]);
    expect(s.total_cents).toBe(without.total_cents + 5100);
    // No line at all when nothing was finished.
    expect(statement(BASIC, { ...month, challenges: [] })).toEqual(without);
  });

  it("a discount on the minutes leaves them alone; one on the whole statement includes them", () => {
    const alone = statement(BASIC, month).total_cents;
    const off = (applies_to: Discount["applies_to"]) => statement(BASIC, { ...month, challenges }, [{ applies_to, form: "percent", value: 50, label: "Half" }]);
    const minutes = sum(minuteLines(BASIC, 100));
    expect(off("minutes").total_cents).toBe(alone + 3600 - minutes / 2);
    expect(off("total").total_cents).toBe((alone + 3600) / 2);
  });
});

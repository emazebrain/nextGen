/**
 * Billing maths. Pure: no clock, no I/O, deterministic.
 *
 * A clinic's monthly statement has four charges (billing design document, "What is billed"):
 *   - a licence for each therapist who was active in the month,
 *   - the minutes actually played in clinic sessions, priced in steps that get cheaper with volume,
 *   - a flat fee for each at-home account,
 *   - a fixed price for each finished set of Challenge Games (ADR 0047).
 * The prices come from the clinic's package. This module turns prices + counts into statement lines; the package
 * editor's calculator, the running estimate and the monthly close all use it, so they cannot disagree.
 *
 * Money: whole cents. Per-minute prices are kept in mills (thousandths of a dollar, $0.25 = 250) so a price such as
 * $0.125 is exact; each line is rounded to the cent once, half up. No floating-point money.
 */

export interface PriceStep {
  /** The first minute of the month this price applies to; the first step starts at 1. */
  from_minute: number;
  /** Price per minute in mills ($0.001). */
  mills_per_minute: number;
}

export type StepLogic =
  /** Each step prices only the minutes inside it (the agreed rule). */
  | "graduated"
  /** Every minute is priced at the step the month's total reached. */
  | "volume";

export interface PriceList {
  /** Per therapist per month, in cents. */
  licence_cents: number;
  /** Per at-home account per month, in cents. */
  home_cents: number;
  steps: PriceStep[];
  step_logic: StepLogic;
  /** Minutes each month that cost nothing; the steps start counting after them. */
  included_minutes?: number;
  /** The statement is never below this many cents. */
  minimum_cents?: number;
  /** A percentage off the total, 0–100, shown as its own line. */
  discount_percent?: number;
}

export interface MonthCounts {
  therapists: number;
  /** Billable minutes: each clinic session's play time already rounded up to a whole minute. */
  minutes: number;
  home_accounts: number;
  /** Finished sets of Challenge Games, by the price that was fixed when each one started. */
  challenges?: ReadonlyArray<{ sets: number; price_cents: number }>;
}

export type LineKind = "licence" | "minutes" | "home" | "challenge" | "discount" | "minimum";

/** The charge a clinic's discount applies to; "total" is the whole statement. */
export type DiscountTarget = "licence" | "minutes" | "home" | "total";
/** A percentage off, a fixed amount off each month, or units that cost nothing (minutes, therapists, at-home accounts). */
export type DiscountForm = "percent" | "amount" | "free_units";

/**
 * A discount given to one clinic for the month being calculated (clinic discounts design, 2026-12-13).
 * `value` is a percentage (0–100, up to two decimals), whole cents, or a whole number of units, by `form`.
 */
export interface Discount {
  id?: string;
  applies_to: DiscountTarget;
  form: DiscountForm;
  value: number;
  /** What the clinic reads on the statement. */
  label: string;
  /** For a discount with a set length: which of its months this is (1-based) and how many there are. */
  month_index?: number;
  month_count?: number;
}

/** What a discount line says about the clinic discount it came from. */
export type DiscountInfo = Discount;

export interface StatementLine {
  kind: LineKind;
  quantity: number;
  /** Unit price: cents for licence/home/challenge, mills for minutes; absent for discount/minimum. */
  unit?: number;
  /** minutes lines: the range of the month's minutes this line covers (inclusive). */
  from_minute?: number;
  to_minute?: number;
  amount_cents: number;
  /** discount lines that come from a clinic's discount (absent on the package's own percentage). */
  discount?: DiscountInfo;
}

export interface Statement {
  lines: StatementLine[];
  total_cents: number;
}

/** A session's billable minutes: its seconds of actual play rounded up to the next whole minute; nothing played, nothing billed. */
export function billableMinutes(playSeconds: number): number {
  if (!Number.isFinite(playSeconds) || playSeconds <= 0) return 0;
  return Math.ceil(playSeconds / 60);
}

/** Why a price list cannot be used; empty when it is fine. Codes, so the UI can word them. */
export function priceListErrors(p: PriceList): string[] {
  const errs: string[] = [];
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
  if (!whole(p.licence_cents) || p.licence_cents < 0) errs.push("licence_invalid");
  if (!whole(p.home_cents) || p.home_cents < 0) errs.push("home_invalid");
  if (p.step_logic !== "graduated" && p.step_logic !== "volume") errs.push("logic_invalid");
  if (!Array.isArray(p.steps) || p.steps.length === 0) errs.push("steps_missing");
  else {
    if (p.steps[0]!.from_minute !== 1) errs.push("first_step_not_1");
    for (let i = 0; i < p.steps.length; i++) {
      const s = p.steps[i]!;
      if (!whole(s.from_minute) || s.from_minute < 1 || !whole(s.mills_per_minute) || s.mills_per_minute < 0) errs.push("step_invalid");
      else if (i > 0 && s.from_minute <= p.steps[i - 1]!.from_minute) errs.push("steps_not_ascending");
    }
  }
  if (p.included_minutes !== undefined && (!whole(p.included_minutes) || p.included_minutes < 0)) errs.push("included_invalid");
  if (p.minimum_cents !== undefined && (!whole(p.minimum_cents) || p.minimum_cents < 0)) errs.push("minimum_invalid");
  if (p.discount_percent !== undefined && (typeof p.discount_percent !== "number" || p.discount_percent < 0 || p.discount_percent > 100)) errs.push("discount_invalid");
  return [...new Set(errs)];
}

/** Mills to cents, rounded half up (never negative here). */
const centsOf = (mills: number): number => Math.floor((mills + 5) / 10);

/** The minute lines for a month's billable minutes. */
export function minuteLines(p: Pick<PriceList, "steps" | "step_logic" | "included_minutes">, minutes: number): StatementLine[] {
  const charged = Math.max(0, Math.floor(minutes) - (p.included_minutes ?? 0));
  if (charged === 0 || p.steps.length === 0) return [];
  if (p.step_logic === "volume") {
    const reached = [...p.steps].reverse().find((s) => s.from_minute <= charged) ?? p.steps[0]!;
    return [{ kind: "minutes", quantity: charged, unit: reached.mills_per_minute, from_minute: 1, to_minute: charged, amount_cents: centsOf(charged * reached.mills_per_minute) }];
  }
  const lines: StatementLine[] = [];
  for (let i = 0; i < p.steps.length; i++) {
    const s = p.steps[i]!;
    if (s.from_minute > charged) break;
    const end = Math.min(charged, (p.steps[i + 1]?.from_minute ?? Infinity) - 1);
    const qty = end - s.from_minute + 1;
    lines.push({ kind: "minutes", quantity: qty, unit: s.mills_per_minute, from_minute: s.from_minute, to_minute: end, amount_cents: centsOf(qty * s.mills_per_minute) });
  }
  return lines;
}

/** Why a clinic discount cannot be used; empty when it is fine. Codes, so the UI can word them. */
export function discountErrors(d: Pick<Discount, "applies_to" | "form" | "value">): string[] {
  const errs: string[] = [];
  if (!["licence", "minutes", "home", "total"].includes(d.applies_to)) errs.push("target_invalid");
  if (!["percent", "amount", "free_units"].includes(d.form)) errs.push("form_invalid");
  if (d.form === "free_units" && d.applies_to === "total") errs.push("free_units_on_total");
  const v = d.value;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) errs.push("value_invalid");
  else if (d.form === "percent" && (v > 100 || Math.round(v * 100) !== v * 100)) errs.push("value_invalid");
  else if (d.form !== "percent" && !Number.isInteger(v)) errs.push("value_invalid");
  return [...new Set(errs)];
}

/** A percentage (up to two decimals) of an amount in cents, rounded to the cent half up, in whole numbers only. */
const percentOf = (cents: number, percent: number): number => Math.floor((cents * Math.round(percent * 100) + 5000) / 10000);

/** What the first `free` chargeable minutes of the month cost: the dearest minutes in stepped prices. */
function firstMinutesCost(p: Pick<PriceList, "steps" | "step_logic" | "included_minutes">, minutes: number, free: number): number {
  const charged = Math.max(0, Math.floor(minutes) - (p.included_minutes ?? 0));
  const n = Math.min(charged, free);
  if (n <= 0 || p.steps.length === 0) return 0;
  if (p.step_logic === "volume") {
    // Every minute has the one price the month's total reached.
    const reached = [...p.steps].reverse().find((s) => s.from_minute <= charged) ?? p.steps[0]!;
    return centsOf(n * reached.mills_per_minute);
  }
  return minuteLines({ steps: p.steps, step_logic: "graduated" }, n).reduce((sum, l) => sum + l.amount_cents, 0);
}

/**
 * The whole statement. In order: each charge (licences, minute steps, at-home accounts) with the clinic's discount on
 * it directly underneath; finished sets of Challenge Games; the package's own percentage; the clinic's discount on the whole statement; the package's
 * minimum. A discount never takes off more than the charge it applies to, and a discount that takes nothing off
 * leaves no line.
 */
export function statement(p: PriceList, c: MonthCounts, discounts: readonly Discount[] = []): Statement {
  const lines: StatementLine[] = [];
  const therapists = Math.max(0, Math.floor(c.therapists));
  const home = Math.max(0, Math.floor(c.home_accounts));

  /** Adds the clinic's discounts on one charge, given what that charge came to and what its free units are worth. */
  const discountOn = (target: DiscountTarget, charge: number, freeWorth: (units: number) => number) => {
    let left = charge;
    for (const d of discounts) {
      if (d.applies_to !== target || left <= 0 || discountErrors(d).length) continue;
      const wanted = d.form === "percent" ? percentOf(left, d.value) : d.form === "amount" ? d.value : freeWorth(d.value);
      const off = Math.min(left, Math.max(0, wanted));
      if (off <= 0) continue;
      lines.push({ kind: "discount", quantity: d.value, amount_cents: -off, discount: { ...d } });
      left -= off;
    }
  };

  if (therapists > 0) {
    lines.push({ kind: "licence", quantity: therapists, unit: p.licence_cents, amount_cents: therapists * p.licence_cents });
    discountOn("licence", therapists * p.licence_cents, (n) => Math.min(n, therapists) * p.licence_cents);
  }
  const minutes = minuteLines(p, c.minutes);
  if (minutes.length) {
    lines.push(...minutes);
    discountOn("minutes", minutes.reduce((sum, l) => sum + l.amount_cents, 0), (n) => firstMinutesCost(p, c.minutes, n));
  }
  if (home > 0) {
    lines.push({ kind: "home", quantity: home, unit: p.home_cents, amount_cents: home * p.home_cents });
    discountOn("home", home * p.home_cents, (n) => Math.min(n, home) * p.home_cents);
  }
  // Only the discounts on the whole statement reach these: they have a price of their own, not the package's.
  for (const s of c.challenges ?? []) {
    const sets = Math.max(0, Math.floor(s.sets));
    if (sets > 0) lines.push({ kind: "challenge", quantity: sets, unit: s.price_cents, amount_cents: sets * s.price_cents });
  }
  let total = lines.reduce((sum, l) => sum + l.amount_cents, 0);
  if (p.discount_percent && total > 0) {
    const off = Math.round((total * p.discount_percent) / 100);
    if (off > 0) {
      lines.push({ kind: "discount", quantity: p.discount_percent, amount_cents: -off });
      total -= off;
    }
  }
  if (total > 0) {
    const before = lines.length;
    discountOn("total", total, () => 0);
    for (const l of lines.slice(before)) total += l.amount_cents;
  }
  if (p.minimum_cents !== undefined && total < p.minimum_cents) {
    lines.push({ kind: "minimum", quantity: 1, amount_cents: p.minimum_cents - total });
    total = p.minimum_cents;
  }
  return { lines, total_cents: total };
}

/** How much the clinic's discounts took off a statement, in cents (a positive number). */
export function discountTotal(lines: readonly StatementLine[]): number {
  return -lines.reduce((sum, l) => sum + (l.kind === "discount" && l.discount ? l.amount_cents : 0), 0);
}

/** Where the month stands in the steps: the current price and how many minutes remain until the next, cheaper step. */
export function stepProgress(p: Pick<PriceList, "steps" | "included_minutes">, minutes: number): { mills_per_minute: number; next_at: number | null; minutes_to_next: number | null; next_mills: number | null } {
  const charged = Math.max(0, Math.floor(minutes) - (p.included_minutes ?? 0));
  let i = 0;
  while (i + 1 < p.steps.length && p.steps[i + 1]!.from_minute <= Math.max(1, charged + 1)) i++;
  const next = p.steps[i + 1] ?? null;
  return {
    mills_per_minute: p.steps[i]?.mills_per_minute ?? 0,
    next_at: next ? next.from_minute : null,
    minutes_to_next: next ? next.from_minute - 1 - charged : null,
    next_mills: next ? next.mills_per_minute : null,
  };
}

/** The two packages in use on 30 Nov 2026 (billing design document, "Packages"). Seeded by migration 0053. */
export const BASIC: PriceList = {
  licence_cents: 9900,
  home_cents: 3500,
  step_logic: "graduated",
  steps: [
    { from_minute: 1, mills_per_minute: 250 },
    { from_minute: 601, mills_per_minute: 240 },
    { from_minute: 1201, mills_per_minute: 230 },
    { from_minute: 1801, mills_per_minute: 220 },
    { from_minute: 3001, mills_per_minute: 210 },
    { from_minute: 6001, mills_per_minute: 200 },
  ],
};
export const MELILLO: PriceList = {
  licence_cents: 9900,
  home_cents: 2800,
  step_logic: "graduated",
  steps: [
    { from_minute: 1, mills_per_minute: 200 },
    { from_minute: 3001, mills_per_minute: 130 },
    { from_minute: 6001, mills_per_minute: 120 },
    { from_minute: 10001, mills_per_minute: 100 },
  ],
};

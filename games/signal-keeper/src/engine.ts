/** One route: shown star by star, then repeated by the player (ADR 0051). Pure: it is told the time and never reads one. */
import { answerOf, type TryRecord } from "./report.ts";
import { DIM_S, REST_S, type SignalSettings } from "./settings.ts";

export type Phase = "dim" | "show" | "repeat" | "rest" | "over";
/** A star lit this much later than planned means that the device stood still; the try does not count. */
const LATE_MS = 200;

export class Try {
  readonly record: TryRecord;
  private last = -1;
  private ends = Infinity;

  constructor(route: number[], private readonly from: number, private readonly s: Pick<SignalSettings, "lit_s" | "gap_s">) {
    this.record = { route, lit: [], asked: null, taps: [], strays: 0, answer: null };
  }
  private due(i: number) {
    return this.from + (DIM_S + i * (this.s.lit_s + this.s.gap_s)) * 1000;
  }

  /** What is going on at `t`, and which star is lit. */
  update(t: number): { phase: Phase; star: number | null } {
    const r = this.record, n = r.route.length;
    if (r.cut) return { phase: "over", star: null };
    if (r.answer) return { phase: t >= this.ends ? "over" : "rest", star: null };
    if (t < this.due(0)) return { phase: "dim", star: null };
    if (t < this.due(n)) {
      const i = Math.floor((t - this.due(0)) / (this.due(1) - this.due(0)) + 1e-9);
      if (i > this.last) {
        if (i > this.last + 1 || t - this.due(i) > LATE_MS) return this.cut();
        this.last = i;
        r.lit.push(Math.round(t));
      }
      return { phase: "show", star: t < r.lit[i]! + this.s.lit_s * 1000 ? r.route[i]! : null };
    }
    if (this.last < n - 1) return this.cut();
    r.asked ??= Math.round(t);
    return { phase: "repeat", star: null };
  }

  /** A tap at `t` on a star, or near none. True when it counts as the next star of the answer. */
  tap(t: number, star: number | null, x: number, y: number): boolean {
    const r = this.record;
    if (r.cut || r.answer || r.asked === null || t < r.asked) return false;
    if (star === null || star === r.taps.at(-1)?.star) {
      r.strays += 1; // no route has the same star twice, so a second tap on it is a slip of the finger
      return false;
    }
    r.taps.push({ star, at: Math.round(t - r.asked), x: Math.round(x * 100), y: Math.round(y * 100) });
    if (r.taps.length === r.route.length) {
      r.answer = answerOf(r.route, r.taps.map((p) => p.star));
      this.ends = t + REST_S * 1000;
    }
    return true;
  }

  /** A pause: a route that is not yet answered is given up. */
  cut(): { phase: "over"; star: null } {
    if (!this.record.answer) this.record.cut = true;
    return { phase: "over", star: null };
  }
}

/** One run through the boxes (ADR 0052). Pure: it is told the time and never reads one. */
import type { Part, Plan, Planned, Rule, Side } from "./order.ts";
import { EARLY_MS, recordOf, type BoxRecord } from "./report.ts";

export type Now =
  | { type: "intro"; part: Part; rule: Rule }
  /** The rule on the sign, and the box while it waits for an answer. */
  | { type: "box"; rule: Rule; box: Planned | null }
  | { type: "over" };

export class Run {
  readonly records: BoxRecord[];
  private at = -1;

  constructor(readonly plan: Plan) {
    this.records = plan.boxes.map(recordOf);
  }

  /** `t` is the moment of the picture about to be drawn. */
  update(t: number): Now {
    if (t >= this.plan.ends) return { type: "over" };
    const intro = this.plan.intros.find((i) => t >= i.from && t < i.to);
    if (intro) return { type: "intro", part: intro.part, rule: this.plan.boxes.find((b) => b.part === intro.part)!.rule };
    const i = this.plan.boxes.findIndex((b) => t >= b.sign && t < b.ends), p = this.plan.boxes[i]!, r = this.records[i]!;
    if (t >= p.due && r.drawn === null && !r.cut) {
      r.drawn = Math.round(t);
      this.at = i;
    }
    return { type: "box", rule: p.rule, box: t >= p.due && r.answer === null && !r.cut ? p : null };
  }

  /** A press at `t`. Gives the box when this is its answer. */
  press(t: number, side: Side): Planned | null {
    const p = this.plan.boxes[this.at], r = this.records[this.at];
    if (!p || !r || r.cut) return null;
    if (r.answer !== null || t < r.drawn! + EARLY_MS || t >= p.ends) {
      r.extra += 1;
      return null;
    }
    r.answer = side;
    r.ms = Math.round(t - r.drawn!);
    return p;
  }

  /** A pause: the box it interrupted is not counted, and everything after it keeps its time. */
  interrupt(t: number): void {
    const i = this.plan.boxes.findIndex((b) => t >= b.sign && t < b.ends);
    if (i >= 0 && this.records[i]!.answer === null) this.records[i]!.cut = true;
  }
}

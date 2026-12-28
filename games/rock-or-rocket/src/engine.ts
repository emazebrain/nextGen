/**
 * One run through a list of objects (ADR 0050): what is on the screen now, and which object a press belongs to. Pure:
 * it is told the time (the clock Session Rules owns, in milliseconds) and never reads one.
 */
import type { Planned } from "./order.ts";
import type { ObjectRecord } from "./report.ts";

export type RunEvent = { type: "show"; object: ObjectRecord } | { type: "hide"; object: ObjectRecord; pressed: boolean } | { type: "press"; object: ObjectRecord; first: boolean };

export class Run {
  readonly records: ObjectRecord[] = [];
  private next = 0;
  /** The object on the screen, and the one a press now belongs to. */
  private visible: ObjectRecord | null = null;
  private current: ObjectRecord | null = null;

  constructor(private readonly plan: readonly Planned[]) {}

  /** `t` is the moment of the picture about to be drawn. */
  update(t: number): RunEvent[] {
    const out: RunEvent[] = [];
    while (this.next < this.plan.length && t >= this.plan[this.next]!.due) {
      const p = this.plan[this.next++]!, skipped = this.plan[this.next] !== undefined && t >= this.plan[this.next]!.due;
      const o: ObjectRecord = { kind: p.kind, place: p.place, block: p.block, due: p.due, drawn: skipped ? null : Math.round(t), hidden: null, presses: [] };
      this.records.push(o);
      if (skipped) continue; // the device stood still for its whole time, so it was never seen
      if (this.visible) out.push(this.hide(t));
      this.visible = this.current = o;
      out.push({ type: "show", object: o });
    }
    const v = this.visible;
    if (v && t >= v.drawn! + this.plan[this.records.indexOf(v)]!.shown) out.push(this.hide(t));
    return out;
  }

  /** `t` is when the press was made, which can be a moment before the newest picture. */
  press(t: number): RunEvent | null {
    let o = this.current;
    if (o && t < o.drawn!) o = this.records.findLast((r) => r.drawn !== null && r.drawn <= t) ?? null;
    if (!o || o.cut) return null;
    o.presses.push(Math.round(t - o.drawn!));
    const first = o.presses.length === 1;
    // A rock that was hit is gone at once.
    if (first && o === this.visible && o.kind === "rock") {
      o.hidden = Math.round(t);
      this.visible = null;
    }
    return { type: "press", object: o, first };
  }

  /** A pause: the object it interrupted is not counted, and everything else keeps its time. */
  interrupt(t: number): RunEvent[] {
    if (this.current) this.current.cut = true;
    this.current = null;
    return this.visible ? [this.hide(t)] : [];
  }

  private hide(t: number): RunEvent {
    const o = this.visible!;
    o.hidden = Math.round(t);
    this.visible = null;
    return { type: "hide", object: o, pressed: o.presses.length > 0 };
  }
}

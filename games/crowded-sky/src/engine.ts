/** One run through the skies and rounds (ADR 0053). Pure: it is told the time and never reads one. */
import { EARLY_MS, type RoundRecord, type SkyRecord } from "./report.ts";
import { placesOf, SIGN_MS, TARGET, type Item, type Plan, type Rule } from "./sky.ts";

export type Now =
  | { type: "intro"; part: 1 | 2 }
  | { type: "mark" }
  | { type: "sky"; at: number; items: Item[]; tapped: ReadonlySet<number> }
  /** What the sign asks for, and the satellites while they wait for an answer. */
  | { type: "round"; at: number; rule: Rule; items: Item[] | null }
  | { type: "over" };
const LOOK_BACK_MS = 700;

export class Run {
  readonly skies: SkyRecord[];
  readonly rounds: RoundRecord[];
  private tapped = new Set<number>();
  /** A practice sky that ended sooner moves everything after it forward by this much. */
  private ahead = 0;
  private now: Now = { type: "mark" };

  constructor(readonly plan: Plan) {
    this.skies = plan.skies.map(() => ({ items: [], drawn: null, taps: [] }));
    this.rounds = plan.rounds.map(({ rule, changed, side }) => ({ rule, changed, side, items: [], drawn: null, answer: null, ms: null, extra: 0 }));
  }

  /** `t` is the moment of the picture about to be drawn; a wide screen gets other places than a tall one. */
  update(t: number, wide: boolean): Now {
    return (this.now = this.look(t, wide));
  }
  private look(t: number, wide: boolean): Now {
    const s = this.plan.segments.find((x) => t + this.ahead < x.to);
    if (!s) return { type: "over" };
    if (s.type === "intro") return { type: "intro", part: s.part };
    if (s.type === "mark") return { type: "mark" };
    if (s.type === "sky") {
      const r = this.skies[s.at]!;
      if (r.drawn === null) {
        Object.assign(r, { drawn: Math.round(t), items: placesOf(this.plan.skies[s.at]!, wide) });
        this.tapped = new Set();
      }
      return { type: "sky", at: s.at, items: r.items, tapped: this.tapped };
    }
    const r = this.rounds[s.at]!, p = this.plan.rounds[s.at]!;
    if (t + this.ahead < s.from + SIGN_MS) return { type: "round", at: s.at, rule: p.rule, items: null };
    if (r.drawn === null && !r.cut) Object.assign(r, { drawn: Math.round(t), items: placesOf(p, wide) });
    return { type: "round", at: s.at, rule: p.rule, items: r.answer === null && !r.cut ? r.items : null };
  }

  /** What can be tapped now. */
  get items(): Item[] {
    return this.now.type === "sky" || this.now.type === "round" ? (this.now.items ?? []) : [];
  }

  /** A tap at `t` on satellite `i`, or on an empty place. Gives its look when it counts for something new. */
  tap(t: number, i: number | null): number | null {
    const now = this.now;
    if (now.type === "sky") {
      const r = this.skies[now.at]!, ms = Math.round(t - r.drawn!);
      if (ms < EARLY_MS) return null;
      r.taps.push([ms, i]);
      if (i === null || this.tapped.has(i)) return null;
      this.tapped.add(i);
      if (this.plan.practice && r.items.every(([kind], k) => kind !== TARGET || this.tapped.has(k))) {
        const s = this.plan.segments.find((x) => x.type === "sky")!;
        this.ahead = Math.max(0, s.to - t - LOOK_BACK_MS);
      }
      return r.items[i]![0];
    }
    if (now.type !== "round") return null;
    const r = this.rounds[now.at]!;
    if (r.cut || r.drawn === null) return null;
    if (r.answer !== null || i === null || t < r.drawn + EARLY_MS) {
      r.extra += 1;
      return null;
    }
    r.answer = i;
    r.ms = Math.round(t - r.drawn);
    return r.items[i]![0];
  }

  /** A pause. The sky it interrupted stays, so that nobody waits before an empty one, but it is not counted. */
  interrupt(): void {
    const now = this.now;
    if (now.type === "sky") this.skies[now.at]!.cut = true;
    if (now.type === "round" && this.rounds[now.at]!.answer === null) this.rounds[now.at]!.cut = true;
  }
}

/** The satellite nearest to a point, within reach. All in pixels of the sky. */
export function hitOf(items: readonly Item[], x: number, y: number, w: number, h: number, reach: number): number | null {
  let best: number | null = null, near = reach;
  items.forEach(([, a, b], i) => {
    const d = Math.hypot((a * w) / 1000 - x, (b * h) / 1000 - y);
    if (d <= near) [best, near] = [i, d];
  });
  return best;
}

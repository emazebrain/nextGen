/** One run through the charts and the stars (ADR 0055). Pure: it is told the time and never reads one. */
import type { Placed } from "@emb/game-sdk/places";
import { FUEL, placesOf, type Plan } from "./charts.ts";
import { EARLY_MS, openingsOf, type ChartRecord, type Opening, type RoundRecord } from "./report.ts";

export type Now =
  | { type: "intro"; part: 1 | 2 }
  | { type: "mark" }
  | { type: "chart"; at: number; signs: Placed[]; marked: ReadonlySet<number> }
  /** The number of stars is shown before they appear. */
  | { type: "ready"; at: number; stars: number }
  | { type: "stars"; at: number; stars: Placed[]; open: { star: number; what: Opening; share: number } | null; fuel: number }
  | { type: "over" };

export const READY_MS = 1500;
/** An opened star shows what is in it for this long. The next one can be opened sooner, except while fuel is loaded. */
const SHOWN_MS = 700;
const FUEL_MS = 1000;
const LOOK_BACK_MS = 700;

export class Run {
  readonly charts: ChartRecord[];
  readonly rounds: RoundRecord[];
  private marked = new Set<number>();
  /** A practice chart that ended sooner moves everything after it forward by this much. */
  private ahead = 0;
  private now: Now = { type: "mark" };
  private round = 0;
  private readyFrom: number | null = null;
  private memoryFrom = 0;
  private open: { star: number; what: Opening; from: number; to: number } | null = null;

  constructor(readonly plan: Plan) {
    this.charts = plan.charts.map(() => ({ signs: [], drawn: null, taps: [] }));
    this.rounds = plan.rounds.map((r) => ({ stars: [], hidden: r.hidden, drawn: null, opened: [], strays: 0 }));
  }

  /** `t` is the moment of the picture about to be drawn. */
  update(t: number, wide: boolean): Now {
    return (this.now = this.look(t, wide));
  }
  private look(t: number, wide: boolean): Now {
    const s = this.plan.segments.find((x) => t + this.ahead < x.to);
    if (s?.type === "intro") return { type: "intro", part: s.part };
    if (s?.type === "mark") return { type: "mark" };
    if (s) {
      const c = this.charts[s.at]!;
      if (c.drawn === null) {
        Object.assign(c, { drawn: Math.round(t), signs: this.plan.charts[s.at]! });
        this.marked = new Set();
      }
      return { type: "chart", at: s.at, signs: c.signs, marked: this.marked };
    }
    return this.memory(t, wide);
  }
  private memory(t: number, wide: boolean): Now {
    if (this.readyFrom === null) this.readyFrom = this.memoryFrom = t;
    if (this.open && t >= this.open.to) {
      const loaded = this.open.what === "fuel" && this.fuel() === this.plan.rounds[this.round]!.hidden.length;
      this.open = null;
      if (loaded) {
        this.round += 1;
        this.readyFrom = t;
      }
    }
    const p = this.plan.rounds[this.round];
    if (!p || t >= this.memoryFrom + this.plan.memory_ms) return { type: "over" };
    if (t < this.readyFrom + READY_MS) return { type: "ready", at: this.round, stars: p.hidden.length };
    const r = this.rounds[this.round]!;
    if (r.drawn === null) Object.assign(r, { drawn: Math.round(t), stars: placesOf(p, wide) });
    const o = this.open;
    return { type: "stars", at: this.round, stars: r.stars, open: o && { star: o.star, what: o.what, share: Math.max(0, t - o.from) / (o.to - o.from) }, fuel: this.fuel() };
  }
  private fuel = () => openingsOf(this.rounds[this.round]!).filter((x) => x === "fuel").length;

  /** What can be tapped now. */
  get things(): Placed[] {
    return this.now.type === "chart" ? this.now.signs : this.now.type === "stars" ? this.now.stars : [];
  }

  /** A tap at `t` on sign or star `i`, or on an empty place. */
  tap(t: number, i: number | null): { mark: number } | { open: Opening } | null {
    const now = this.now;
    if (now.type === "chart") {
      const c = this.charts[now.at]!, ms = Math.round(t - c.drawn!);
      if (ms < EARLY_MS) return null;
      c.taps.push([ms, i]);
      if (i === null || this.marked.has(i)) return null;
      this.marked.add(i);
      if (this.plan.practice && c.signs.every(([kind], k) => kind !== FUEL || this.marked.has(k))) this.ahead = Math.max(0, this.plan.segments.find((x) => x.type === "chart")!.to - t - LOOK_BACK_MS);
      return { mark: c.signs[i]![0] };
    }
    if (now.type !== "stars") return null;
    const r = this.rounds[now.at]!;
    // While fuel is loaded nothing else happens, and a second tap on the star that is open is the same opening.
    if (this.open && (this.open.what === "fuel" || this.open.star === i)) return null;
    if (i === null) {
      r.strays += 1;
      return null;
    }
    r.opened.push([Math.round(t - r.drawn!), i]);
    const what = openingsOf(r).at(-1)!;
    this.open = { star: i, what, from: t, to: t + (what === "fuel" ? FUEL_MS : SHOWN_MS) };
    return { open: what };
  }

  /** A pause. A chart it interrupted stays on the screen but is not counted; a round goes on, and is marked. */
  interrupt(): void {
    const now = this.now;
    if (now.type === "chart") this.charts[now.at]!.cut = true;
    if (now.type === "stars") this.rounds[now.at]!.cut = true;
  }
}

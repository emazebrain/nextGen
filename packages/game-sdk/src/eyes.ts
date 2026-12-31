/**
 * What was on a Challenge Game's screen and when, for the host to compare with the eyes (ADR 0056). Pure. The camera
 * belongs to the host; a game only keeps this log and hands it over with its result.
 */

/** A thing on the screen. `wanted`: it is still to be found, so the eyes should go there. Always in the same order. */
export interface Thing {
  x: number;
  wanted: boolean;
}
/** What a picture shows, as far as the eyes are concerned. Things with the same key are one thing. */
export type Seen =
  /** Nothing but a mark in the middle: tells where "straight ahead" is. */
  | { as: "mark"; key: string }
  /** One thing that draws the eyes, and its place across the screen: 0 is the left edge, 1 the right one. */
  | { as: "item"; key: string; x: number }
  /** Many things, spread over the whole width, and where they are (ADR 0070). */
  | { as: "search"; key: string; things?: readonly Thing[] }
  /** One thing to find among a few, too quickly to be a search of the whole screen. */
  | { as: "find"; key: string; things: readonly Thing[] }
  /** A line to follow, and its place now. */
  | { as: "line"; x: number };

/** Moments of the game's own performance.now(). */
export interface Span {
  from: number;
  to: number;
}
export interface EyeLog {
  /** The game itself, without the practice, the pauses and the ending. */
  play: Span[];
  marks: Span[];
  items: Array<Span & { x: number }>;
  searches: Span[];
  line: Array<[t: number, x: number]>;
  /** The things of every search, each for as long as it was there. A wanted one ends when it is tapped. */
  things?: Array<Span & Thing>;
  /** Taps on a thing, and its place: the eyes should be there at that moment. */
  taps?: Array<[t: number, x: number]>;
}
export const LINE_LOG_MS = 100;
const place = (x: number) => Math.round(x * 1000) / 1000;

export class EyeLogger {
  readonly log: EyeLog = { play: [], marks: [], items: [], searches: [], line: [], things: [], taps: [] };
  private rows: Array<(Span & Thing) | null> = [];
  private playing: Span | null = null;
  private open: { key: string; span: Span; item: boolean } | null = null;

  /** Once for every picture of the game. */
  add(now: number, seen: Seen | null): void {
    if (!this.playing) this.log.play.push((this.playing = { from: now, to: now }));
    this.playing.to = now;
    const key = seen && seen.as !== "line" ? `${seen.as}:${seen.key}` : null;
    if (this.open) this.open.span.to = now;
    const things = seen && "things" in seen ? (seen.things ?? []) : [];
    // Up to the picture in which it is gone or no longer wanted.
    this.rows = this.rows.map((r, i) => {
      if (r) r.to = now;
      return this.open?.key === key && things[i]?.wanted === r?.wanted ? r : null;
    });
    if (this.open?.key !== key) {
      this.open = null;
      this.rows = [];
    }
    if (!seen) return;
    if (seen.as === "line") {
      const last = this.log.line.at(-1);
      if (!last || now - last[0] >= LINE_LOG_MS) this.log.line.push([Math.round(now), place(seen.x)]);
    } else if (!this.open) {
      const span = { from: now, to: now };
      this.open = { key: key!, span, item: seen.as === "item" };
      if (seen.as === "item") this.log.items.push(Object.assign(span, { x: place(seen.x) }));
      else if (seen.as !== "find") this.log[seen.as === "mark" ? "marks" : "searches"].push(span);
      const rows = things.map((k) => ({ from: now, to: now, x: place(k.x), wanted: k.wanted }));
      this.rows = rows;
      this.log.things!.push(...rows);
    }
  }

  /** The player tapped a thing at `x`. */
  tap(t: number, x: number): void {
    if (this.playing) this.log.taps!.push([Math.round(t), place(x)]);
  }

  /** A pause. A single thing it cut short is left out: it was not seen for its full time. */
  cut(): void {
    if (this.open?.item) this.log.items.pop();
    this.open = this.playing = null;
    this.rows = [];
  }
}

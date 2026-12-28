/**
 * What was on a Challenge Game's screen and when, for the host to compare with the eyes (ADR 0056). Pure. The camera
 * belongs to the host; a game only keeps this log and hands it over with its result.
 */

/** What a picture shows, as far as the eyes are concerned. Things with the same key are one thing. */
export type Seen =
  /** Nothing but a mark in the middle: tells where "straight ahead" is. */
  | { as: "mark"; key: string }
  /** One thing that draws the eyes, and its place across the screen: 0 is the left edge, 1 the right one. */
  | { as: "item"; key: string; x: number }
  /** Many things, spread over the whole width. */
  | { as: "search"; key: string }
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
}
export const LINE_LOG_MS = 100;
const place = (x: number) => Math.round(x * 1000) / 1000;

export class EyeLogger {
  readonly log: EyeLog = { play: [], marks: [], items: [], searches: [], line: [] };
  private playing: Span | null = null;
  private open: { key: string; span: Span; item: boolean } | null = null;

  /** Once for every picture of the game. */
  add(now: number, seen: Seen | null): void {
    if (!this.playing) this.log.play.push((this.playing = { from: now, to: now }));
    this.playing.to = now;
    const key = seen && seen.as !== "line" ? `${seen.as}:${seen.key}` : null;
    if (this.open) this.open.span.to = now;
    if (this.open?.key !== key) this.open = null;
    if (!seen) return;
    if (seen.as === "line") {
      const last = this.log.line.at(-1);
      if (!last || now - last[0] >= LINE_LOG_MS) this.log.line.push([Math.round(now), place(seen.x)]);
    } else if (!this.open) {
      const span = { from: now, to: now };
      this.open = { key: key!, span, item: seen.as === "item" };
      if (seen.as === "item") this.log.items.push(Object.assign(span, { x: place(seen.x) }));
      else this.log[seen.as === "mark" ? "marks" : "searches"].push(span);
    }
  }

  /** A pause. A single thing it cut short is left out: it was not seen for its full time. */
  cut(): void {
    if (this.open?.item) this.log.items.pop();
    this.open = this.playing = null;
  }
}

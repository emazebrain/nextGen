/** Things at places on the screen that the player taps (ADR 0053, 0055). Pure. */

/** What it looks like, and its place in thousandths of the area's width and height. */
export type Placed = [kind: number, x: number, y: number];

/** The thing nearest to a point, within reach. The point and the reach are in pixels of an area `w` by `h`. */
export function hitOf(items: ReadonlyArray<Placed>, x: number, y: number, w: number, h: number, reach: number): number | null {
  let best: number | null = null, near = reach;
  items.forEach(([, a, b], i) => {
    const d = Math.hypot((a * w) / 1000 - x, (b * h) / 1000 - y);
    if (d <= near) [best, near] = [i, d];
  });
  return best;
}

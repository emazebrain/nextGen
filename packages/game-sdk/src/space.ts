/** The night sky the space Challenge Games share, and the fixed noise it is drawn with. Same picture on every device. */
const TABLE = (() => {
  let s = 7;
  return Float32Array.from({ length: 65536 }, () => (s = (s * 16807) % 2147483647) / 2147483647);
})();
/** A fixed number from 0 to 1 for each pair of whole numbers. */
export const fixed = (x: number, y: number) => TABLE[((x & 255) << 8) | (y & 255)]!;
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number): number {
  const a = Math.floor(x), b = Math.floor(y), u = smooth(x - a), v = smooth(y - b);
  return (fixed(a, b) * (1 - u) + fixed(a + 1, b) * u) * (1 - v) + (fixed(a, b + 1) * (1 - u) + fixed(a + 1, b + 1) * u) * v;
}
/** Noise in `n` layers, each finer and weaker. */
export function layers(x: number, y: number, n: number): number {
  let sum = 0, by = 0.5;
  for (let i = 0; i < n; i++) {
    sum += by * noise(x, y);
    x = x * 2.03 + 17;
    y = y * 2.03 + 9;
    by *= 0.5;
  }
  return sum;
}

/** Dark clouds in several colours, 640 by 640, meant to be drawn larger. */
export function paintSky(g: CanvasRenderingContext2D, w: number, h: number): void {
  const d = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / 72, v = y / 72, bend = layers(u + 3, v + 1, 3), a = layers(u + bend * 2.2, v + bend * 1.6, 5), b = layers(u * 1.3 + 9 + bend, v * 1.3 + 4, 4), c = layers(u * 1.1 + 31, v * 1.1 + bend * 1.5 + 12, 4);
      let rgb = [4, 7, 22];
      const mix = (to: number[], by: number) => (rgb = rgb.map((k, i) => k + (to[i]! - k) * Math.min(1, Math.max(0, by))));
      mix([18, 66, 130], (a - 0.4) * 2);
      mix([40, 150, 180], (a - 0.54) * 2.2);
      mix([150, 50, 130], (b - 0.48) * 2);
      mix([200, 105, 50], (c - 0.52) * 2);
      const i = (y * w + x) * 4, dim = 0.42;
      d.data.set([rgb[0]! * dim, rgb[1]! * dim, rgb[2]! * dim, 255], i);
    }
  g.putImageData(d, 0, 0);
}

/** Shapes and patterns some Challenge Games sort and search by: never colour, so that colour blindness doesn't matter. */
export type Shape = "square" | "round" | "star" | "triangle" | "diamond" | "heart";
/** "blank" has no marks at all. */
export type Pattern = "stripes" | "dots" | "blank";
type G = CanvasRenderingContext2D;

export function outline(g: G, x: number, y: number, r: number, shape: Shape) {
  g.beginPath();
  if (shape === "star")
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2, k = i % 2 ? r * 0.56 : r * 1.12;
      g[i ? "lineTo" : "moveTo"](x + Math.cos(a) * k, y + r * 0.06 + Math.sin(a) * k);
    }
  else if (shape === "square") g.roundRect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8, r * 0.1);
  else if (shape === "triangle" || shape === "diamond") {
    // About as large to the eye as the others.
    const corners = shape === "triangle" ? [[0, -1.12], [1.16, 0.88], [-1.16, 0.88]] : [[0, -1.2], [1.05, 0], [0, 1.2], [-1.05, 0]];
    corners.forEach(([a, b], i) => g[i ? "lineTo" : "moveTo"](x + a! * r, y + b! * r));
  } else if (shape === "heart") {
    g.moveTo(x, y - r * 0.5);
    g.bezierCurveTo(x + r * 0.45, y - r * 1.25, x + r * 1.65, y - r * 0.75, x + r * 1.05, y + r * 0.12);
    g.lineTo(x, y + r * 1.12);
    g.lineTo(x - r * 1.05, y + r * 0.12);
    g.bezierCurveTo(x - r * 1.65, y - r * 0.75, x - r * 0.45, y - r * 1.25, x, y - r * 0.5);
  }
  else g.arc(x, y, r, 0, 7);
  g.closePath();
}
export function drawShape(g: G, x: number, y: number, r: number, shape: Shape, color = "#dfe6fa") {
  outline(g, x, y, r, shape);
  g.fillStyle = color;
  g.fill();
}
/** Dark marks on what is clipped now; both patterns cover about a third of it. */
export function marks(g: G, x: number, y: number, r: number, across: number, pattern: Pattern) {
  if (pattern === "blank") return;
  const step = r * 0.52;
  g.fillStyle = g.strokeStyle = "#23305c";
  if (pattern === "stripes") {
    g.lineWidth = step * 0.36;
    g.beginPath();
    for (let i = -Math.ceil((across + r) / step); i * step <= across + r; i++) {
      g.moveTo(x + i * step - r * 1.1, y + r * 1.1);
      g.lineTo(x + i * step + r * 1.1, y - r * 1.1);
    }
    g.stroke();
  } else
    for (let row = -2; row <= 2; row++)
      for (let i = -Math.ceil(across / step) - 1; i * step <= across + step; i++) {
        g.beginPath();
        g.arc(x + (i + (row % 2 ? 0.5 : 0)) * step, y + row * step * 0.82, step * 0.27, 0, 7);
        g.fill();
      }
}
/** A strip of one pattern, wide and torn at the ends, so that it is no box. */
export function swatch(g: G, x: number, y: number, half: number, r: number, pattern: Pattern) {
  g.save();
  g.beginPath();
  const n = 5;
  g.moveTo(x - half, y - r);
  g.lineTo(x + half, y - r);
  for (let i = 1; i <= 2 * n; i++) g.lineTo(x + half - (i % 2 ? r * 0.22 : 0), y - r + (i * r) / n);
  g.lineTo(x - half, y + r);
  for (let i = 1; i <= 2 * n; i++) g.lineTo(x - half + (i % 2 ? r * 0.22 : 0), y + r - (i * r) / n);
  g.closePath();
  g.fillStyle = "#dfe6fa";
  g.fill();
  g.clip();
  marks(g, x, y, r, half, pattern);
  g.restore();
}
/** Something with a shape and a pattern. */
export function drawThing(g: G, x: number, y: number, r: number, thing: { shape: Shape; pattern: Pattern }): void {
  outline(g, x, y, r, thing.shape);
  const f = g.createLinearGradient(x - r, y - r, x + r, y + r);
  f.addColorStop(0, "#f7f9ff");
  f.addColorStop(1, "#c3cdea");
  g.fillStyle = f;
  g.fill();
  g.save();
  g.clip();
  marks(g, x, y, r, r, thing.pattern);
  g.restore();
  outline(g, x, y, r, thing.shape);
  g.strokeStyle = "#8fa2d8";
  g.lineWidth = Math.max(3, r * 0.07);
  g.stroke();
}

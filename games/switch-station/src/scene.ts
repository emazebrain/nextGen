/**
 * The picture of Switch Station (ADR 0052): the sign, the box under it and a bin on each side. Nothing here decides
 * anything. Boxes differ in shape and pattern only, never in colour, and both rules look equally important.
 */
import { paintSky } from "@emb/game-sdk/space";
import type { Box, Rule, Side } from "./order.ts";

const SEND_MS = 260;
type G = CanvasRenderingContext2D;
export interface Look {
  /** The rule on the sign; null = the sign is dark. */
  rule: Rule | null;
  box: Box | null;
}

export class SwitchScene {
  private readonly canvas = document.createElement("canvas");
  private readonly g = this.canvas.getContext("2d")!;
  private readonly sky = document.createElement("canvas");
  /** The dock and its bins, drawn once for each size of the screen. */
  private readonly still = document.createElement("canvas");
  private w = 1;
  private h = 1;
  private ratio = 1;
  private now = 0;
  private sent: { box: Box; side: Side; from: number } | null = null;
  private at = { x: 0, sign: { y: 0, h: 0 }, box: { y: 0, r: 0 }, bin: { x: 0, y: 0, r: 0 } };

  constructor(private readonly mount: HTMLElement, private readonly words: Record<Rule, string>, private readonly font: string) {
    this.sky.width = this.sky.height = 640;
    paintSky(this.sky.getContext("2d")!, 640, 640);
    this.canvas.setAttribute("aria-hidden", "true"); // the picture; the game's own text carries the meaning
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;touch-action:none";
    mount.append(this.canvas);
    this.resize();
    window.addEventListener("resize", this.resize);
  }

  private resize = () => {
    const w = (this.w = Math.max(1, this.mount.clientWidth)), h = (this.h = Math.max(1, this.mount.clientHeight));
    this.ratio = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.still]) [c.width, c.height] = [Math.round(w * this.ratio), Math.round(h * this.ratio)];
    const top = 118, high = h - top - (w >= h ? 12 : 90), signH = Math.min(high * 0.27, w * 0.24, 150);
    const wide = w >= h, r = Math.min(wide ? high * 0.3 : high * 0.17, w * (wide ? 0.13 : 0.2), 150);
    const boxY = top + signH + (wide ? (high - signH) / 2 : r * 1.4 + high * 0.03);
    const binR = Math.min(w * (wide ? 0.13 : 0.215), wide ? high * 0.36 : high * 0.17, 170);
    this.at = { x: w / 2, sign: { y: top, h: signH }, box: { y: boxY, r }, bin: { x: wide ? Math.min(w * 0.34, r + binR * 2.1) : w / 4, y: wide ? boxY : boxY + r * 1.35 + binR * 1.35, r: binR } };
    this.drawStill(this.still.getContext("2d")!);
  };
  private binAt = (side: Side) => this.at.x + (side === "left" ? -1 : 1) * this.at.bin.x;

  private drawStill(g: G) {
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    const side = Math.max(this.w, this.h);
    g.drawImage(this.sky, (this.w - side) / 2, (this.h - side) / 2, side, side);
    const { bin, box, x } = this.at, belt = box.r * 0.5;
    // The belts from the box to the bins.
    g.strokeStyle = "#26304f";
    g.lineWidth = belt;
    g.lineJoin = "round";
    g.beginPath();
    for (const s of ["left", "right"] as const) {
      g.moveTo(x, box.y);
      if (bin.y !== box.y) g.quadraticCurveTo(this.binAt(s), box.y, this.binAt(s), bin.y);
      else g.lineTo(this.binAt(s), bin.y);
    }
    g.stroke();
    g.strokeStyle = "#3b4872";
    g.lineWidth = 3;
    g.setLineDash([10, 12]);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = "#1c2542";
    g.beginPath();
    g.arc(x, box.y, box.r * 1.28, 0, 7);
    g.fill();
    g.strokeStyle = "#4a5a8c";
    g.lineWidth = 3;
    g.stroke();
    for (const s of ["left", "right"] as const) {
      const cx = this.binAt(s), r = bin.r;
      const f = g.createLinearGradient(0, bin.y - r, 0, bin.y + r);
      f.addColorStop(0, "#43507c");
      f.addColorStop(1, "#262f52");
      g.fillStyle = f;
      g.strokeStyle = "#8fa2d8";
      g.lineWidth = 3;
      g.beginPath();
      g.roundRect(cx - r, bin.y - r, r * 2, r * 2, r * 0.18);
      g.fill();
      g.stroke();
      // What belongs here, by each rule: a plain shape, and a pattern without a shape of its own.
      drawShape(g, cx, bin.y - r * 0.46, r * 0.32, s === "left" ? "square" : "round");
      swatch(g, cx, bin.y + r * 0.48, r * 0.72, r * 0.3, s === "left" ? "stripes" : "dots");
    }
  }

  send(box: Box, side: Side): void {
    this.sent = { box, side, from: this.now };
  }
  clear(): void {
    this.sent = null;
  }

  draw(ms: number, look: Look): void {
    this.now += ms;
    const g = this.g, { x, box, bin, sign } = this.at;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.still, 0, 0);
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.drawSign(g, x, sign.y, sign.h, look.rule);
    if (look.box) drawBox(g, x, box.y, box.r, look.box);
    if (this.sent) {
      const k = (this.now - this.sent.from) / SEND_MS;
      if (k >= 1) this.sent = null;
      else drawBox(g, x + (this.binAt(this.sent.side) - x) * k, box.y + (bin.y - box.y) * k * k, box.r * (1 - k * 0.45), this.sent.box, 1 - k * k * 0.7);
    }
  }

  private drawSign(g: G, x: number, y: number, h: number, rule: Rule | null) {
    const w = h * 2.7;
    g.fillStyle = rule ? "#fff6e0" : "#2a3354";
    g.strokeStyle = rule ? "#ffcf6b" : "#4a5a8c";
    g.lineWidth = Math.max(3, h * 0.05);
    g.beginPath();
    g.roundRect(x - w / 2, y, w, h, h * 0.18);
    g.fill();
    g.stroke();
    if (!rule) return;
    const r = h * 0.19, cy = y + h * 0.34;
    if (rule === "shape") {
      drawShape(g, x - r * 1.5, cy, r, "square", "#23305c");
      drawShape(g, x + r * 1.5, cy, r, "round", "#23305c");
    } else {
      swatch(g, x - r * 2.2, cy, r * 1.9, r, "stripes");
      swatch(g, x + r * 2.2, cy, r * 1.9, r, "dots");
    }
    g.fillStyle = "#151d3a";
    g.font = `700 ${Math.round(h * 0.3)}px ${this.font}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(this.words[rule], x, y + h * 0.77);
  }

  /** A still picture of one rule for the first card. */
  picture(rule: Rule, px: number): HTMLCanvasElement {
    const c = document.createElement("canvas"), g = c.getContext("2d")!, k = px / 320;
    c.width = c.height = px;
    g.fillStyle = "#141c38";
    g.fillRect(0, 0, px, px);
    g.scale(k, k);
    if (rule === "shape") {
      drawShape(g, 84, 128, 50, "square");
      drawShape(g, 236, 128, 50, "round");
    } else {
      swatch(g, 84, 128, 58, 46, "stripes");
      swatch(g, 236, 128, 58, 46, "dots");
    }
    for (const [x, d] of [[84, -1], [236, 1]] as const) {
      g.fillStyle = "#ffcf6b";
      g.beginPath();
      g.moveTo(x + d * 40, 246);
      g.lineTo(x - d * 6, 214);
      g.lineTo(x - d * 6, 234);
      g.lineTo(x - d * 40, 234);
      g.lineTo(x - d * 40, 258);
      g.lineTo(x - d * 6, 258);
      g.lineTo(x - d * 6, 278);
      g.fill();
    }
    return c;
  }

  destroy(): void {
    window.removeEventListener("resize", this.resize);
    this.canvas.remove();
  }
}

function outline(g: G, x: number, y: number, r: number, shape: Box["shape"]) {
  g.beginPath();
  if (shape === "square") g.roundRect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8, r * 0.1);
  else g.arc(x, y, r, 0, 7);
}
function drawShape(g: G, x: number, y: number, r: number, shape: Box["shape"], color = "#dfe6fa") {
  outline(g, x, y, r, shape);
  g.fillStyle = color;
  g.fill();
}
/** Dark marks on what is clipped now; both patterns cover about a third of it. */
function marks(g: G, x: number, y: number, r: number, across: number, pattern: Box["pattern"]) {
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
function swatch(g: G, x: number, y: number, half: number, r: number, pattern: Box["pattern"]) {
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
function drawBox(g: G, x: number, y: number, r: number, box: Box, alpha = 1) {
  g.save();
  g.globalAlpha = alpha;
  outline(g, x, y, r, box.shape);
  const f = g.createLinearGradient(x - r, y - r, x + r, y + r);
  f.addColorStop(0, "#f7f9ff");
  f.addColorStop(1, "#c3cdea");
  g.fillStyle = f;
  g.fill();
  g.save();
  g.clip();
  marks(g, x, y, r, r, box.pattern);
  g.restore();
  outline(g, x, y, r, box.shape);
  g.strokeStyle = "#8fa2d8";
  g.lineWidth = Math.max(3, r * 0.07);
  g.stroke();
  g.restore();
}

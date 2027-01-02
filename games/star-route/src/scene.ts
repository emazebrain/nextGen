/**
 * The picture of Star Route (ADR 0055): the charts with their signs, and the stars that hide fuel. Nothing here decides
 * anything. A marked sign looks the same whether it was a fuel sign or not, and every star looks the same.
 */
import type { Placed } from "@emb/game-sdk/places";
import { paintSky } from "@emb/game-sdk/space";
import { FUEL, NO_LINE, ROUND, UPSIDE_DOWN } from "./charts.ts";
import type { Opening } from "./report.ts";
import { ROWS } from "./settings.ts";

type G = CanvasRenderingContext2D;
export interface Look {
  /** The sign to look for, above the chart. */
  sign: boolean;
  mark: boolean;
  chart: { signs: Placed[]; marked: ReadonlySet<number> } | null;
  stars: { places: Placed[]; open: { star: number; what: Opening; share: number } | null } | null;
  /** Fuel loaded in this round. */
  tank: { of: number; full: number } | null;
}
/** Room below for the hints of the practice, so that they cover nothing. */
const HINT_PX = 88;

export class StarScene {
  private readonly canvas = document.createElement("canvas");
  private readonly g = this.canvas.getContext("2d")!;
  private readonly sky = document.createElement("canvas");
  private readonly star = document.createElement("canvas");
  private w = 1;
  private h = 1;
  private ratio = 1;
  wide = true;
  private practice = false;
  private area = { x: 0, y: 0, w: 1, h: 1 };
  private top = 0;

  constructor(private readonly mount: HTMLElement, private readonly word: string, private readonly font: string) {
    this.sky.width = this.sky.height = 640;
    paintSky(this.sky.getContext("2d")!, 640, 640);
    this.star.width = this.star.height = 320;
    paintStar(this.star.getContext("2d")!, 160, 160, 104);
    this.canvas.setAttribute("aria-hidden", "true"); // the picture; the game's own text carries the meaning
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;touch-action:none";
    mount.append(this.canvas);
    this.resize();
    window.addEventListener("resize", this.resize);
  }

  /** The practice leaves room for its hints; the game uses the whole height. */
  setPractice(on: boolean): void {
    this.practice = on;
    this.resize();
  }

  private resize = () => {
    const w = (this.w = Math.max(1, this.mount.clientWidth)), h = (this.h = Math.max(1, this.mount.clientHeight)), low = h < 500;
    this.ratio = Math.min(2, window.devicePixelRatio || 1);
    [this.canvas.width, this.canvas.height] = [Math.round(w * this.ratio), Math.round(h * this.ratio)];
    this.wide = w >= h;
    this.top = low ? 10 : 112;
    const y = low ? 94 : 186, ah = h - y - (this.practice ? HINT_PX : 12), aw = Math.min(w - 16, ah * 2.2);
    this.area = { x: (w - aw) / 2, y, w: aw, h: ah };
  };
  /** Half the width of a sign, with `n` of them on the chart, and of a star. */
  private signR = (n: number) => Math.min((this.area.w / (n / ROWS)) * 0.36, (this.area.h / ROWS) * 0.32, 34);
  private starR = () => Math.min(this.area.w, this.area.h) * 0.1;

  /** A point of the game's area, measured from the corner of the chart or the sky, and how near a tap has to be. */
  toArea(x: number, y: number, chart: number | null) {
    const { area: a } = this;
    return { x: x - a.x, y: y - a.y, w: a.w, h: a.h, reach: chart ? Math.max(this.signR(chart) * 1.25, (a.w / (chart / ROWS)) * 0.5) : this.starR() * 1.25 };
  }

  /** Signs or stars, for the frame of a controller. */
  spots(things: readonly Placed[], chart: boolean) {
    const { x, y, w, h } = this.area;
    return { at: things.map(([, a, b]) => [x + (a * w) / 1000, y + (b * h) / 1000] as const), r: chart ? this.signR(things.length) : this.starR(), middle: [x + w / 2, y + h / 2] as const };
  }

  /** Where a sign or a star is across the screen, from 0 to 1. */
  across = ([, x]: Placed) => (this.area.x + (x * this.area.w) / 1000) / this.w;

  draw(look: Look): void {
    const g = this.g, side = Math.max(this.w, this.h), { x, y, w, h } = this.area;
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.drawImage(this.sky, (this.w - side) / 2, (this.h - side) / 2, side, side);
    if (look.sign) this.drawSign(g);
    if (look.tank) this.drawTank(g, look.tank);
    if (look.mark || look.chart) {
      g.fillStyle = "rgb(16 26 60 / .82)";
      g.strokeStyle = "#4a5a8c";
      g.lineWidth = 3;
      g.beginPath();
      g.roundRect(x, y, w, h, 18);
      g.fill();
      g.stroke();
    }
    if (look.mark) {
      g.strokeStyle = "#ffcf6b";
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(x + w / 2 - 22, y + h / 2);
      g.lineTo(x + w / 2 + 22, y + h / 2);
      g.moveTo(x + w / 2, y + h / 2 - 22);
      g.lineTo(x + w / 2, y + h / 2 + 22);
      g.stroke();
    }
    if (look.chart) {
      const r = this.signR(look.chart.signs.length);
      look.chart.signs.forEach(([kind, a, b], i) => {
        const cx = x + (a * w) / 1000, cy = y + (b * h) / 1000;
        drawSign(g, kind, cx, cy, r);
        if (!look.chart!.marked.has(i)) return;
        g.strokeStyle = "#ffcf6b";
        g.lineWidth = Math.max(3, r * 0.14);
        g.beginPath();
        g.arc(cx, cy, r * 1.3, 0, 7);
        g.stroke();
      });
    }
    if (look.stars) {
      const r = this.starR(), px = (r * 320) / 104, { open, places } = look.stars;
      places.forEach(([, a, b], i) => {
        const cx = x + (a * w) / 1000, cy = y + (b * h) / 1000;
        if (open?.star === i) this.drawOpen(g, cx, cy, r, open.what === "fuel", open.share);
        else g.drawImage(this.star, cx - px / 2, cy - px / 2, px, px);
      });
    }
  }
  /** An opened star: its shell steps back, and there is fuel in it or nothing. */
  private drawOpen(g: G, x: number, y: number, r: number, fuel: boolean, share: number) {
    const k = Math.min(1, share * 8);
    g.fillStyle = "#0b1230";
    g.strokeStyle = "#ffcf6b";
    g.lineWidth = r * 0.12;
    g.beginPath();
    g.arc(x, y, r * (0.7 + 0.3 * k), 0, 7);
    g.fill();
    g.stroke();
    if (fuel) drawSign(g, FUEL!, x, y, r * 0.62 * k);
    else {
      g.setLineDash([r * 0.16, r * 0.16]);
      g.strokeStyle = "#6c7bb0";
      g.lineWidth = r * 0.07;
      g.beginPath();
      g.arc(x, y, r * 0.5, 0, 7);
      g.stroke();
      g.setLineDash([]);
    }
  }

  private panel(g: G, w: number, h: number, fill: string, stroke: string) {
    const x = this.top < 50 ? this.w - w - 10 : (this.w - w) / 2;
    g.fillStyle = fill;
    g.strokeStyle = stroke;
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(x, this.top, w, h, 14);
    g.fill();
    g.stroke();
    return x;
  }
  private drawSign(g: G) {
    g.font = `700 24px ${this.font}`;
    const h = 62, tw = g.measureText(this.word).width, w = tw + 100, x = this.panel(g, w, h, "#fff6e0", "#ffcf6b"), y = this.top + h / 2;
    drawSign(g, FUEL!, x + 40, y, 21, "#23305c", "#fff6e0");
    g.fillStyle = "#151d3a";
    g.textAlign = "left"; // physical-ok: drawn beside its picture at a measured place, also in Hebrew
    g.textBaseline = "middle";
    g.fillText(this.word, x + 74, y + 1);
  }
  private drawTank(g: G, { of, full }: { of: number; full: number }) {
    const each = Math.min(34, (this.w * 0.42) / of), w = of * each + 24, x = this.panel(g, w, 50, "rgb(14 18 38 / .88)", "#4a5a8c");
    for (let i = 0; i < of; i++) {
      g.globalAlpha = i < full ? 1 : 0.28;
      drawSign(g, i < full ? FUEL! : NO_LINE!, x + 12 + (i + 0.5) * each, this.top + 25, each * 0.36);
    }
    g.globalAlpha = 1;
  }

  /** A still picture for the first card. */
  picture(kind: "sign" | "stars", px: number): HTMLCanvasElement {
    const c = document.createElement("canvas"), g = c.getContext("2d")!, k = px / 320;
    c.width = c.height = px;
    g.fillStyle = "#141c38";
    g.fillRect(0, 0, px, px);
    g.scale(k, k);
    if (kind === "sign") {
      drawSign(g, FUEL!, 160, 160, 74);
      g.strokeStyle = "#ffcf6b";
      g.lineWidth = 12;
      g.beginPath();
      g.arc(160, 160, 112, 0, 7);
      g.stroke();
    } else {
      for (const [x, y] of [[84, 92], [236, 84], [90, 236]] as const) paintStar(g, x, y, 46);
      this.drawOpen(g, 232, 228, 58, true, 1);
    }
    return c;
  }

  destroy(): void {
    window.removeEventListener("resize", this.resize);
    this.canvas.remove();
  }
}

function drawSign(g: G, kind: number, x: number, y: number, r: number, color = "#e6ecff", line = "#16204a") {
  g.save();
  g.translate(x, y);
  if (kind === UPSIDE_DOWN) g.scale(1, -1);
  g.fillStyle = color;
  g.beginPath();
  if (kind === ROUND) g.arc(0, 0, r * 0.8, 0, 7);
  else {
    g.moveTo(0, -r);
    g.bezierCurveTo(r * 0.25, -r * 0.45, r * 0.72, -r * 0.1, r * 0.72, r * 0.32);
    g.arc(0, r * 0.32, r * 0.72, 0, Math.PI);
    g.bezierCurveTo(-r * 0.72, -r * 0.1, -r * 0.25, -r * 0.45, 0, -r);
  }
  g.fill();
  if (kind !== NO_LINE) {
    g.fillStyle = line;
    g.fillRect(-r * 0.42, kind === ROUND ? -r * 0.11 : r * 0.22, r * 0.84, r * 0.22);
  }
  g.restore();
}
/** A star with a soft glow. */
function paintStar(g: G, x: number, y: number, r: number) {
  const glow = g.createRadialGradient(x, y, r * 0.3, x, y, r * 1.5);
  glow.addColorStop(0, "rgb(255 214 120 / .55)");
  glow.addColorStop(1, "rgb(255 214 120 / 0)");
  g.fillStyle = glow;
  g.fillRect(x - r * 1.5, y - r * 1.5, r * 3, r * 3);
  const f = g.createRadialGradient(x - r * 0.25, y - r * 0.3, r * 0.1, x, y, r);
  f.addColorStop(0, "#fffbe9");
  f.addColorStop(0.55, "#ffdf8c");
  f.addColorStop(1, "#e79f3c");
  g.fillStyle = f;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2, k = i % 2 ? r * 0.55 : r;
    g[i ? "lineTo" : "moveTo"](x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  g.closePath();
  g.lineJoin = "round";
  g.lineWidth = r * 0.16;
  g.strokeStyle = "#ffcf6b";
  g.stroke();
  g.fill();
}

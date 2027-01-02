/**
 * The picture of Crowded Sky (ADR 0053): the sky with its satellites and the sign above it. Nothing here decides
 * anything. A tapped satellite gets the same ring whether it was a target or not.
 */
import { paintSky } from "@emb/game-sdk/space";
import { drawShape, drawThing, swatch } from "@emb/game-sdk/shapes";
import { gridOf, SIZE, THINGS, type Item, type Rule } from "./sky.ts";

type G = CanvasRenderingContext2D;
/** The look of a whole satellite, by its number, or the one feature that counts. */
export type Sign = number | Rule;
export interface Look {
  sign: Sign | null;
  mark: boolean;
  /** Shows in the middle what to look for, where that changes from sky to sky. */
  show?: boolean;
  items: Item[] | null;
  tapped: ReadonlySet<number> | null;
}
const SENT_MS = 350;
/** Room below for the hints of the practice, so that they cover nothing. */
const HINT_PX = 88;

export class CrowdedScene {
  private readonly canvas = document.createElement("canvas");
  private readonly g = this.canvas.getContext("2d")!;
  private readonly sky = document.createElement("canvas");
  /** Each look drawn once for each size of the screen. */
  private looks: HTMLCanvasElement[] = [];
  private w = 1;
  private h = 1;
  private ratio = 1;
  private now = 0;
  private sent: { x: number; y: number; from: number } | null = null;
  wide = true;
  private practice = false;
  /** Where the satellites are, and how wide each one is. */
  private area = { x: 0, y: 0, w: 1, h: 1 };
  private size = 1;
  private sign = { x: 0, y: 0, w: 0, h: 0 };

  constructor(private readonly mount: HTMLElement, items_n: number, private readonly rules: readonly Rule[], private readonly first: number, private readonly words: (sign: Sign) => string, private readonly font: string) {
    this.items_n = items_n;
    this.sky.width = this.sky.height = 640;
    paintSky(this.sky.getContext("2d")!, 640, 640);
    this.canvas.setAttribute("aria-hidden", "true"); // the picture; the game's own text carries the meaning
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;touch-action:none";
    mount.append(this.canvas);
    this.resize();
    window.addEventListener("resize", this.resize);
  }
  private readonly items_n: number;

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
    // The sign stands under the pause button, or in the corner where there is no height to spare.
    const sh = low ? 60 : 64, sw = Math.min(330, low ? w * 0.36 : w - 24);
    this.sign = { x: low ? w - sw - 10 : (w - sw) / 2, y: low ? 10 : 112, w: sw, h: sh };
    const top = low ? 94 : 112 + sh + 8;
    this.area = { x: 8, y: top, w: w - 16, h: h - top - (this.practice ? HINT_PX : 8) };
    const { cols, rows } = gridOf(this.items_n, this.wide);
    this.size = Math.max(8, Math.min(this.area.w / cols, this.area.h / rows) * SIZE);
    this.looks = THINGS.map((thing) => {
      const c = document.createElement("canvas"), g = c.getContext("2d")!, px = Math.ceil(this.size * 1.3 * this.ratio);
      c.width = c.height = px;
      drawSatellite(g, px / 2, px / 2, (this.size * this.ratio) / 2, thing);
      return c;
    });
  };

  /** A point of the game's area, measured from the corner of the sky, and how near a tap has to be. */
  toSky(x: number, y: number) {
    return { x: x - this.area.x, y: y - this.area.y, w: this.area.w, h: this.area.h, reach: this.size * 0.68 };
  }

  /** The satellites, for the frame of a controller. */
  spots(items: readonly Item[]) {
    const { x, y, w, h } = this.area;
    return { at: items.map(([, a, b]) => [x + (a * w) / 1000, y + (b * h) / 1000] as const), r: this.size * 0.6, middle: [x + w / 2, y + h / 2] as const };
  }

  /** Where a satellite is across the screen, from 0 to 1. */
  across = ([, x]: Item) => (this.area.x + (x * this.area.w) / 1000) / this.w;

  send([, x, y]: Item): void {
    this.sent = { x: this.area.x + (x * this.area.w) / 1000, y: this.area.y + (y * this.area.h) / 1000, from: this.now };
  }
  clear(): void {
    this.sent = null;
  }

  draw(ms: number, look: Look): void {
    this.now += ms;
    const g = this.g, side = Math.max(this.w, this.h), { x, y, w, h } = this.area;
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.drawImage(this.sky, (this.w - side) / 2, (this.h - side) / 2, side, side);
    if (look.sign) this.drawSign(g, look.sign);
    const a = x + w / 2, b = y + h / 2;
    if (look.mark && look.show) drawSatellite(g, a, b, Math.min(60, w / 5, h / 3), THINGS[look.sign as number]!);
    else if (look.mark) {
      g.strokeStyle = "#ffcf6b";
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(a - 22, b);
      g.lineTo(a + 22, b);
      g.moveTo(a, b - 22);
      g.lineTo(a, b + 22);
      g.stroke();
    }
    const px = this.size * 1.3;
    look.items?.forEach(([kind, a, b], i) => {
      const cx = x + (a * w) / 1000, cy = y + (b * h) / 1000;
      g.drawImage(this.looks[kind]!, cx - px / 2, cy - px / 2, px, px);
      if (look.tapped?.has(i)) this.ring(g, cx, cy, 1);
    });
    if (this.sent) {
      const k = (this.now - this.sent.from) / SENT_MS;
      if (k >= 1) this.sent = null;
      else this.ring(g, this.sent.x, this.sent.y, 1 + k * 0.4, 1 - k);
    }
  }
  private ring(g: G, x: number, y: number, by: number, alpha = 1) {
    g.globalAlpha = alpha;
    g.strokeStyle = "#ffcf6b";
    g.lineWidth = Math.max(3, this.size * 0.08);
    g.beginPath();
    g.arc(x, y, this.size * 0.6 * by, 0, 7);
    g.stroke();
    g.globalAlpha = 1;
  }

  private drawSign(g: G, sign: Sign) {
    const { x, y, w, h } = this.sign;
    g.fillStyle = "#fff6e0";
    g.strokeStyle = "#ffcf6b";
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(x, y, w, h, 14);
    g.fill();
    g.stroke();
    let px = Math.round(h * 0.4);
    const text = this.words(sign), pic = h * 1.1;
    const font = () => (g.font = `700 ${px}px ${this.font}`);
    font();
    while (px > 11 && g.measureText(text).width > w - pic - 48) {
      px -= 1;
      font();
    }
    const tw = g.measureText(text).width, from = x + (w - pic - 10 - tw) / 2, cy = y + h / 2;
    picture(g, sign, from + pic / 2, cy, h * 0.36);
    g.fillStyle = "#151d3a";
    g.textAlign = "left"; // physical-ok: drawn beside its picture at a measured place, also in Hebrew
    g.textBaseline = "middle";
    g.fillText(text, from + pic + 10, cy + 1);
  }

  /** A still picture for the first card. */
  picture(kind: "find" | "sign", px: number): HTMLCanvasElement {
    const c = document.createElement("canvas"), g = c.getContext("2d")!, k = px / 320;
    c.width = c.height = px;
    g.fillStyle = "#141c38";
    g.fillRect(0, 0, px, px);
    g.scale(k, k);
    if (kind === "find") {
      drawSatellite(g, 160, 164, 86, THINGS[this.first]!);
      g.strokeStyle = "#ffcf6b";
      g.lineWidth = 12;
      g.beginPath();
      g.arc(160, 164, 116, 0, 7);
      g.stroke();
    } else
      this.rules.forEach((sign, i, all) => {
        const step = 260 / all.length, h = step - 20;
        g.fillStyle = "#fff6e0";
        g.beginPath();
        g.roundRect(70, 40 + i * step, 180, h, 16);
        g.fill();
        picture(g, sign, 160, 40 + h / 2 + i * step, h * 0.33);
      });
    return c;
  }

  destroy(): void {
    window.removeEventListener("resize", this.resize);
    this.canvas.remove();
  }
}

/** What the sign shows: the whole satellite, or only the feature that counts. */
function picture(g: G, sign: Sign, x: number, y: number, r: number) {
  if (typeof sign === "number") drawThing(g, x, y, r, THINGS[sign]!);
  else if (sign === "striped" || sign === "dotted") swatch(g, x, y, r * 1.4, r * 0.8, sign === "striped" ? "stripes" : "dots");
  else drawShape(g, x, y, r, sign, "#23305c");
}
/** The same small aerial on every one, so that it tells nothing. */
function drawSatellite(g: G, x: number, y: number, r: number, thing: (typeof THINGS)[number]) {
  g.strokeStyle = g.fillStyle = "#aebbe0";
  g.lineWidth = Math.max(1.5, r * 0.08);
  g.beginPath();
  g.moveTo(x, y - r * 0.3); // its foot is hidden behind every shape, also in the dip of the heart
  g.lineTo(x, y - r * 1.12);
  g.stroke();
  g.beginPath();
  g.arc(x, y - r * 1.14, r * 0.1, 0, 7);
  g.fill();
  drawThing(g, x, y, r * 0.88, thing);
}

/**
 * The picture of Signal Keeper (ADR 0051): nine stars in fixed places and the ship that sends the route in the
 * middle. Nothing here decides anything. All stars look alike, and a tapped star does not show if it was right.
 */
import { fixed, paintSky } from "@emb/game-sdk/space";
import { REACH, STARS } from "./routes.ts";

const TAP_MS = 260;
export interface Look {
  /** The star that is lit, and whether to look at the mark in the middle. */
  lit: number | null;
  mark: boolean;
  /** While the player repeats: how many stars there are to tap and how many were tapped. */
  asked: { of: number; done: number } | null;
  /** The game is over: the ship is on its way home. */
  home: boolean;
}

export class SignalScene {
  private readonly canvas = document.createElement("canvas");
  private readonly g = this.canvas.getContext("2d")!;
  private readonly sky = document.createElement("canvas");
  /** The sky and the resting stars, drawn once for each size of the screen. */
  private readonly still = document.createElement("canvas");
  private w = 1;
  private h = 1;
  private ratio = 1;
  private now = 0;
  private tapped = new Map<number, number>();
  /** Half the side of the playing area and its middle, in pixels. */
  private area = { x: 0, y: 0, half: 1 };

  constructor(private readonly mount: HTMLElement, private readonly o: { calm: boolean }) {
    this.sky.width = this.sky.height = 640;
    paintSky(this.sky.getContext("2d")!, 640, 640);
    this.canvas.setAttribute("aria-hidden", "true"); // the picture; the game's own text carries the meaning
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;touch-action:none";
    mount.append(this.canvas);
    this.resize();
    window.addEventListener("resize", this.resize);
  }

  private resize = () => {
    this.w = Math.max(1, this.mount.clientWidth);
    this.h = Math.max(1, this.mount.clientHeight);
    this.ratio = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.canvas, this.still]) [c.width, c.height] = [Math.round(this.w * this.ratio), Math.round(this.h * this.ratio)];
    // Clear of the row at the top, and of the line of text: at the bottom on an upright screen, in the corner on a wide one.
    const small = this.w <= 720 || this.h <= 480, top = small ? 62 : 84, bottom = this.w >= this.h ? (small ? 6 : 16) : small ? 76 : 100;
    const half = Math.min((this.h - top - bottom) / 2, this.w / 2 - 4) / 1.12;
    this.area = { x: this.w / 2, y: top + (this.h - top - bottom) / 2, half: Math.max(40, half) };
    this.drawStill(this.still.getContext("2d")!);
  };
  private at = (star: number) => [this.area.x + STARS[star]![0] * this.area.half, this.area.y - STARS[star]![1] * this.area.half] as const;
  /** All the stars, for the frame of a controller, which begins at the ship. */
  spots = () => ({ at: STARS.map((_, i) => this.at(i)), r: this.area.half * REACH * 0.62, middle: [this.area.x, this.area.y] as const });
  /** Where a star is across the screen, from 0 to 1. */
  across = (star: number) => this.at(star)[0] / this.w;
  /** A place on the game's area as the stars' own measure, from -1 to 1. */
  toArea = (x: number, y: number) => [(x - this.area.x) / this.area.half, (this.area.y - y) / this.area.half] as const;

  private drawStill(g: CanvasRenderingContext2D) {
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    const side = Math.max(this.w, this.h);
    g.imageSmoothingQuality = "high";
    g.drawImage(this.sky, (this.w - side) / 2, (this.h - side) / 2, side, side);
    // The far stars stay tiny and dull, so nobody takes one for a star of the route.
    g.fillStyle = "#9fb0d8";
    for (let i = 0; i < 260; i++) {
      g.globalAlpha = 0.12 + 0.3 * fixed(i, 40);
      g.beginPath();
      g.arc(fixed(i, 3) * this.w, fixed(i, 90) * this.h, 0.5 + 0.6 * fixed(i, 7), 0, 7);
      g.fill();
    }
    g.globalAlpha = 1;
    STARS.forEach((_, i) => star(g, ...this.at(i), this.area.half * REACH * 0.52, 0));
  }

  tap(i: number): void {
    this.tapped.set(i, this.now);
  }
  clear(): void {
    this.tapped.clear();
  }

  draw(ms: number, look: Look): void {
    this.now += ms;
    const g = this.g, { x, y, half } = this.area, size = half * REACH * 0.52;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.still, 0, 0);
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    if (look.lit !== null) star(g, ...this.at(look.lit), size, 1);
    for (const [i, from] of this.tapped) {
      const k = (this.now - from) / TAP_MS;
      if (k >= 1) this.tapped.delete(i);
      else star(g, ...this.at(i), size, 1 - k * k);
    }
    const drift = this.o.calm ? 0 : Math.sin(this.now / 1400) * half * 0.008;
    const away = look.home ? 0.5 : 0;
    ship(g, x + away * this.w * 0.6, y + drift - away * this.h * 0.5, half * 0.15 * (1 - away * 0.5), look.home ? 0.9 : 0);
    if (look.mark) {
      g.strokeStyle = "#ffcf6b";
      g.lineWidth = Math.max(2, half * 0.012);
      g.beginPath();
      g.arc(x, y, half * 0.24, 0, 7);
      g.stroke();
    }
    if (look.asked) {
      // One small light for each star of the route: how many are still to tap, not whether they were right.
      const { of, done } = look.asked, gap = half * 0.075;
      for (let i = 0; i < of; i++) {
        g.beginPath();
        g.arc(x + (i - (of - 1) / 2) * gap, y + half * 0.24, half * 0.021, 0, 7);
        g.fillStyle = i < done ? "#ffcf6b" : "rgb(200 214 255 / .3)";
        g.fill();
      }
    }
  }

  /** A still picture for the first card. */
  picture(kind: "watch" | "repeat", px: number): HTMLCanvasElement {
    const c = document.createElement("canvas"), g = c.getContext("2d")!;
    c.width = c.height = px;
    g.drawImage(this.sky, 60, 60, 260, 260, 0, 0, px, px);
    const places = [[0.24, 0.7], [0.5, 0.27], [0.78, 0.62]] as const;
    places.forEach(([x, y], i) => star(g, x * px, y * px, px * 0.1, kind === "watch" ? Number(i === 1) : Number(i === 0)));
    if (kind === "repeat") finger(g, 0.24 * px, 0.7 * px, px * 0.34);
    return c;
  }

  destroy(): void {
    window.removeEventListener("resize", this.resize);
    this.canvas.remove();
  }
}

/** A star; `on` goes from resting (0) to lit (1). */
function star(g: CanvasRenderingContext2D, x: number, y: number, r: number, on: number) {
  g.save();
  g.translate(x, y);
  if (on > 0) {
    const f = g.createRadialGradient(0, 0, 0, 0, 0, r * 2.5);
    f.addColorStop(0, `rgb(255 226 150 / ${0.85 * on})`);
    f.addColorStop(0.35, `rgb(255 190 90 / ${0.35 * on})`);
    f.addColorStop(1, "rgb(255 170 70 / 0)");
    g.fillStyle = f;
    g.fillRect(-r * 2.5, -r * 2.5, r * 5, r * 5);
  }
  const shape = () => {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2, k = i % 2 ? r * 0.52 : r;
      g.lineTo(Math.cos(a) * k, Math.sin(a) * k);
    }
    g.closePath();
  };
  g.lineJoin = "round";
  g.lineWidth = r * 0.22;
  const paint = (light: string, dark: string, edge: string, alpha: number) => {
    const f = g.createLinearGradient(-r, -r, r, r);
    f.addColorStop(0, light);
    f.addColorStop(1, dark);
    g.globalAlpha = alpha;
    shape();
    g.fillStyle = f;
    g.strokeStyle = edge;
    g.stroke();
    g.fill();
  };
  if (on < 1) paint("#4a5a86", "#2b3761", "#7f93c9", 1);
  if (on > 0) paint("#fffdf0", "#ffd36a", "#fff3c4", on);
  g.restore();
}

function ship(g: CanvasRenderingContext2D, x: number, y: number, r: number, flame: number) {
  g.save();
  g.translate(x, y);
  g.rotate(0.6);
  if (flame) {
    g.globalAlpha = flame;
    g.fillStyle = "#ffcf6b";
    g.beginPath();
    g.moveTo(-r * 0.22, r * 0.8);
    g.quadraticCurveTo(0, r * 2, r * 0.22, r * 0.8);
    g.fill();
    g.globalAlpha = 1;
  }
  g.fillStyle = "#7b86a3";
  g.beginPath(); // wings
  g.moveTo(0, -r * 0.1);
  g.lineTo(r * 0.85, r * 0.75);
  g.lineTo(0, r * 0.5);
  g.lineTo(-r * 0.85, r * 0.75);
  g.fill();
  const body = g.createLinearGradient(-r * 0.4, 0, r * 0.4, 0);
  body.addColorStop(0, "#eef2fb");
  body.addColorStop(1, "#98a3bd");
  g.fillStyle = body;
  g.beginPath();
  g.moveTo(0, -r);
  g.bezierCurveTo(r * 0.55, -r * 0.4, r * 0.42, r * 0.5, r * 0.26, r * 0.8);
  g.lineTo(-r * 0.26, r * 0.8);
  g.bezierCurveTo(-r * 0.42, r * 0.5, -r * 0.55, -r * 0.4, 0, -r);
  g.fill();
  g.fillStyle = "#2f8fc4";
  g.beginPath();
  g.ellipse(0, -r * 0.22, r * 0.17, r * 0.24, 0, 0, 7);
  g.fill();
  g.restore();
}

/** A plain pointing hand, its fingertip at x, y. */
function finger(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.save();
  g.translate(x, y);
  g.rotate(-0.35);
  g.fillStyle = "#f4f6ff";
  g.strokeStyle = "#0b1230";
  g.lineWidth = r * 0.05;
  const w = r * 0.24;
  g.beginPath();
  g.roundRect(-w / 2, 0, w, r * 0.75, w / 2);
  g.roundRect(-w / 2, r * 0.45, w * 2.6, r * 0.5, w / 2);
  g.stroke();
  g.fill();
  g.restore();
}

/**
 * The picture of Right on Time (ADR 0054): the ship, the light trail that comes towards it, and the gates. Nothing here
 * decides anything. An open and a closed gate differ in shape, and a press looks the same at both.
 */
import { fixed, paintSky } from "@emb/game-sdk/space";

type G = CanvasRenderingContext2D;
export type GateState = "ahead" | "open" | "closed";
export interface Look {
  /** Seconds into the line, and the line's place at any second. */
  line: { s: number; at: (s: number) => number } | null;
  ship: number;
  gate: { state: GateState; left_s: number; appear_s: number } | null;
  /** The mark around the ship where the gates arrive. */
  mark: boolean;
}
const SHIELD_MS = 260;
/** How much of the trail ahead can be seen, in seconds. */
const AHEAD_S = 2.2;
/** How strongly things ahead shrink, for each second away. */
const DEPTH = 1.8;

export class OnTimeScene {
  private readonly canvas = document.createElement("canvas");
  private readonly g = this.canvas.getContext("2d")!;
  private readonly sky = document.createElement("canvas");
  private w = 1;
  private h = 1;
  private ratio = 1;
  private now = 0;
  private pressed = -1e9;
  private lean = 0;
  private lastShip = 0.5;
  /** The part of the screen the ship and the line move across. */
  private track = { x: 0, w: 1 };

  constructor(private readonly mount: HTMLElement, private readonly calm: boolean) {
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
    [this.canvas.width, this.canvas.height] = [Math.round(w * this.ratio), Math.round(h * this.ratio)];
    const tw = Math.min(w, h * 1.7);
    this.track = { x: (w - tw) / 2, w: tw };
  };

  /** From a place on the track to one across the screen, both from 0 to 1. */
  across = (at: number) => (this.track.x + at * this.track.w) / this.w;
  /** A point of the game's area as a place across the track, from 0 to 1. */
  toTrack = (x: number) => Math.min(1, Math.max(0, (x - this.track.x) / this.track.w));

  shield(): void {
    this.pressed = this.now;
  }
  clear(): void {
    this.pressed = -1e9;
  }

  draw(ms: number, look: Look): void {
    this.now += ms;
    const g = this.g, { w, h } = this, side = Math.max(w, h), unit = Math.min(w, h);
    g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    g.drawImage(this.sky, (w - side) / 2, (h - side) / 2, side, side);
    const x = this.track.x + look.ship * this.track.w, y = look.line ? h * 0.74 : h * 0.56, r = unit * (look.line ? 0.055 : 0.042);
    if (!this.calm) this.drawStars(g, look.line ? null : { x: w / 2, y });
    if (look.line) this.drawTrail(g, look.line, y);
    const R = unit * 0.29;
    if (look.gate && look.gate.left_s > 0) this.drawGate(g, w / 2, y, R, look.gate);
    if (look.mark) {
      g.strokeStyle = "rgb(255 207 107 / .75)";
      g.lineWidth = 4;
      g.setLineDash([14, 12]);
      g.beginPath();
      g.arc(w / 2, y, R, 0, 7);
      g.stroke();
      g.setLineDash([]);
    }
    this.lean += ((look.ship - this.lastShip) * (1000 / Math.max(1, ms)) * 0.9 - this.lean) * Math.min(1, ms / 90);
    this.lastShip = look.ship;
    drawShip(g, x, y, r, this.calm ? 0 : Math.max(-0.5, Math.min(0.5, this.lean)), this.calm ? 0.5 : 0.5 + 0.5 * Math.sin(this.now / 60));
    const k = (this.now - this.pressed) / SHIELD_MS;
    if (k < 1) {
      g.globalAlpha = 1 - k;
      g.strokeStyle = "#8fe3ff";
      g.lineWidth = r * 0.22;
      g.beginPath();
      g.arc(x, y, r * (1.5 + k * 0.3), 0, 7);
      g.stroke();
      g.globalAlpha = 1;
    }
    // A gate that has been reached passes in front of the ship and is gone.
    if (look.gate && look.gate.left_s <= 0) this.drawGate(g, w / 2, y, R, look.gate);
  }

  /** Faint stars that come nearer: downwards along the trail, outwards at the gates. */
  private drawStars(g: G, from: { x: number; y: number } | null) {
    g.fillStyle = "#cdd8ff";
    for (let i = 0; i < 40; i++) {
      const k = (fixed(i, 3) + (this.now / 4200) * (0.6 + fixed(i, 4) * 0.4)) % 1;
      g.globalAlpha = 0.45 * Math.min(1, k * 4, (1 - k) * 4);
      if (from) {
        const a = fixed(i, 5) * 6.283, d = k * k * Math.max(this.w, this.h) * 0.8 + 30;
        g.fillRect(from.x + Math.cos(a) * d, from.y + Math.sin(a) * d, 1.5 + k * 2, 1.5 + k * 2);
      } else g.fillRect(fixed(i, 5) * this.w, k * this.h, 2, 3);
    }
    g.globalAlpha = 1;
  }

  private drawTrail(g: G, line: NonNullable<Look["line"]>, y: number) {
    const speed = y / AHEAD_S, points: Array<[number, number]> = [];
    for (let v = this.h; v >= -10; v -= 14) points.push([this.track.x + line.at(Math.max(0, line.s + (y - v) / speed)) * this.track.w, v]);
    g.lineCap = g.lineJoin = "round";
    g.beginPath();
    points.forEach(([a, b], i) => g[i ? "lineTo" : "moveTo"](a, b));
    for (const [width, color] of [[44, "rgb(70 190 255 / .16)"], [24, "rgb(90 205 255 / .35)"], [9, "#d9f6ff"]] as const) {
      g.lineWidth = width;
      g.strokeStyle = color;
      g.stroke();
    }
  }

  private drawGate(g: G, x: number, y: number, R: number, { state, left_s, appear_s }: NonNullable<Look["gate"]>) {
    const k = left_s >= 0 ? 1 / (1 + DEPTH * left_s) : this.calm ? 1 : 1 - left_s * 2.4;
    g.save();
    g.globalAlpha = left_s >= 0 ? Math.min(1, Math.max(0, (appear_s - left_s) / 0.15)) : Math.max(0, 1 + left_s / 0.25);
    g.translate(x, y);
    g.scale(k, k);
    gate(g, R, state);
    g.restore();
  }

  /** A still picture for the first card. */
  picture(state: "open" | "closed", px: number): HTMLCanvasElement {
    const c = document.createElement("canvas"), g = c.getContext("2d")!, k = px / 320;
    c.width = c.height = px;
    g.fillStyle = "#141c38";
    g.fillRect(0, 0, px, px);
    g.scale(k, k);
    g.translate(160, 160);
    gate(g, 112, state);
    if (state === "open") drawShip(g, 0, 6, 40, 0, 0.7);
    return c;
  }

  destroy(): void {
    window.removeEventListener("resize", this.resize);
    this.canvas.remove();
  }
}

/** A round gate of inner radius `R`. Ahead: two doors half shut. Open: nothing in the way. Closed: shut, with a cross. */
function gate(g: G, R: number, state: GateState) {
  if (state !== "open") {
    const gap = state === "closed" ? 0 : R * 0.42;
    for (const s of [-1, 1]) {
      g.save();
      g.beginPath();
      g.arc(0, 0, R, 0, 7);
      g.clip();
      g.fillStyle = "#4b5a8c";
      g.strokeStyle = "#aebbe0";
      g.lineWidth = R * 0.05;
      g.beginPath();
      g.rect(s < 0 ? -R : gap, -R, R - gap, 2 * R);
      g.fill();
      g.stroke();
      g.restore();
    }
  }
  g.strokeStyle = "#39456f";
  g.lineWidth = R * 0.26;
  g.beginPath();
  g.arc(0, 0, R * 1.11, 0, 7);
  g.stroke();
  g.strokeStyle = state === "open" ? "#7dffc4" : state === "closed" ? "#ffb36b" : "#aebbe0";
  g.lineWidth = R * 0.07;
  for (const r of [R, R * 1.23]) {
    g.beginPath();
    g.arc(0, 0, r, 0, 7);
    g.stroke();
  }
  if (state === "closed") {
    g.lineCap = "round";
    g.lineWidth = R * 0.2;
    g.beginPath();
    for (const s of [-1, 1]) {
      g.moveTo(-R * 0.5, -R * 0.5 * s);
      g.lineTo(R * 0.5, R * 0.5 * s);
    }
    g.stroke();
  }
  if (state === "open")
    for (let i = 0; i < 4; i++) {
      // Arrows on the rim that point into it.
      g.save();
      g.rotate((i * Math.PI) / 2);
      g.fillStyle = "#7dffc4";
      g.beginPath();
      g.moveTo(0, -R * 0.98);
      g.lineTo(-R * 0.13, -R * 1.2);
      g.lineTo(R * 0.13, -R * 1.2);
      g.fill();
      g.restore();
    }
}
/** The supply ship from behind and above. */
function drawShip(g: G, x: number, y: number, r: number, lean: number, flame: number) {
  g.save();
  g.translate(x, y);
  g.rotate(lean);
  g.fillStyle = "#ffcf6b";
  for (const s of [-1, 1]) {
    g.beginPath();
    g.ellipse(s * r * 0.34, r * 0.86, r * 0.13, r * (0.26 + 0.14 * flame), 0, 0, 7);
    g.fill();
  }
  g.fillStyle = "#c04a3c";
  g.beginPath();
  g.moveTo(0, -r * 0.5);
  g.lineTo(r * 1.1, r * 0.62);
  g.lineTo(-r * 1.1, r * 0.62);
  g.fill();
  const f = g.createLinearGradient(-r * 0.5, 0, r * 0.5, 0);
  f.addColorStop(0, "#c3cdea");
  f.addColorStop(0.45, "#ffffff");
  f.addColorStop(1, "#8f9dc7");
  g.fillStyle = f;
  g.beginPath();
  g.moveTo(0, -r * 1.05);
  g.quadraticCurveTo(r * 0.58, -r * 0.5, r * 0.5, r * 0.72);
  g.lineTo(-r * 0.5, r * 0.72);
  g.quadraticCurveTo(-r * 0.58, -r * 0.5, 0, -r * 1.05);
  g.fill();
  g.fillStyle = "#2b3f78";
  g.beginPath();
  g.ellipse(0, -r * 0.35, r * 0.2, r * 0.27, 0, 0, 7);
  g.fill();
  g.restore();
}

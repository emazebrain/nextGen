/**
 * Draws an OPK activity on a canvas (OPK design 2026-12-15; ADR 0044).
 *
 * `draw(t)` is a pure function of the time since the step began: where everything is comes from @emb/opk's maths
 * (spacing = the screen along the direction ÷ N; speed = spacing × Hz), so one object crosses the centre each 1/Hz
 * seconds on any screen. Three kinds of object:
 *   - a pattern that drifts (stripes, bars, chevrons, waves, …): drawn as bands across a rotated canvas,
 *   - a pattern that turns (spiral, petals, twisting squares): computed once, then drawn rotated,
 *   - rings that grow from the centre,
 *   - pictures or dots: upright objects moving along the direction, in one line through the centre of the screen;
 *     the dotted screen has such lines side by side.
 * No network, no clock of its own, no patient data.
 */
import { directionAt, directionVector, driftSpeed, lineSpacing, objectSpacing, parseObject, turnSign, turnSpeed, type BgTemperature, type BgType, type Direction, type OpkObject, type Pattern } from "@emb/opk";

export interface OpkScene {
  object: OpkObject;
  monochrome: boolean;
  bg_temperature: BgTemperature;
  bg_type: BgType;
  objects_across: number;
  directions: Direction[];
  hz: number;
  duration_s: number;
}

/** Light and dark of a scene: black and white, or the row's warm or cold pair at the same strength of contrast. */
export function paletteFor(scene: Pick<OpkScene, "monochrome" | "bg_temperature">): { light: string; dark: string; grain: string } {
  if (scene.monochrome) return { light: "#ffffff", dark: "#000000", grain: "#d9d9d9" };
  return scene.bg_temperature === "warm" ? { light: "#ffe7bf", dark: "#5c160f", grain: "#f3cf9c" } : { light: "#dcf2fb", dark: "#12205c", grain: "#b9dcee" };
}

const TAU = Math.PI * 2;
/** How many arms pass a fixed point in one turn, for the patterns that turn. */
const armsOf = (pattern: Pattern, across: number): number => (pattern === "twisting_squares" ? 4 : across);

export class OpkRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private grain: CanvasPattern | null = null;
  private turning: HTMLCanvasElement | null = null;
  private readonly palette: { light: string; dark: string; grain: string };
  private readonly kind: ReturnType<typeof parseObject>;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly scene: OpkScene,
    /** For "pictures:…": the pictures to show, already loaded. */
    private readonly pictures: CanvasImageSource[] = [],
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("opk: no 2d canvas");
    this.ctx = ctx;
    this.palette = paletteFor(scene);
    this.kind = parseObject(scene.object);
    this.resize();
  }

  /** Call when the canvas changes size; sizes are CSS pixels, drawn at the device's pixel ratio (at most 2). */
  resize(): void {
    const ratio = Math.min(2, typeof devicePixelRatio === "number" ? devicePixelRatio : 1);
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.grain = this.scene.bg_type === "textured" ? this.makeGrain() : null;
    this.turning = null;
  }

  /** A fine, even texture for a textured background: small dots on the light colour. Still; only the objects move. */
  private makeGrain(): CanvasPattern | null {
    const tile = document.createElement("canvas");
    const size = 28;
    tile.width = tile.height = size;
    const c = tile.getContext("2d");
    if (!c) return null;
    c.fillStyle = this.palette.light;
    c.fillRect(0, 0, size, size);
    c.fillStyle = this.palette.grain;
    for (const [x, y, r] of [[5, 6, 2.2], [19, 4, 1.6], [12, 15, 2.6], [24, 19, 1.8], [6, 23, 1.7]] as const) {
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
    }
    return this.ctx.createPattern(tile, "repeat");
  }

  draw(t: number): void {
    const { ctx, width: w, height: h, scene } = this;
    ctx.fillStyle = this.grain ?? this.palette.light;
    ctx.fillRect(0, 0, w, h);
    const part = directionAt(scene.directions, scene.duration_s, t);
    if (this.kind.kind === "pattern") {
      const motion = this.kind.pattern;
      if (motion === "spiral" || motion === "petals" || motion === "twisting_squares") return this.drawTurning(motion, t);
      if (motion === "rings") return this.drawRings(t);
      return this.drawDrift(motion, part.direction, t - part.partStart);
    }
    this.drawObjects(part.direction, t - part.partStart);
  }

  // ---------------------------------------------------------------- drifting bands
  private drawDrift(pattern: Pattern, direction: Direction, tt: number): void {
    const { ctx, width: w, height: h, scene } = this;
    const v = directionVector(direction);
    const P = objectSpacing(direction, w, h, scene.objects_across);
    const offset = (driftSpeed(P, scene.hz) * tt) % P;
    const R = Math.hypot(w, h) / 2 + P; // far enough to cover the corners at any angle
    ctx.save();
    ctx.translate(w / 2, h / 2);
    // u runs along the movement, v across it.
    ctx.rotate(Math.atan2(v.y, v.x));
    ctx.fillStyle = this.palette.dark;
    ctx.beginPath();
    const first = -Math.ceil(R / P) - 1;
    const last = Math.ceil(R / P) + 1;
    for (let k = first; k <= last; k++) {
      // A band is centred on u0, so one is exactly on the centre at t = 0 and every 1/Hz after.
      const u0 = k * P + offset;
      this.band(pattern, u0, P, R);
    }
    ctx.fill();
    ctx.restore();
  }

  /** One band of a drifting pattern, centred on u = u0, added to the current path. */
  private band(pattern: Pattern, u0: number, P: number, R: number): void {
    const ctx = this.ctx;
    const edge = (shape: (v: number) => number, half: (v: number) => number, step: number) => {
      // Down one side and back up the other: u = u0 + shape(v) ± half(v).
      ctx.moveTo(u0 + shape(-R) - half(-R), -R);
      for (let v = -R; v <= R; v += step) ctx.lineTo(u0 + shape(v) - half(v), v);
      ctx.lineTo(u0 + shape(R) - half(R), R);
      for (let v = R; v >= -R; v -= step) ctx.lineTo(u0 + shape(v) + half(v), v);
      ctx.closePath();
    };
    switch (pattern) {
      case "stripes":
        ctx.rect(u0 - P / 4, -R, P / 2, 2 * R);
        return;
      case "broad_bars":
        ctx.rect(u0 - P * 0.35, -R, P * 0.7, 2 * R);
        return;
      case "widening_stripes":
        // Thin at one edge of the screen, wide at the other.
        return edge(() => 0, (v) => P * (0.12 + 0.26 * ((v + R) / (2 * R))), 2 * R);
      case "chevrons":
        return edge((v) => -Math.abs(v) * 0.45, () => P / 4, R);
      case "waves":
        return edge((v) => Math.sin((v / (P * 1.6)) * TAU) * P * 0.3, () => P / 4, Math.max(4, P / 12));
      case "zigzag": {
        const L = P * 1.2;
        return edge((v) => (Math.abs((((v / L) % 1) + 1) % 1 - 0.5) * 2 - 0.5) * P * 0.6, () => P / 4, L / 2);
      }
      case "checkerboard": {
        // Squares of half a spacing; every other row is shifted by half a spacing.
        const s = P / 2;
        for (let row = -Math.ceil(R / s); row <= Math.ceil(R / s); row++) ctx.rect(u0 - s / 2 + (row % 2 === 0 ? 0 : s), row * s - s / 2, s, s);
        return;
      }
      case "diamonds": {
        const d = P * 0.36;
        for (let row = -Math.ceil(R / P) - 1; row <= Math.ceil(R / P) + 1; row++) {
          for (const [du, dv] of [[0, 0], [P / 2, P / 2]] as const) {
            const cu = u0 + du;
            const cv = row * P + dv;
            ctx.moveTo(cu - d, cv);
            ctx.lineTo(cu, cv - d);
            ctx.lineTo(cu + d, cv);
            ctx.lineTo(cu, cv + d);
            ctx.closePath();
          }
        }
        return;
      }
      default:
        ctx.rect(u0 - P / 4, -R, P / 2, 2 * R);
    }
  }

  // ---------------------------------------------------------------- turning patterns
  private drawTurning(pattern: "spiral" | "petals" | "twisting_squares", t: number): void {
    const { ctx, width: w, height: h, scene } = this;
    this.turning ??= this.makeTurning(pattern);
    const D = Math.hypot(w, h);
    const angle = turnSign(scene.bg_temperature) * turnSpeed(armsOf(pattern, scene.objects_across), scene.hz) * t;
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(angle);
    ctx.drawImage(this.turning, -D / 2, -D / 2, D, D);
    ctx.restore();
  }

  /** The still picture of a turning pattern: a square as wide as the screen's diagonal, dark on clear, drawn once. */
  private makeTurning(pattern: "spiral" | "petals" | "twisting_squares"): HTMLCanvasElement {
    const size = Math.min(1200, Math.ceil(Math.hypot(this.width, this.height)));
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const cx = c.getContext("2d")!;
    const img = cx.createImageData(size, size);
    const N = this.scene.objects_across;
    const dark = hex(this.palette.dark);
    const shade = (x: number, y: number): number => {
      const r = Math.hypot(x, y) + 0.004;
      const th = Math.atan2(y, x);
      if (pattern === "spiral") return Math.sin(N * th + TAU * 2.2 * Math.log(r));
      if (pattern === "petals") return Math.sin(TAU * 3 * Math.log(r) + 2.4 * Math.abs(Math.sin((N / 2) * th)));
      // Nested squares, each turned a little more than the one outside it.
      const a = 0.9 * Math.log(Math.max(Math.abs(x), Math.abs(y)) + 0.02);
      const u = x * Math.cos(a) - y * Math.sin(a);
      const v = x * Math.sin(a) + y * Math.cos(a);
      return Math.sin(TAU * (N * 0.6) * Math.log(Math.max(Math.abs(u), Math.abs(v)) + 0.02));
    };
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        // Four samples a pixel, for smooth edges.
        let cover = 0;
        for (const [dx, dy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) if (shade(((i + dx) / size) * 2 - 1, ((j + dy) / size) * 2 - 1) < 0) cover++;
        const k = (j * size + i) * 4;
        img.data[k] = dark[0];
        img.data[k + 1] = dark[1];
        img.data[k + 2] = dark[2];
        img.data[k + 3] = (cover / 4) * 255;
      }
    }
    cx.putImageData(img, 0, 0);
    return c;
  }

  // ---------------------------------------------------------------- rings
  private drawRings(t: number): void {
    const { ctx, width: w, height: h, scene } = this;
    // N rings from the centre to the nearer edge; they grow outwards, one passing any point each 1/Hz.
    const P = Math.min(w, h) / 2 / scene.objects_across;
    const offset = (driftSpeed(P, scene.hz) * t) % P;
    const R = Math.hypot(w, h) / 2 + P;
    ctx.strokeStyle = this.palette.dark;
    ctx.lineWidth = P / 2;
    ctx.beginPath();
    for (let r = offset; r <= R; r += P) {
      if (r < P / 4) continue;
      ctx.moveTo(w / 2 + r, h / 2);
      ctx.arc(w / 2, h / 2, r, 0, TAU);
    }
    ctx.stroke();
  }

  // ---------------------------------------------------------------- pictures and dots
  private drawObjects(direction: Direction, tt: number): void {
    const { ctx, width: w, height: h, scene } = this;
    const v = directionVector(direction);
    // One line of objects through the centre of the screen, N of them on it from edge to edge. The dotted screen has
    // lines side by side, as far apart as the dots on them, with N dots across the whole screen like the patterns.
    const fills = this.kind.kind === "shape" && this.kind.fillsScreen;
    const P = (fills ? objectSpacing : lineSpacing)(direction, w, h, scene.objects_across);
    const travelled = driftSpeed(P, scene.hz) * tt;
    const offset = travelled % P;
    const steps = Math.floor(travelled / P);
    const size = P * 0.62;
    const R = Math.hypot(w, h) / 2 + P;
    const n = Math.ceil(R / P) + 1;
    ctx.fillStyle = this.palette.dark;
    for (let k = -n; k <= n; k++) {
      for (let lane = fills ? -n : 0; lane <= (fills ? n : 0); lane++) {
        // Upright on the screen whatever the direction: only the position follows the movement.
        const u = k * P + offset;
        const x = w / 2 + u * v.x - lane * P * v.y;
        const y = h / 2 + u * v.y + lane * P * v.x;
        if (x < -size || x > w + size || y < -size || y > h + size) continue;
        if (this.kind.kind === "pictures" && this.pictures.length) {
          // The same picture travels with its place in the line.
          const id = (((k - steps) * 7) % this.pictures.length + this.pictures.length) % this.pictures.length;
          ctx.drawImage(this.pictures[id]!, x - size / 2, y - size / 2, size, size);
        } else {
          ctx.beginPath();
          ctx.arc(x, y, size / 2, 0, TAU);
          ctx.fill();
        }
      }
    }
  }
}

const hex = (c: string): [number, number, number] => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];

/**
 * Coming Closer (spec 2026-12-08) on the eMazeBrain Game SDK.
 *
 * The contour of a picture is drawn as a thick line in the hemisphere's colour. The picture starts small and far
 * away and comes toward the viewer, growing, through the contour and on; the child presses Stop when it fits.
 * The pure modules (engine.ts, rounds.ts) decide how deep the picture is and how a stop is judged; Session Rules
 * (in the runtime) owns the session clock and lives: the game only reports `stopped_early`, `stopped_late` and
 * `no_stop`, and Session Rules applies them in the modes that have lives.
 *
 * Pictures come from the shared game objects, by the hemisphere the step runs as (game objects selection by
 * hemisphere, ADR 0040).
 *
 * The Stop button's side is PHYSICAL: bottom-left for the right hemisphere, bottom-right for the left, never
 * mirrored in RTL (CLAUDE.md invariant 10).
 */
import "pixi.js/unsafe-eval";
import { Application, Container, FillGradient, Graphics, Sprite, Texture, type Ticker } from "pixi.js";
import type { EndReason, GameDefinition, GameModule, InitContext, LevelHistoryRow, PauseReason, SessionStatus, TrialOutcome } from "@emb/game-sdk";
import { LEFT_THUMB, RIGHT_THUMB, type PadButton } from "@emb/game-sdk/pad";
import { CATEGORIES, PictureBag, pictureFileUrl, pictureSvg, poolFor, type Category, type Picture } from "@emb/game-sdk/objects";
import { END_SIZE, FREEZE_MS, MAX_LEVEL, clamp, nextLevel, startLevel } from "./config.ts";
import { angleAt, coverage, judge, sizeAt, viewAt, type StopResult } from "./engine.ts";
import { manifest } from "./manifest.ts";
import { computeMetrics, stopMarks, type RoundRecord } from "./metrics.ts";
import { MOVEMENT_TYPES, mirrored, positionAt, type Field } from "./motion.ts";
import { planRound, type RoundSpec } from "./rounds.ts";
import { strings } from "./strings.ts";

export { manifest };

const HUD_SPACE = 92;
const LEAD_IN_MS = 450;
const BUTTON = 124;
const BUTTON_GAP = 16;
const MASK = 48;
const TEX = 384;
/** The picture fills this share of its texture; the rest is room for the contour line around it. */
const INNER = 0.8;
/** The contour line: this share of the picture's size, never under LINE_MIN_PX on screen, with a thin light edge. */
const LINE = 0.04;
const LINE_MIN_PX = 6;
const EDGE = 0.012;

interface Look {
  sky: [string, string];
  pattern: string;
  cue: string;
  ink: string;
  good: string;
  off: string;
}

/** The contour line, by the hemisphere the step runs as: a strong warm tone for left, a strong cold one for right. */
const CONTOUR: Record<"warm" | "cold" | "mono", { line: string; edge: string }> = {
  warm: { line: "#D8362B", edge: "#FFF7EC" },
  cold: { line: "#2F55D4", edge: "#F0F7FF" },
  mono: { line: "#141414", edge: "#FFFFFF" },
};

const LOOKS: Record<"warm" | "cold" | "mono", Look> = {
  warm: { sky: ["#FFF3DC", "#FFC98A"], pattern: "#FFB25E", cue: "#FF5E7E", ink: "#4A1F0E", good: "#2FB36B", off: "#E08A1E" },
  cold: { sky: ["#E2F6FF", "#9FD8F5"], pattern: "#6EC3EE", cue: "#7B61FF", ink: "#0E2240", good: "#18A999", off: "#E08A1E" },
  mono: { sky: ["#F4F4F4", "#D6D6D6"], pattern: "#9A9A9A", cue: "#111111", ink: "#111111", good: "#111111", off: "#555555" },
};

interface Art {
  /** The picture, with room around it for the line. */
  canvas: HTMLCanvasElement;
  colour: Texture;
  /** Contour textures by line thickness (in texture px), made when first needed. */
  contours: Map<number, Texture>;
  /** The picture's shape on a MASK × MASK grid, for measuring coverage. */
  mask: Uint8Array;
}

interface Timer {
  left: number;
  fn: () => void;
}

type Phase = "idle" | "lead" | "moving" | "frozen";

class ComingCloser implements GameModule {
  private ctx!: InitContext;
  private app!: Application;
  private look!: Look;
  private rng!: () => number;
  private level = 1;
  private sinceChange: boolean[] = [];
  private maxClears = 0;
  private textured = false;
  private movementOverride: number | null = null;
  private bag!: PictureBag;
  private art = new Map<string, Art>();
  private bg = new Graphics();
  private layer = new Container();
  private outline: Sprite | null = null;
  private mover: Sprite | null = null;
  private shadow = new Graphics();
  private ring = new Graphics();
  private contour = CONTOUR.cold;
  private spec: RoundSpec | null = null;
  private phase: Phase = "idle";
  private roundStart = 0;
  private strays = 0;
  private clock = 0;
  private paused = false;
  private ended = false;
  private practicing = false;
  private onRoundDone: (() => void) | null = null;
  private timers: Timer[] = [];
  private records: RoundRecord[] = [];
  private levelRows: RoundRecord[] = [];
  private levelStart = 0;
  private roundNo = 0;
  private score = 0;
  private startBtn!: HTMLButtonElement;
  private stopBtn!: HTMLButtonElement;
  private msg!: HTMLDivElement;

  async init(ctx: InitContext): Promise<void> {
    this.ctx = ctx;
    const p = ctx.params;
    this.level = typeof p.start_level === "number" ? clamp(p.start_level, 1, MAX_LEVEL) : startLevel(p.difficulty);
    if (typeof p.max_level === "number") this.level = Math.min(this.level, p.max_level);

    this.textured = p["coming_closer.background"] === "textured";
    const temp = p["coming_closer.bg_temperature"];
    this.look = ctx.monochrome ? LOOKS.mono : LOOKS[temp === "warm" || temp === "cold" ? temp : ctx.palette];
    // The line follows the hemisphere, whatever the background was set to.
    this.contour = ctx.monochrome ? CONTOUR.mono : CONTOUR[ctx.palette];
    // As In My Skin: "out and back the same way" (continuous-continuous, intervals-intervals) is not offered, because
    // its return breaks the eye-movement rule (product owner, 2026-11-27). A step saved with one plays the one-word type.
    const SAME_WAY_BACK: Record<number, number> = { 2: 0, 5: 1 };
    const move = MOVEMENT_TYPES.indexOf(p["coming_closer.movement_type"] as (typeof MOVEMENT_TYPES)[number]);
    this.movementOverride = move >= 0 ? (SAME_WAY_BACK[move] ?? move) : null;
    const cat = p["coming_closer.category"];
    const category = (CATEGORIES as readonly string[]).includes(cat as string) ? (cat as Category) : null;

    this.rng = mulberry32(Math.floor(ctx.rng() * 2 ** 31));
    const pool = poolFor(p.hemisphere === "left" ? "left" : "right", p.lang, category);

    this.app = new Application();
    await this.app.init({ resizeTo: ctx.mount, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: Math.min(2, window.devicePixelRatio || 1) });
    this.app.canvas.setAttribute("aria-hidden", "true");
    ctx.mount.appendChild(this.app.canvas);
    this.app.stage.addChild(this.bg, this.layer);

    this.buildDom();
    await Promise.all(pool.map((pic) => this.loadPicture(pic)));
    // A picture that failed to load is left out, never shown as a blank.
    const usable = pool.filter((pic) => this.art.has(pic.id));
    this.bag = new PictureBag(usable.length ? usable : pool, this.rng);

    this.app.renderer.on("resize", () => this.drawBackground());
    this.app.ticker.add((tk: Ticker) => this.tick(tk));
    this.drawBackground();

    window.addEventListener("keydown", this.onKey);
    ctx.pad.onPress(this.onPad);
    ctx.mount.addEventListener("pointerdown", this.onPointer);
    ctx.session.onEnd(() => this.stopAll());
  }

  async startPractice(): Promise<{ trials: number }> {
    this.practicing = true;
    this.stopBtn.hidden = false;
    for (let i = 0; i < 2 && !this.ended; i++) {
      await new Promise<void>((resolve) => {
        this.onRoundDone = resolve;
        this.playRound();
      });
    }
    this.practicing = false;
    this.stopBtn.hidden = true;
    return { trials: 2 };
  }

  start(): void {
    this.startBtn.hidden = false;
    this.startBtn.focus();
  }

  pause(_reason: PauseReason): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  end(status: SessionStatus, _reason: EndReason): Record<string, number | string | object> {
    this.stopAll();
    this.flushLevel(status === "completed" ? "cleared" : "timeout");
    return { ...computeMetrics(this.records), stops: stopMarks(this.records), score: this.score } as Record<string, number | string | object>;
  }

  destroy(): void {
    window.removeEventListener("keydown", this.onKey);
    this.ctx?.mount.removeEventListener("pointerdown", this.onPointer);
    for (const a of this.art.values()) {
      a.colour.destroy(true);
      for (const c of a.contours.values()) c.destroy(true);
    }
    this.app?.destroy(true, { children: true });
  }

  // ---------------------------------------------------------------- flow

  private begin = () => {
    if (this.ended || this.startBtn.hidden) return;
    this.startBtn.hidden = true;
    this.stopBtn.hidden = false;
    this.ctx.session.qualifyingInteraction();
    this.levelStart = this.clock;
    this.playRound();
  };

  private field(): Field {
    const { width: w, height: h } = this.app.screen;
    return { x: 0, y: HUD_SPACE, w, h: Math.max(120, h - HUD_SPACE) };
  }

  private buttonCentre() {
    const { width: w, height: h } = this.app.screen;
    const r = BUTTON / 2;
    const left = this.ctx.params.hemisphere === "right";
    return { x: left ? BUTTON_GAP + r : w - BUTTON_GAP - r, y: h - BUTTON_GAP - r, r };
  }

  private playRound() {
    if (this.ended) return;
    this.clearRound();
    const region = this.ctx.params.region;
    const picture = this.bag.next();
    const spec = planRound({
      level: this.practicing ? 1 : this.level,
      picture,
      field: this.field(),
      rng: this.rng,
      motion: region?.motion,
      hemisphere: this.ctx.params.hemisphere === "left" ? "left" : "right",
      targetLocations: region?.target_locations,
      rotation: region?.rotation,
      movementType: this.practicing ? 0 : this.movementOverride,
      speedScale: this.ctx.params.speed_scale,
      noRotation: this.practicing,
      reducedMotion: this.ctx.reducedMotion,
      avoid: this.buttonCentre(),
    });
    this.spec = spec;
    this.strays = 0;

    const art = this.art.get(picture.id);
    if (art) {
      // The sprite is the whole texture; the picture fills INNER of it, so the picture itself is `spec.size` long.
      const box = spec.size / INNER;
      this.outline = this.sprite(this.contourFor(art, spec.size), box);
      this.outline.position.set(spec.centre.x, spec.centre.y);
      this.outline.alpha = 0;
      this.mover = this.sprite(art.colour, box);
      this.mover.visible = false;
      // Far away the picture is behind the line; `place` lifts it in front once it has come through.
      this.layer.addChild(this.shadow, this.mover, this.outline, this.ring);
    }
    this.shadow.clear();
    this.ring.clear();
    this.face(false);
    this.phase = "lead";
    this.roundStart = this.clock + LEAD_IN_MS;
    this.stopBtn.disabled = true;
  }

  private sprite(tex: Texture, size: number): Sprite {
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    s.width = size;
    s.height = size;
    return s;
  }

  /** The contour of a picture for a contour of `size` px on screen: the line is LINE of the size, never under LINE_MIN_PX. */
  private contourFor(art: Art, size: number): Texture {
    const onScreen = Math.max(LINE * size, LINE_MIN_PX);
    // In texture px, in whole steps so a few textures serve every size; capped by the room left around the picture.
    const t = clamp(Math.round((onScreen / size) * TEX * INNER), 4, Math.floor((TEX * (1 - INNER)) / 2) - 4);
    let tex = art.contours.get(t);
    if (!tex) {
      tex = Texture.from(traceContour(art.canvas, t, Math.max(2, Math.round(EDGE * TEX)), this.contour.line, this.contour.edge));
      art.contours.set(t, tex);
    }
    return tex;
  }

  /** Puts the picture where it is at a depth: size, drift, turn, haze, and in front of the line once it is through. */
  private place(depth: number, visible: boolean) {
    const spec = this.spec;
    const m = this.mover;
    if (!spec || !m) return;
    const s = sizeAt(depth);
    const box = (spec.size / INNER) * s;
    const flip = m.scale.x < 0 ? -1 : 1;
    m.width = box;
    m.height = box;
    m.scale.x = Math.abs(m.scale.x) * flip;
    const at = positionAt(spec.centre, spec.direction, spec.drift, s);
    m.position.set(at.x, at.y);
    m.rotation = angleAt(spec.plan, depth);
    // Hazy while far, clear by the time it nears the line; fading as it passes the viewer.
    const haze = this.ctx.reducedMotion ? 1 : clamp(0.7 + ((s - 0.3) / 0.55) * 0.3, 0.7, 1);
    const pass = clamp((END_SIZE - s) / (END_SIZE - 1.3), 0, 1);
    m.alpha = haze * pass;
    m.visible = visible;
    const front = s > 1;
    const li = this.layer.getChildIndex(m);
    const oi = this.outline ? this.layer.getChildIndex(this.outline) : -1;
    if (oi >= 0 && front !== li > oi) this.layer.swapChildren(m, this.outline!);
    this.shadow.clear();
    if (visible && !this.ctx.reducedMotion) {
      const w = spec.size * s;
      this.shadow.ellipse(at.x, at.y + w * 0.5, w * 0.3, w * 0.045).fill({ color: 0x000000, alpha: 0.16 * pass * clamp(s, 0.3, 1) });
    }
  }

  /** Turns the picture and its contour to face the way the pass drifts. */
  private face(reverse: boolean) {
    const spec = this.spec;
    if (!spec) return;
    const flip = mirrored(spec.picture.faces, spec.direction, reverse) ? -1 : 1;
    for (const s of [this.outline, this.mover]) if (s) s.scale.x = Math.abs(s.scale.x) * flip;
  }

  private stop = () => {
    if (this.ended || this.paused || this.phase !== "moving" || !this.spec) return;
    this.finish(judge(this.spec.plan, this.clock - this.roundStart));
  };

  private finish(result: StopResult) {
    const spec = this.spec!;
    this.phase = "frozen";
    this.stopBtn.disabled = true;

    let covered: number | null = null;
    if (result.depth !== null && result.size !== null && this.mover) {
      this.place(result.depth, true);
      this.mover.alpha = 1;
      const at = positionAt(spec.centre, spec.direction, spec.drift, result.size);
      const flipped = this.mover.scale.x < 0 ? -1 : 1;
      const art = this.art.get(spec.picture.id);
      // The mask covers the whole texture, so offsets are in texture lengths.
      const box = spec.size / INNER;
      if (art) covered = coverage(art.mask, MASK, result.size, ((at.x - spec.centre.x) / box) * flipped, (at.y - spec.centre.y) / box);
    } else if (this.mover) {
      this.mover.visible = false;
      this.shadow.clear();
    }

    const good = result.cls === "on_time";
    this.ring
      .clear()
      .circle(spec.centre.x, spec.centre.y, spec.size * 0.74)
      .stroke({ color: good ? this.look.good : this.look.off, width: 8, alpha: 0.9 });
    this.say(this.ctx.t(result.cls), FREEZE_MS);

    if (this.practicing) {
      this.after(FREEZE_MS, () => {
        this.clearRound();
        const done = this.onRoundDone;
        this.onRoundDone = null;
        done?.();
      });
      return;
    }

    const last = spec.plan.legs[spec.plan.legs.length - 1]!;
    const record: RoundRecord = {
      level: spec.level,
      picture: spec.picture.id,
      category: spec.picture.category,
      direction: spec.direction,
      movementType: spec.movementType,
      rotation: spec.rotation,
      cls: result.cls,
      pass: result.pass,
      kind: result.kind ?? last.kind,
      way: result.way ?? (last.reverse ? "retreat" : "approach"),
      errorMs: result.errorMs === null ? null : Math.round(result.errorMs),
      size: result.size === null ? null : Math.round(result.size * 1000) / 1000,
      stepsOff: result.stepsOff,
      coverage: covered === null ? null : Math.round(covered * 1000) / 1000,
      strayTaps: this.strays,
    };
    this.roundNo += 1;
    this.records.push(record);
    this.levelRows.push(record);
    if (good) this.score += 10;

    const cx = this.app.screen.width / 2;
    const outcome: TrialOutcome = good ? "correct" : result.cls === "no_stop" ? "omission" : "error";
    this.ctx.session.trial({
      trialId: String(this.roundNo),
      level: spec.level,
      stimulusOnMs: Math.round(this.roundStart),
      // Anticipation, not reaction: a response time would mislead, so none is reported.
      responseMs: null,
      outcome,
      target: { x: Math.round(spec.centre.x), y: Math.round(spec.centre.y), hemifield: Math.abs(spec.centre.x - cx) < 1 ? "C" : spec.centre.x < cx ? "L" : "R" },
      tags: { picture: record.picture, category: record.category, direction: record.direction, movement: MOVEMENT_TYPES[record.movementType] ?? "continuous", rotation: record.rotation, stop: record.cls, pass: record.pass ?? 0, way: record.way },
    });
    if (!good) this.ctx.session.lifeLossEvent(result.cls === "early" ? "stopped_early" : result.cls === "late" ? "stopped_late" : "no_stop");

    this.sinceChange.push(good);
    const next = Math.min(nextLevel(this.level, this.sinceChange), typeof this.ctx.params.max_level === "number" ? this.ctx.params.max_level : MAX_LEVEL);
    if (this.level === MAX_LEVEL && good) this.maxClears += 1;
    if (next !== this.level) {
      this.flushLevel(next > this.level ? "cleared" : "failed");
      this.level = next;
      this.sinceChange = [];
    }
    if (this.maxClears >= 2) {
      this.ctx.session.contentExhausted("max_level");
      return;
    }
    this.after(FREEZE_MS, () => this.playRound());
  }

  private flushLevel(outcome: LevelHistoryRow["outcome"]) {
    if (!this.levelRows.length) return;
    const rows = this.levelRows;
    const correct = rows.filter((r) => r.cls === "on_time").length;
    this.ctx.session.levelComplete({
      level: rows[0]!.level,
      durationMs: Math.round(this.clock - this.levelStart),
      scoreDelta: correct * 10,
      trials: rows.length,
      correct,
      errors: rows.length - correct,
      livesLost: rows.length - correct,
      outcome,
      detail: { rounds: rows },
    });
    this.levelRows = [];
    this.levelStart = this.clock;
  }

  private clearRound() {
    this.outline?.destroy();
    this.mover?.destroy();
    this.outline = null;
    this.mover = null;
    this.shadow.clear();
    this.ring.clear();
    this.spec = null;
    this.phase = "idle";
  }

  private stopAll() {
    this.ended = true;
    this.startBtn.hidden = true;
    this.stopBtn.hidden = true;
    this.clearRound();
  }

  /**
   * A controller stops with the thumb of the side the Stop button is on, so that the hand that works stays the one
   * the step asks for: the arrows or the stick on the left, a round button on the right (ADR 0075). A starts.
   */
  private onPad = (b: PadButton) => {
    if (!this.startBtn.hidden) {
      if (b === "a") this.begin();
    } else if ((this.ctx.params.hemisphere === "right" ? LEFT_THUMB : RIGHT_THUMB).has(b)) this.stop();
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.repeat || (e.key !== " " && e.key !== "Enter")) return;
    e.preventDefault();
    if (!this.startBtn.hidden) this.begin();
    else this.stop();
  };

  /** Taps that miss the Stop button are counted, so poor aiming is not mistaken for poor timing. */
  private onPointer = (e: PointerEvent) => {
    if (this.phase !== "moving" || this.paused) return;
    if (e.target instanceof Node && this.stopBtn.contains(e.target)) return;
    this.strays += 1;
  };

  // ---------------------------------------------------------------- ticker

  /**
   * One frame. Pixi's ticker does not ask for another frame after a callback throws, so a single failure here would
   * freeze the game for good; it is reported and the next frame carries on.
   */
  private tick(tk: Ticker) {
    try {
      this.frame(tk);
    } catch (err) {
      console.error("coming-closer: frame failed", err);
    }
  }

  private frame(tk: Ticker) {
    if (this.paused || this.ended) return;
    const dt = tk.deltaMS;
    this.clock += dt;

    const spec = this.spec;
    if (spec && this.phase === "lead") {
      if (this.outline) this.outline.alpha = clamp(1 - (this.roundStart - this.clock) / LEAD_IN_MS, 0, 1);
      if (this.clock >= this.roundStart) {
        this.phase = "moving";
        this.stopBtn.disabled = false;
        if (this.outline) this.outline.alpha = 1;
      }
    }
    if (spec && this.phase === "moving") {
      const view = viewAt(spec.plan, this.clock - this.roundStart);
      if (!view) this.finish(judge(spec.plan, this.clock - this.roundStart));
      else if (this.mover) {
        this.face(view.reverse);
        this.place(view.depth, view.visible);
      }
    }

    const due = this.timers.filter((t) => (t.left -= dt) <= 0);
    this.timers = this.timers.filter((t) => t.left > 0);
    for (const t of due) t.fn();
  }

  private after(ms: number, fn: () => void) {
    this.timers.push({ left: ms, fn });
  }

  // ---------------------------------------------------------------- drawing

  private drawBackground() {
    const { width: w, height: h } = this.app.screen;
    const L = this.look;
    this.bg.clear();
    const grad = new FillGradient({ type: "linear", start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, colorStops: [{ offset: 0, color: L.sky[0] }, { offset: 1, color: L.sky[1] }] });
    this.bg.rect(0, 0, w, h).fill(grad);
    if (this.textured) {
      for (let y = 24; y < h; y += 48) {
        for (let x = (y / 48) % 2 ? 24 : 48; x < w; x += 48) this.bg.circle(x, y, 5).fill({ color: L.pattern, alpha: 0.25 });
      }
    }
  }

  /** Loads one picture into a texture with room around it for the line, and takes its shape mask from the same pixels. */
  private loadPicture(pic: Picture): Promise<void> {
    const src = pictureFileUrl(pic) ?? svgUrl(pictureSvg(pic));
    if (!src) return Promise.resolve();
    const mono = this.ctx.monochrome;
    return new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = TEX;
          const c = canvas.getContext("2d", { willReadFrequently: true })!;
          const pad = (TEX * (1 - INNER)) / 2;
          c.drawImage(img, pad, pad, TEX * INNER, TEX * INNER);
          const data = c.getImageData(0, 0, TEX, TEX);
          const mask = new Uint8Array(MASK * MASK);
          const cell = TEX / MASK;
          for (let i = 0; i < data.data.length; i += 4) {
            if (mono) {
              // Black and white: greys only (ADR 0009).
              const lum = Math.round(0.3 * data.data[i]! + 0.59 * data.data[i + 1]! + 0.11 * data.data[i + 2]!);
              data.data[i] = data.data[i + 1] = data.data[i + 2] = lum;
            }
            if (data.data[i + 3]! > 48) {
              const px = (i / 4) % TEX;
              const py = Math.floor(i / 4 / TEX);
              mask[Math.floor(py / cell) * MASK + Math.floor(px / cell)] = 1;
            }
          }
          if (mono) c.putImageData(data, 0, 0);
          this.art.set(pic.id, { canvas, colour: Texture.from(canvas), contours: new Map(), mask });
        } catch {
          // Leave the picture out.
        }
        resolve();
      };
      img.onerror = () => resolve();
      img.src = src;
    });
  }

  private buildDom() {
    const font = `ui-rounded,"SF Pro Rounded","Rubik","Nunito",system-ui,sans-serif`;
    const L = this.look;
    // Physical side, on purpose: the opposite of the hemisphere, and not mirrored in RTL.
    const side = this.ctx.params.hemisphere === "right" ? "left" : "right";

    const style = document.createElement("style");
    style.textContent = `
      .cc-start{position:absolute;inset-block-start:50%;inset-inline-start:50%;transform:translate(-50%,-50%);padding:22px 44px;border-radius:999px;border:0;background:${L.cue};color:#FFFFFF;font:800 30px ${font};box-shadow:0 10px 0 rgb(0 0 0 / .18),0 18px 36px rgb(0 0 0 / .18);cursor:pointer;z-index:20}
      .cc-start:focus-visible,.cc-stop:focus-visible{outline:4px solid ${L.ink};outline-offset:4px}
      .cc-start[hidden],.cc-stop[hidden]{display:none}
      .cc-stop{position:absolute;bottom:${BUTTON_GAP}px;${side}:${BUTTON_GAP}px;width:${BUTTON}px;height:${BUTTON}px;border:0;border-radius:50%;background:${this.ctx.monochrome ? "#222222" : "#E5372E"};color:#FFFFFF;font:800 22px ${font};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;box-shadow:0 8px 0 rgb(0 0 0 / .22),0 14px 28px rgb(0 0 0 / .2);cursor:pointer;z-index:10;touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none;transition:transform .06s,opacity .15s}
      .cc-stop:active:not(:disabled){transform:translateY(5px);box-shadow:0 3px 0 rgb(0 0 0 / .22)}
      .cc-stop:disabled{opacity:.45;cursor:default}
      .cc-stop svg{width:44px;height:44px}
      .cc-pad{display:none;position:absolute;top:-14px;${side}:-6px;width:44px;height:44px;border-radius:50%;background:#FFFFFF;color:#1B1B1B;align-items:center;justify-content:center;font:800 24px ${font};box-shadow:0 2px 6px rgb(0 0 0 / .35)}
      [data-pad] .cc-pad{display:flex}
      .cc-pad svg{width:28px;height:28px}
      .cc-msg{position:absolute;inset-inline:0;inset-block-start:${HUD_SPACE + 8}px;display:flex;justify-content:center;pointer-events:none;font-family:${font};z-index:15}
      .cc-say{padding:10px 24px;border-radius:999px;background:${L.ink};color:#FFFFFF;font-size:24px;font-weight:700}
    `;
    this.ctx.mount.appendChild(style);

    this.startBtn = document.createElement("button");
    this.startBtn.type = "button";
    this.startBtn.className = "cc-start";
    this.startBtn.textContent = this.ctx.t("start");
    this.startBtn.hidden = true;
    this.startBtn.addEventListener("click", this.begin);
    this.ctx.mount.appendChild(this.startBtn);

    this.stopBtn = document.createElement("button");
    this.stopBtn.type = "button";
    this.stopBtn.className = "cc-stop";
    this.stopBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.3 2h7.4L22 8.3v7.4L15.7 22H8.3L2 15.7V8.3z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><rect x="7" y="10.5" width="10" height="3" rx="1" fill="#fff"/></svg>`;
    const label = document.createElement("span");
    label.textContent = this.ctx.t("stop");
    this.stopBtn.appendChild(label);
    // Shown while a controller is connected: which part of it stops the picture.
    const pad = document.createElement("span");
    pad.className = "cc-pad";
    pad.setAttribute("aria-hidden", "true");
    if (side === "left") pad.innerHTML = `<svg viewBox="0 0 24 24"><path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" fill="currentColor"/></svg>`;
    else pad.textContent = "A";
    this.stopBtn.appendChild(pad);
    this.stopBtn.hidden = true;
    this.stopBtn.disabled = true;
    this.stopBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.stop();
    });
    this.ctx.mount.appendChild(this.stopBtn);

    this.msg = document.createElement("div");
    this.msg.className = "cc-msg";
    this.msg.setAttribute("aria-live", "polite");
    this.ctx.mount.appendChild(this.msg);
  }

  private say(text: string, ms: number) {
    this.msg.innerHTML = "";
    const el = document.createElement("div");
    el.className = "cc-say";
    el.textContent = text;
    this.msg.appendChild(el);
    this.after(ms, () => {
      if (el.parentElement === this.msg) el.remove();
    });
  }
}

// ---------------------------------------------------------------- helpers

/**
 * The contour of a picture: a line of `t` px hugging the outside of its shape, with a thin edge of `edge` px in a
 * contrasting tone so it reads on any background, and nothing inside. Made by stamping the picture's silhouette
 * around a circle (which widens it by the radius) and then cutting the picture's own shape out of the middle.
 */
function traceContour(picture: HTMLCanvasElement, t: number, edge: number, line: string, edgeColour: string): HTMLCanvasElement {
  const n = picture.width;
  const widened = (radius: number, colour: string) => {
    const cv = document.createElement("canvas");
    cv.width = cv.height = n;
    const c = cv.getContext("2d")!;
    const stamps = 28;
    for (let i = 0; i < stamps; i++) {
      const a = (i / stamps) * Math.PI * 2;
      c.drawImage(picture, Math.cos(a) * radius, Math.sin(a) * radius);
    }
    c.drawImage(picture, 0, 0);
    c.globalCompositeOperation = "source-in";
    c.fillStyle = colour;
    c.fillRect(0, 0, n, n);
    return cv;
  };
  const out = document.createElement("canvas");
  out.width = out.height = n;
  const o = out.getContext("2d")!;
  o.drawImage(widened(t + edge, edgeColour), 0, 0);
  o.drawImage(widened(t, line), 0, 0);
  // A hairline of the edge tone on the inside too, then the inside is cut away.
  o.globalCompositeOperation = "destination-out";
  o.drawImage(picture, 0, 0);
  o.drawImage(picture, 0, 0);
  return out;
}

function svgUrl(svg: string | null | undefined): string | null {
  // An explicit size: some browsers will not draw an SVG image that has none.
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace("<svg ", `<svg width="${TEX}" height="${TEX}" `))}` : null;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const comingCloser: GameDefinition = { manifest, create: () => new ComingCloser(), strings };
export default comingCloser;

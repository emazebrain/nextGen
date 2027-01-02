/**
 * Down They Go (spec 2026-12-08) on the eMazeBrain Game SDK.
 *
 * Two reference pictures sit in the two corners at the far end of the travel. Pictures cross a lane through the
 * middle and the child swipes each one toward the reference it matches, or flicks it away along the lane when it
 * matches neither. Anything dealt with wrongly, or not at all, lands on a pile; three on the pile are reported as
 * `pile_full` and the pile clears.
 *
 * The pure modules decide everything (engine.ts: what a swipe does and the pile; plan.ts: references and the stream
 * of pictures; layout.ts: where things are). This file draws and listens. Session Rules, in the runtime, owns the
 * session clock, the timer (ADR 0008) and lives; the game only reports trials and `pile_full`.
 *
 * Pictures come from the shared game objects, by the hemisphere the step runs as (ADR 0040), with colour variants
 * where they read (ADR 0041).
 */
import "pixi.js/unsafe-eval";
import { Application, Container, FillGradient, Graphics, Sprite, Texture, type Ticker } from "pixi.js";
import type { EndReason, GameDefinition, GameModule, InitContext, LevelHistoryRow, PauseReason, SessionStatus } from "@emb/game-sdk";
import { type PadButton } from "@emb/game-sdk/pad";
import { CATEGORIES, MIN_COLOURFULNESS, canRecolour, colourfulness, pictureFileUrl, pictureSvg, poolFor, shiftHue, type Category, type Picture } from "@emb/game-sdk/objects";
import { MAX_LEVEL, SET_SIZE, clamp, startLevel } from "./config.ts";
import { Sorter, progressAt, type Action, type Item, type SorterEvent } from "./engine.ts";
import { actionFor, layoutFor, pileSlot, positionAt, sides, vertical, type Field, type Layout, type Point } from "./layout.ts";
import { manifest } from "./manifest.ts";
import { computeMetrics, slipCounts, type ItemRecord } from "./metrics.ts";
import { MOVEMENT_TYPES, Planner } from "./plan.ts";
import { strings } from "./strings.ts";

export { manifest };

const HUD_SPACE = 92;
const TEX = 256;
/** A drag this long, in px, is a swipe. */
const SWIPE_PX = 28;
const PRACTICE_PICTURES = 6;
const FLY_MS = 240;

interface Look {
  sky: [string, string];
  pattern: string;
  cue: string;
  ink: string;
  lane: string;
  good: string;
  off: string;
}

const LOOKS: Record<"warm" | "cold" | "mono", Look> = {
  warm: { sky: ["#FFF3DC", "#FFC98A"], pattern: "#FFB25E", cue: "#FF5E7E", ink: "#4A1F0E", lane: "#FFFFFF", good: "#2FB36B", off: "#D8362B" },
  cold: { sky: ["#E2F6FF", "#9FD8F5"], pattern: "#6EC3EE", cue: "#7B61FF", ink: "#0E2240", lane: "#FFFFFF", good: "#18A999", off: "#D8362B" },
  mono: { sky: ["#F4F4F4", "#D6D6D6"], pattern: "#9A9A9A", cue: "#111111", ink: "#111111", lane: "#FFFFFF", good: "#111111", off: "#555555" },
};

interface Art {
  canvas: HTMLCanvasElement;
  base: Texture;
  /** Whether it can be shown in another colour: a recolourable category, colourful enough, and not black and white. */
  vary: boolean;
  hues: Map<number, Texture>;
}

interface Fly {
  sprite: Sprite;
  from: Point;
  to: Point;
  fromSize: number;
  toSize: number;
  left: number;
  ms: number;
  fade: boolean;
  then?: () => void;
}

interface Timer {
  left: number;
  fn: () => void;
}

class DownTheyGo implements GameModule {
  private ctx!: InitContext;
  private app!: Application;
  private look!: Look;
  private rng!: () => number;
  private textured = false;
  private art = new Map<string, Art>();
  private planner!: Planner;
  private sorter: Sorter | null = null;
  private layout!: Layout;
  private bg = new Graphics();
  private laneG = new Graphics();
  private leadRing = new Graphics();
  private pileRing = new Graphics();
  private refs = new Container();
  private layer = new Container();
  private refA: Container | null = null;
  private refB: Container | null = null;
  private sprites = new Map<number, Sprite>();
  private pile: Sprite[] = [];
  private flying: Fly[] = [];
  private timers: Timer[] = [];
  private inSet = 0;
  private clock = 0;
  private playStart = 0;
  private playing = false;
  private paused = false;
  private ended = false;
  private practicing = false;
  private practiceLeft = 0;
  private onPracticeDone: (() => void) | null = null;
  private records: ItemRecord[] = [];
  private levelRows: ItemRecord[] = [];
  private levelStart = 0;
  private levelPiles = 0;
  private piles = 0;
  private strays = 0;
  private score = 0;
  private trialNo = 0;
  private drag: { id: number; x: number; y: number; used: boolean } | null = null;
  private lastFlick: Point = { x: 0, y: 1 };
  private startBtn!: HTMLButtonElement;
  private msg!: HTMLDivElement;

  async init(ctx: InitContext): Promise<void> {
    this.ctx = ctx;
    const p = ctx.params;
    this.textured = p["down_they_go.background"] === "textured";
    const temp = p["down_they_go.bg_temperature"];
    this.look = ctx.monochrome ? LOOKS.mono : LOOKS[temp === "warm" || temp === "cold" ? temp : ctx.palette];
    const cat = p["down_they_go.category"];
    const category = (CATEGORIES as readonly string[]).includes(cat as string) ? (cat as Category) : null;
    const move = MOVEMENT_TYPES.indexOf(p["down_they_go.movement_type"] as (typeof MOVEMENT_TYPES)[number]);
    const hemisphere = p.hemisphere === "left" ? "left" : "right";

    this.rng = mulberry32(Math.floor(ctx.rng() * 2 ** 31));
    const pool = poolFor(hemisphere, p.lang, category);

    this.app = new Application();
    await this.app.init({ resizeTo: ctx.mount, backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: Math.min(2, window.devicePixelRatio || 1) });
    this.app.canvas.setAttribute("aria-hidden", "true");
    ctx.mount.appendChild(this.app.canvas);
    this.app.stage.addChild(this.bg, this.laneG, this.pileRing, this.refs, this.leadRing, this.layer);

    this.buildDom();
    await Promise.all(pool.map((pic) => this.loadPicture(pic)));
    // A picture that failed to load is left out, never shown as a blank.
    const usable = pool.filter((pic) => this.art.has(pic.id));
    this.planner = new Planner({
      pool: usable.length >= 2 ? usable : pool,
      canVary: (pic) => this.art.get(pic.id)?.vary ?? false,
      rng: this.rng,
      hemisphere,
      motion: p.region?.motion,
      targetLocations: p.region?.target_locations,
      rotation: p.region?.rotation,
      movementType: move >= 0 ? move : null,
      noMatch: p["down_they_go.no_match"] !== false,
      colourVariants: p["down_they_go.colour_variants"] !== false,
      speedScale: p.speed_scale,
    });

    this.app.renderer.on("resize", () => this.arrange());
    this.app.ticker.add((tk: Ticker) => this.tick(tk));
    this.arrange();

    window.addEventListener("keydown", this.onKey);
    ctx.pad.onPress(this.onPad);
    const m = ctx.mount;
    m.style.touchAction = "none";
    m.addEventListener("pointerdown", this.onDown);
    m.addEventListener("pointermove", this.onMove);
    m.addEventListener("pointerup", this.onUp);
    m.addEventListener("pointercancel", this.onUp);
    ctx.session.onEnd(() => this.stopAll());
  }

  async startPractice(): Promise<{ trials: number }> {
    this.practicing = true;
    this.practiceLeft = PRACTICE_PICTURES;
    this.sorter = new Sorter({ level: 1, practice: true, speedScale: this.ctx.params.speed_scale, next: (level, i) => this.planner.next(level, i, { matchesOnly: true }) });
    this.playing = true;
    await new Promise<void>((resolve) => (this.onPracticeDone = resolve));
    this.playing = false;
    this.practicing = false;
    this.clearLane();
    // The scored session starts with a fresh pair.
    this.planner.newSet();
    this.inSet = 0;
    this.arrange();
    return { trials: PRACTICE_PICTURES };
  }

  start(): void {
    this.startBtn.hidden = false;
    this.startBtn.focus();
  }

  pause(_reason: PauseReason): void {
    this.paused = true;
    this.drag = null;
  }

  resume(): void {
    this.paused = false;
  }

  end(status: SessionStatus, _reason: EndReason): Record<string, number | string | object> {
    this.stopAll();
    this.flushLevel(status === "completed" ? "cleared" : "timeout");
    const extra = { piles: this.piles, strayTaps: this.strays, activeMs: Math.max(0, this.clock - this.playStart) };
    return { ...computeMetrics(this.records, extra), slips: slipCounts(this.records), score: this.score } as Record<string, number | string | object>;
  }

  destroy(): void {
    window.removeEventListener("keydown", this.onKey);
    const m = this.ctx?.mount;
    m?.removeEventListener("pointerdown", this.onDown);
    m?.removeEventListener("pointermove", this.onMove);
    m?.removeEventListener("pointerup", this.onUp);
    m?.removeEventListener("pointercancel", this.onUp);
    for (const a of this.art.values()) {
      a.base.destroy(true);
      for (const t of a.hues.values()) t.destroy(true);
    }
    this.app?.destroy(true, { children: true });
  }

  // ---------------------------------------------------------------- flow

  private begin = () => {
    if (this.ended || this.startBtn.hidden) return;
    this.startBtn.hidden = true;
    this.ctx.session.qualifyingInteraction();
    const p = this.ctx.params;
    let level = typeof p.start_level === "number" ? clamp(p.start_level, 1, MAX_LEVEL) : startLevel(p.difficulty);
    const maxLevel = typeof p.max_level === "number" ? p.max_level : MAX_LEVEL;
    level = Math.min(level, maxLevel);
    this.sorter = new Sorter({ level, maxLevel, speedScale: p.speed_scale, next: (lv, i) => this.planner.next(lv, i) });
    this.inSet = 0;
    this.playStart = this.clock;
    this.levelStart = this.clock;
    this.playing = true;
  };

  private field(): Field {
    const { width: w, height: h } = this.app.screen;
    return { x: 0, y: HUD_SPACE, w, h: Math.max(160, h - HUD_SPACE) };
  }

  /** The child swiped (or pressed an arrow key) in a direction. */
  private act(dx: number, dy: number) {
    if (!this.playing || this.paused || this.ended || !this.sorter) return;
    const action = actionFor(this.planner.current.travel, dx, dy);
    if (!action) return;
    if (action === "flick") {
      const n = Math.hypot(dx, dy) || 1;
      this.lastFlick = { x: dx / n, y: dy / n };
    }
    this.handle(this.sorter.swipe(this.clock, action));
  }

  private handle(events: SorterEvent[]) {
    for (const e of events) {
      if (e.type === "spawn") this.onSpawn(e.item);
      else if (e.type === "resolved") this.onResolved(e);
      else if (e.type === "pile") this.onPile(e.full);
      else if (e.type === "level") {
        this.flushLevel(e.to > e.from ? "cleared" : "failed");
      }
    }
  }

  private onSpawn(item: Item) {
    this.inSet += 1;
    const tex = this.textureFor(item.picture, item.hue);
    if (!tex) return;
    const s = this.sprite(tex, this.layout.item);
    const at = positionAt(this.layout, 0);
    s.position.set(at.x, at.y);
    this.sprites.set(item.id, s);
    this.layer.addChild(s);
  }

  private onResolved(e: Extract<SorterEvent, { type: "resolved" }>) {
    const { item } = e;
    const set = this.planner.current;
    const sprite = this.sprites.get(item.id);
    this.sprites.delete(item.id);

    if (sprite) {
      sprite.rotation = 0;
      const from = { x: sprite.position.x, y: sprite.position.y };
      if (e.correct && (e.action === "a" || e.action === "b")) {
        // Home to its reference.
        const to = e.action === "a" ? this.layout.a : this.layout.b;
        this.fly(sprite, from, to, this.layout.item, this.layout.ref * 0.5, FLY_MS, true, () => this.pulse(e.action === "a" ? this.refA : this.refB));
      } else if (e.correct) {
        // Flicked away, the way it was flicked.
        const far = Math.max(this.app.screen.width, this.app.screen.height);
        this.fly(sprite, from, { x: from.x + this.lastFlick.x * far * 0.6, y: from.y + this.lastFlick.y * far * 0.6 }, this.layout.item, this.layout.item * 0.7, FLY_MS * 1.4, true);
      } else if (this.practicing) {
        this.fly(sprite, from, from, this.layout.item, this.layout.item * 0.6, FLY_MS, true);
      } else {
        // Onto the pile.
        const slot = pileSlot(this.layout, set.travel, this.pile.length);
        this.pile.push(sprite);
        sprite.tint = this.ctx.monochrome ? 0x9a9a9a : 0xd9d9d9;
        this.fly(sprite, from, slot, this.layout.item, this.layout.pile, FLY_MS, false);
      }
    }

    if (this.practicing) {
      this.practiceLeft -= 1;
      if (this.practiceLeft <= 0) {
        this.sorter!.hold = true;
        this.after(FLY_MS + 120, () => {
          const done = this.onPracticeDone;
          this.onPracticeDone = null;
          done?.();
        });
      }
      return;
    }

    const where = item.kind === "a" ? sides(set.travel).a : item.kind === "b" ? sides(set.travel).b : null;
    const record: ItemRecord = {
      level: item.level,
      picture: item.picture,
      category: item.category,
      kind: item.kind,
      where,
      action: e.action,
      correct: e.correct,
      slip: e.slip,
      rtMs: e.rtMs,
      at: Math.round(e.at * 1000) / 1000,
      travel: set.travel,
      stepped: item.steps > 0,
      rotated: item.spin !== 0,
    };
    this.records.push(record);
    this.levelRows.push(record);
    if (e.correct) this.score += 10;
    this.trialNo += 1;
    const ref = item.kind === "a" ? this.layout.a : item.kind === "b" ? this.layout.b : this.layout.end;
    const cx = this.app.screen.width / 2;
    this.ctx.session.trial({
      trialId: String(this.trialNo),
      level: item.level,
      stimulusOnMs: Math.round(item.spawnAt),
      responseMs: e.rtMs,
      outcome: e.correct ? "correct" : e.action === null ? "omission" : "error",
      target: { x: Math.round(ref.x), y: Math.round(ref.y), hemifield: Math.abs(ref.x - cx) < 1 ? "C" : ref.x < cx ? "L" : "R" },
      tags: { picture: item.picture, category: item.category, kind: item.kind, where: where ?? "none", did: e.action ?? "nothing", slip: e.slip ?? "none", travel: set.travel, moved: item.steps > 0 ? "intervals" : "continuous", rotated: item.spin !== 0 ? "yes" : "no" },
    });
  }

  private onPile(full: boolean) {
    if (!full) return;
    this.piles += 1;
    this.levelPiles += 1;
    this.ctx.session.lifeLossEvent("pile_full");
    this.say(this.ctx.t("pile_full"), 900);
    const gone = this.pile;
    this.pile = [];
    // A frame round the whole pile, so it is plain what filled up.
    const travel = this.planner.current.travel;
    const slots = Array.from({ length: gone.length }, (_, k) => pileSlot(this.layout, travel, k));
    const half = this.layout.pile * 0.6;
    const x0 = Math.min(...slots.map((q) => q.x)) - half;
    const y0 = Math.min(...slots.map((q) => q.y)) - half;
    const x1 = Math.max(...slots.map((q) => q.x)) + half;
    const y1 = Math.max(...slots.map((q) => q.y)) + half;
    this.pileRing
      .clear()
      .roundRect(x0, y0, x1 - x0, y1 - y0, half * 0.4)
      .stroke({ color: this.look.off, width: 6, alpha: 0.95 });
    this.after(520, () => {
      this.pileRing.clear();
      for (const s of gone) {
        this.flying = this.flying.filter((f) => f.sprite !== s);
        s.destroy();
      }
    });
  }

  private flushLevel(outcome: LevelHistoryRow["outcome"]) {
    if (!this.levelRows.length) return;
    const rows = this.levelRows;
    const correct = rows.filter((r) => r.correct).length;
    this.ctx.session.levelComplete({
      level: rows[0]!.level,
      durationMs: Math.round(this.clock - this.levelStart),
      scoreDelta: correct * 10,
      trials: rows.length,
      correct,
      errors: rows.length - correct,
      livesLost: this.levelPiles,
      outcome,
      detail: { pictures: rows },
    });
    this.levelRows = [];
    this.levelPiles = 0;
    this.levelStart = this.clock;
  }

  private clearLane() {
    for (const s of this.sprites.values()) s.destroy();
    this.sprites.clear();
    for (const f of this.flying) if (!this.pile.includes(f.sprite)) f.sprite.destroy();
    this.flying = [];
    for (const s of this.pile) s.destroy();
    this.pile = [];
    this.leadRing.clear();
    this.pileRing.clear();
    this.sorter = null;
  }

  private stopAll() {
    this.ended = true;
    this.playing = false;
    this.startBtn.hidden = true;
    for (const s of this.sprites.values()) s.destroy();
    this.sprites.clear();
    this.leadRing.clear();
  }

  // ---------------------------------------------------------------- input

  /** A controller: a push in one of the four directions. A starts. */
  private onPad = (b: PadButton) => {
    if (!this.startBtn.hidden) {
      if (b === "a") this.begin();
      return;
    }
    const v = ({ left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as Partial<Record<PadButton, [number, number]>>)[b];
    if (v) this.act(v[0], v[1]);
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.repeat) return;
    if (!this.startBtn.hidden) {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        this.begin();
      }
      return;
    }
    const v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] as [number, number] | undefined;
    if (!v) return;
    e.preventDefault();
    this.act(v[0], v[1]);
  };

  private onDown = (e: PointerEvent) => {
    if (!this.playing || this.paused) return;
    if (e.target instanceof Node && this.startBtn.contains(e.target)) return;
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, used: false };
  };

  private onMove = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || d.used || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.hypot(dx, dy) < SWIPE_PX) return;
    d.used = true;
    this.act(dx, dy);
  };

  /** A tap that never became a swipe is counted, so fumbling is not mistaken for slowness. */
  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.used && this.playing && !this.paused && !this.practicing) this.strays += 1;
    this.drag = null;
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
      console.error("down-they-go: frame failed", err);
    }
  }

  private frame(tk: Ticker) {
    if (this.paused || this.ended) return;
    const dt = tk.deltaMS;
    this.clock += dt;

    const sorter = this.sorter;
    if (this.playing && sorter) {
      // New references after every SET_SIZE pictures: hold the lane, let it empty, then change.
      if (!this.practicing && this.inSet >= SET_SIZE) {
        sorter.hold = true;
        if (sorter.items.length === 0 && this.flying.every((f) => this.pile.includes(f.sprite))) {
          this.planner.newSet();
          this.inSet = 0;
          this.arrange(true);
          sorter.hold = false;
        }
      }
      this.handle(sorter.tick(this.clock));

      const turn = this.ctx.reducedMotion ? Math.PI / 2 : Math.PI;
      for (const item of sorter.items) {
        const s = this.sprites.get(item.id);
        if (!s) continue;
        const p = progressAt(item, this.clock);
        const at = positionAt(this.layout, p);
        s.position.set(at.x, at.y);
        s.rotation = item.spin * turn * p;
      }
      // A soft ring shows which picture a swipe acts on.
      this.leadRing.clear();
      const lead = sorter.lead && this.sprites.get(sorter.lead.id);
      if (lead && sorter.items.length > 1) this.leadRing.circle(lead.position.x, lead.position.y, this.layout.item * 0.62).stroke({ color: this.look.cue, width: 5, alpha: 0.55 });
    }

    for (const f of [...this.flying]) {
      if (f.sprite.destroyed) {
        this.flying = this.flying.filter((x) => x !== f);
        continue;
      }
      f.left -= dt;
      const k = clamp(1 - f.left / f.ms, 0, 1);
      const e = 1 - (1 - k) * (1 - k);
      f.sprite.position.set(f.from.x + (f.to.x - f.from.x) * e, f.from.y + (f.to.y - f.from.y) * e);
      const size = f.fromSize + (f.toSize - f.fromSize) * e;
      f.sprite.width = size;
      f.sprite.height = size;
      if (f.fade) f.sprite.alpha = 1 - k * k;
      if (k >= 1) {
        this.flying = this.flying.filter((x) => x !== f);
        if (f.fade && !f.sprite.destroyed) f.sprite.destroy();
        f.then?.();
      }
    }

    const due = this.timers.filter((t) => (t.left -= dt) <= 0);
    this.timers = this.timers.filter((t) => t.left > 0);
    for (const t of due) {
      // Each on its own, so one that fails does not swallow the others due in the same frame.
      try {
        t.fn();
      } catch (err) {
        console.error("down-they-go: timer failed", err);
      }
    }
  }

  private after(ms: number, fn: () => void) {
    this.timers.push({ left: ms, fn });
  }

  private fly(sprite: Sprite, from: Point, to: Point, fromSize: number, toSize: number, ms: number, fade: boolean, then?: () => void) {
    this.flying.push({ sprite, from, to, fromSize, toSize, left: ms, ms, fade, ...(then ? { then } : {}) });
  }

  /**
   * A reference's plate gives a small bounce. The plates are rebuilt when the references change (and on resize), so
   * the plate may be gone by the time a bounce starts or ends: a destroyed plate is left alone.
   */
  private pulse(ref: Container | null) {
    if (!ref || ref.destroyed || this.ctx.reducedMotion) return;
    ref.scale.set(1.08);
    this.after(140, () => {
      if (!ref.destroyed) ref.scale.set(1);
    });
  }

  // ---------------------------------------------------------------- drawing

  /** Lays the screen out for the current references and way of travel. `fresh` marks a new pair. */
  private arrange(fresh = false) {
    const { width: w, height: h } = this.app.screen;
    const L = this.look;
    const set = this.planner.current;
    this.layout = layoutFor(this.field(), set.travel, set.slant);
    const lay = this.layout;

    this.bg.clear();
    const grad = new FillGradient({ type: "linear", start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, colorStops: [{ offset: 0, color: L.sky[0] }, { offset: 1, color: L.sky[1] }] });
    this.bg.rect(0, 0, w, h).fill(grad);
    if (this.textured) {
      for (let y = 24; y < h; y += 48) {
        for (let x = (y / 48) % 2 ? 24 : 48; x < w; x += 48) this.bg.circle(x, y, 5).fill({ color: L.pattern, alpha: 0.25 });
      }
    }

    // The lane: a soft band, slanted when the travel is; and the line the pile forms on.
    this.laneG.clear();
    const half = (vertical(set.travel) ? lay.lane.w : lay.lane.h) / 2;
    const [s, e] = [lay.start, lay.end];
    if (vertical(set.travel)) {
      const top = set.travel === "ttb" ? lay.lane.y : lay.lane.y + lay.lane.h;
      const bottom = set.travel === "ttb" ? lay.lane.y + lay.lane.h : lay.lane.y;
      this.laneG.poly([s.x - half, top, s.x + half, top, e.x + half, bottom, e.x - half, bottom]).fill({ color: L.lane, alpha: 0.3 });
      this.laneG.roundRect(e.x - half, bottom - (set.travel === "ttb" ? 8 : 0), half * 2, 8, 4).fill({ color: L.ink, alpha: 0.45 });
    } else {
      const from = set.travel === "ltr" ? lay.lane.x : lay.lane.x + lay.lane.w;
      const to = set.travel === "ltr" ? lay.lane.x + lay.lane.w : lay.lane.x;
      this.laneG.poly([from, s.y - half, to, e.y - half, to, e.y + half, from, s.y + half]).fill({ color: L.lane, alpha: 0.3 });
      this.laneG.roundRect(to - (set.travel === "ltr" ? 8 : 0), e.y - half, 8, half * 2, 4).fill({ color: L.ink, alpha: 0.45 });
    }

    this.refs.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.refA = this.plate(set.a, lay.a);
    this.refB = this.plate(set.b, lay.b);
    this.refs.addChild(this.refA, this.refB);
    if (fresh && !this.ctx.reducedMotion) {
      for (const r of [this.refA, this.refB]) {
        r.scale.set(0.8);
        this.after(180, () => {
          if (!r.destroyed) r.scale.set(1);
        });
      }
    }
    if (fresh) this.say(this.ctx.t("new_pair"), 900);

    // Pictures already on the pile move to where the pile is now.
    this.pile.forEach((sp, k) => {
      const at = pileSlot(lay, set.travel, k);
      sp.position.set(at.x, at.y);
      sp.width = lay.pile;
      sp.height = lay.pile;
    });
    for (const sp of this.sprites.values()) {
      sp.width = lay.item;
      sp.height = lay.item;
    }
  }

  /** A reference: the picture on a white plate, so it reads on any background. */
  private plate(pic: Picture, at: Point): Container {
    const c = new Container();
    const r = this.layout.ref;
    const g = new Graphics();
    g.roundRect(-r / 2, -r / 2, r, r, r * 0.16).fill({ color: 0xffffff }).stroke({ color: this.look.ink, width: Math.max(3, r * 0.022) });
    c.addChild(g);
    const tex = this.textureFor(pic.id, 0);
    if (tex) c.addChild(this.sprite(tex, r * 0.8));
    c.position.set(at.x, at.y);
    return c;
  }

  private sprite(tex: Texture, size: number): Sprite {
    const s = new Sprite(tex);
    s.anchor.set(0.5);
    s.width = size;
    s.height = size;
    return s;
  }

  /** A picture's texture, in its own colours (hue 0) or with its hues turned; turned ones are made when first needed. */
  private textureFor(id: string, hue: number): Texture | null {
    const art = this.art.get(id);
    if (!art) return null;
    if (!hue) return art.base;
    let tex = art.hues.get(hue);
    if (!tex) {
      const cv = document.createElement("canvas");
      cv.width = cv.height = TEX;
      const c = cv.getContext("2d", { willReadFrequently: true })!;
      const data = art.canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, TEX, TEX);
      shiftHue(data.data, hue);
      c.putImageData(data, 0, 0);
      tex = Texture.from(cv);
      art.hues.set(hue, tex);
    }
    return tex;
  }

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
          c.drawImage(img, 0, 0, TEX, TEX);
          const data = c.getImageData(0, 0, TEX, TEX);
          // Checked before any greying: a colour variant needs colour to turn.
          const vary = !mono && canRecolour(pic) && colourfulness(data.data) >= MIN_COLOURFULNESS;
          if (mono) {
            // Black and white: greys only (ADR 0009).
            for (let i = 0; i < data.data.length; i += 4) {
              const lum = Math.round(0.3 * data.data[i]! + 0.59 * data.data[i + 1]! + 0.11 * data.data[i + 2]!);
              data.data[i] = data.data[i + 1] = data.data[i + 2] = lum;
            }
            c.putImageData(data, 0, 0);
          }
          this.art.set(pic.id, { canvas, base: Texture.from(canvas), vary, hues: new Map() });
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
    const style = document.createElement("style");
    style.textContent = `
      .dtg-start{position:absolute;inset-block-start:50%;inset-inline-start:50%;transform:translate(-50%,-50%);padding:22px 44px;border-radius:999px;border:0;background:${L.cue};color:#FFFFFF;font:800 30px ${font};box-shadow:0 10px 0 rgb(0 0 0 / .18);cursor:pointer;z-index:20}
      .dtg-start:focus-visible{outline:4px solid ${L.ink};outline-offset:4px}
      .dtg-start[hidden]{display:none}
      .dtg-msg{position:absolute;inset-inline:0;inset-block-start:${HUD_SPACE + 8}px;display:flex;justify-content:center;pointer-events:none;font-family:${font};z-index:15}
      .dtg-say{padding:10px 24px;border-radius:999px;background:${L.ink};color:#FFFFFF;font-size:22px;font-weight:700}
    `;
    this.ctx.mount.appendChild(style);

    this.startBtn = document.createElement("button");
    this.startBtn.type = "button";
    this.startBtn.className = "dtg-start";
    this.startBtn.textContent = this.ctx.t("start");
    this.startBtn.hidden = true;
    this.startBtn.addEventListener("click", this.begin);
    this.ctx.mount.appendChild(this.startBtn);

    this.msg = document.createElement("div");
    this.msg.className = "dtg-msg";
    this.msg.setAttribute("aria-live", "polite");
    this.ctx.mount.appendChild(this.msg);
  }

  private say(text: string, ms: number) {
    this.msg.innerHTML = "";
    const el = document.createElement("div");
    el.className = "dtg-say";
    el.textContent = text;
    this.msg.appendChild(el);
    this.after(ms, () => {
      if (el.parentElement === this.msg) el.remove();
    });
  }
}

// ---------------------------------------------------------------- helpers

function svgUrl(svg: string | null | undefined): string | null {
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const downTheyGo: GameDefinition = { manifest, create: () => new DownTheyGo(), strings };
export default downTheyGo;

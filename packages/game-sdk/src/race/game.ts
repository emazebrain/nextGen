/**
 * A racing game on the eMazeBrain Game SDK (ADR 0072, 0074). The engine holds the rules, the world's own scene draws
 * them, and this file connects them to the player's hands and to Session Rules, whose clock moves the race.
 */
import type { GameDefinition, GameModule, InitContext, PauseReason, SessionStatus } from "../index.ts";
import { EyeLogger } from "../eyes.ts";
import { HALF_WIDTH, PRACTICE_S, raceSettings, type RaceSettings } from "./config.ts";
import { RaceEngine, type Cast, type Controls, type RaceEvent } from "./engine.ts";
import { obstacleRow, signRow, summarise, type RaceLog } from "./metrics.ts";
import { Road } from "./road.ts";

/** What the game needs from the scene that draws it. */
export interface Scene {
  prepare(engine: RaceEngine): Promise<void>;
  restart(): void;
  event(e: RaceEvent): void;
  /** Where the animal is across the picture, from 0 to 1. */
  across(e: RaceEngine): number | null;
  draw(e: RaceEngine, seconds: number): void;
  pace(ms: number): void;
  destroy(): void;
}
export type Pictures = [HTMLCanvasElement, HTMLCanvasElement];
/** One world: its text, its things and its look. Colours are CSS colours. */
export interface RaceWorld {
  /** The name in front of the game's own settings. */
  prefix: string;
  manifest: GameDefinition["manifest"];
  strings: GameDefinition["strings"];
  cast: Cast;
  /** The sets of sign pictures, the usual one first. */
  pictureSets: readonly string[];
  picture(set: string, which: 0 | 1, letters: string): HTMLCanvasElement;
  scene(mount: HTMLElement, settings: RaceSettings, road: Road, pictures: Pictures, half: number, calm: boolean): Scene;
  look: { text: string; shadow: string; panel: string; cover: string; coverText: string };
}

/** The finish line comes into sight this long before the time is over. */
const FINISH_S = 5;
const KEYS: Record<string, "left" | "right" | "boost" | "gas" | "brake"> = { arrowleft: "left", a: "left", arrowright: "right", d: "right", " ": "boost", arrowup: "gas", w: "gas", arrowdown: "brake", s: "brake" }; // physical-ok: keys

class Race implements GameModule {
  private ctx!: InitContext;
  private settings!: RaceSettings;
  private road!: Road;
  private scene!: Scene;
  private engine!: RaceEngine;
  private pictures!: Pictures;
  private mode: "waiting" | "practice" | "ready" | "main" = "waiting";
  private paused = false;
  private ended = false;
  private raf = 0;
  private lastFrame = 0;
  private lastActive = 0;
  private practiceLeft = 0;
  private practiceDone: (() => void) | null = null;
  private keys = new Set<string>();
  private pressed = false;
  private padA = false;
  private el!: Record<"place" | "speed" | "say" | "live", HTMLElement>;
  private sayUntil = 0;
  private log: RaceLog = { obstacles: [], signs: [], animals: [] };
  private eyes = new EyeLogger();

  constructor(private readonly world: RaceWorld) {}

  async init(ctx: InitContext): Promise<void> {
    this.ctx = ctx;
    const s = (this.settings = raceSettings(ctx.params as unknown as Record<string, unknown>, this.world.prefix, this.world.pictureSets));
    this.road = new Road(s.bends);
    this.pictures = [0, 1].map((i) => this.copy(i as 0 | 1)) as Pictures;
    this.buildDom();
    const cover = document.createElement("div");
    cover.className = "race-cover";
    cover.textContent = ctx.t("loading");
    ctx.mount.append(cover);
    await new Promise((done) => setTimeout(done, 30));
    this.engine = this.newRace(false);
    try {
      this.scene = this.world.scene(ctx.mount, s, this.road, this.pictures, HALF_WIDTH[s.road], ctx.reducedMotion);
      await this.scene.prepare(this.engine);
    } catch {
      throw new Error(ctx.t("no3d"));
    }
    cover.remove();
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.letGo);
    ctx.session.onEnd(() => (this.ended = true));
    this.raf = requestAnimationFrame(this.frame);
  }
  private newRace(practice: boolean): RaceEngine {
    return new RaceEngine(this.settings, this.road, this.world.cast, this.ctx.rng, practice);
  }

  /** The rules in pictures: what to do for each of the two signs. */
  instructionsView(): HTMLElement {
    const t = this.ctx.t, box = document.createElement("div"), row = (a: string, b = "") => `<p class="race-rule"><strong>${a}</strong>${b && ` <span>${b}</span>`}</p>`;
    box.className = "race-rules";
    box.innerHTML = row(t("steer"), t("steer.keys")) + (this.settings.obstacles === "none" ? "" : row(t("avoid"))) + (this.settings.gas === "player" ? row(t("gas")) : "");
    if (this.settings.signs) {
      const signs = document.createElement("div");
      signs.className = "race-signs";
      for (const [i, label, keys] of [[0, t("go"), t("go.keys")], [1, t("nogo"), ""]] as const) {
        const f = document.createElement("figure"), c = document.createElement("figcaption"), pic = this.copy(i);
        c.innerHTML = `<strong>${label}</strong>${keys && `<span>${keys}</span>`}`;
        f.append(pic, c);
        signs.append(f);
      }
      box.append(signs);
    }
    return box;
  }
  private copy(i: 0 | 1): HTMLCanvasElement {
    return this.world.picture(this.settings.signPictures, i, this.ctx.t("letters"));
  }

  startPractice(): Promise<{ trials: number }> {
    this.engine = this.newRace(true);
    this.scene.restart();
    this.letGo();
    this.mode = "practice";
    this.practiceLeft = PRACTICE_S;
    this.say(this.ctx.t("practice"), 3);
    return new Promise((resolve) => (this.practiceDone = () => resolve({ trials: 1 })));
  }

  start(): void {
    this.letGo();
    this.engine = this.newRace(false);
    this.scene.restart();
    this.mode = "ready";
    this.say(this.ctx.t(this.settings.gas === "player" ? "start.gas" : "start"), Infinity);
  }

  pause(_reason: PauseReason): void {
    this.paused = true;
    this.letGo();
    this.eyes.cut();
  }
  resume(): void {
    this.paused = false;
    this.lastFrame = 0;
  }

  end(_status: SessionStatus): Record<string, number | string | object> {
    this.ended = true;
    const m = summarise(this.log, this.engine);
    // A value that could not be measured is left out, not sent as zero.
    return { ...(Object.fromEntries(Object.entries(m).filter(([, v]) => v !== null)) as Record<string, number | object>), screen: this.eyes.log };
  }
  summary(): { title: string; lines: string[] } {
    const e = this.engine, t = this.ctx.t;
    return { title: t("end.title"), lines: [...(e.rivals.length ? [t("end.place", { n: e.place, of: e.rivals.length + 1 })] : []), t("end.speed", { n: e.topSpeed }), ...(e.bestStreak > 2 ? [t("end.streak", { n: e.bestStreak })] : []), t("end.text")] };
  }
  destroy(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.letGo);
    this.scene?.destroy();
  }

  // ---------------------------------------------------------------- every frame

  private frame = (now: number) => {
    if (this.ended) return;
    this.raf = requestAnimationFrame(this.frame);
    const ms = this.lastFrame ? now - this.lastFrame : 16;
    this.lastFrame = now;
    if (this.paused) return;
    const controls = this.controls();
    // Before the start only the flags and the dust move.
    let moved = Math.min(0.1, ms / 1000);
    if (this.mode === "practice") {
      moved = Math.min(0.25, ms / 1000);
      this.handle(this.engine.update(moved, controls));
      this.practiceLeft -= moved;
      if (this.practiceLeft <= 0) {
        this.mode = "waiting";
        this.practiceDone?.();
        this.practiceDone = null;
      }
    } else if (this.mode === "main") {
      // Session Rules owns the time: the race moves by exactly what its clock moved.
      const active = this.ctx.session.state.activeMs;
      moved = Math.max(0, active - this.lastActive) / 1000;
      this.lastActive = active;
      const total = this.settings.durationS;
      if (total !== null && total - active / 1000 <= FINISH_S && this.engine.finishAt === null) {
        this.engine.finish(Math.max(0, total - active / 1000));
        this.say(this.ctx.t("finish"), 2.5);
      }
      this.handle(this.engine.update(moved, controls));
    }
    if (this.ended) return;
    this.hud();
    this.scene.draw(this.engine, moved);
    if (this.mode === "main") this.watch();
    this.scene.pace(ms);
  };

  /** Remembers what there was to look at, for the host to compare with the eyes when the camera is on. */
  private watch() {
    const a = this.engine.animal, now = performance.now();
    if (a && a.k <= 1) this.eyes.add(now, { as: "item", key: String(a.id), x: this.scene.across(this.engine)! });
    else this.eyes.add(now, this.engine.quiet ? { as: "mark", key: "road" } : null);
  }

  private handle(events: RaceEvent[]) {
    const t = this.ctx.t, main = this.mode === "main", session = this.ctx.session, level = this.settings.difficulty;
    for (const e of events) {
      this.scene.event(e);
      if (e.type === "crash") {
        this.say(t("crash"), 1.2);
        if (main) session.lifeLossEvent("collision");
      } else if (e.type === "boost") this.say(t("boost"), 1);
      else if (e.type === "sputter") this.say(t("sputter"), 1.2);
      else if (e.type === "switch") this.announceSwitch();
      if (!main) continue;
      const w = this.ctx.mount.clientWidth, h = this.ctx.mount.clientHeight;
      if (e.type === "obstacle_done") {
        const o = e.obstacle, r = obstacleRow(o);
        this.log.obstacles.push(r);
        session.trial({ trialId: `o${o.id}`, level, stimulusOnMs: r.t_ms, responseMs: r.reaction_ms, outcome: r.avoided ? "correct" : "error", target: { x: Math.round(w * (o.side === "R" ? 0.75 : 0.25)), y: Math.round(h * 0.5), hemifield: o.side }, tags: { type: o.kind, animal: Number(r.animal), with_sign: Number(r.with_sign) } });
      } else if (e.type === "sign_done") {
        const s = e.sign, r = signRow(s);
        this.log.signs.push(r);
        session.trial({ trialId: `s${s.id}`, level, stimulusOnMs: r.t_ms, responseMs: r.answer_ms, outcome: r.go === (r.answer_ms !== null) ? "correct" : r.go ? "omission" : "commission", target: { x: Math.round(w / 2), y: Math.round(h * 0.4), hemifield: "C" }, tags: { type: r.go ? "go" : "no_go", animal: Number(r.animal), after_switch: Number(r.after_switch) } });
      } else if (e.type === "animal") this.log.animals.push({ t_ms: Math.round(e.animal.shownAt * 1000), kind: e.animal.kind, side: e.animal.side });
    }
  }

  // ---------------------------------------------------------------- the player's hands

  /** The first move starts the clock. */
  private moved() {
    if (this.mode !== "ready" || this.paused) return;
    this.mode = "main";
    this.ctx.session.qualifyingInteraction();
    this.lastActive = this.ctx.session.state.activeMs;
    this.say("", 0);
  }
  private controls(): Controls {
    let pad: Gamepad | null = null;
    try {
      pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected) ?? null;
    } catch {
      // No controllers in this browser; the keyboard still works.
    }
    const b = (i: number) => pad?.buttons[i]?.pressed === true, x = pad?.axes[0] ?? 0, stick = Math.abs(x) < 0.14 ? 0 : Math.sign(x) * ((Math.abs(x) - 0.14) / 0.86) ** 1.4;
    const key = (this.keys.has("right") ? 1 : 0) - (this.keys.has("left") ? 1 : 0), steer = key || (b(14) ? -1 : b(15) ? 1 : stick); // physical-ok: keys
    if (b(0) && !this.padA) this.pressed = true;
    this.padA = b(0);
    const c: Controls = { steer, press: this.pressed, gas: this.keys.has("gas") || b(7), brake: this.keys.has("brake") || b(6) };
    this.pressed = false;
    // With the player's own gas, steering a car that stands still is no start.
    if (this.settings.gas === "player" ? c.gas : Math.abs(steer) > 0.2 || c.press) this.moved();
    return c;
  }
  private letGo = () => {
    this.keys.clear();
    this.pressed = false;
  };
  private onKeyDown = (e: KeyboardEvent) => {
    const k = KEYS[e.key.toLowerCase()];
    if (!k || this.paused || this.mode === "waiting" || (e.target as Element | null)?.closest?.("button")) return;
    e.preventDefault();
    if (k === "boost") this.pressed ||= !e.repeat;
    else this.keys.add(k);
  };
  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(KEYS[e.key.toLowerCase()] ?? "");

  // ---------------------------------------------------------------- text on the screen

  private buildDom() {
    const style = document.createElement("style"), l = this.world.look;
    // physical-ok: speed and place stand in the same corner for everyone and are not mirrored.
    style.textContent = `
      .race-hud{position:absolute;left:24px;bottom:20px;z-index:2;display:flex;align-items:flex-end;gap:22px;direction:ltr;pointer-events:none;color:${l.text};text-shadow:0 2px 10px ${l.shadow},0 0 2px ${l.shadow};font-weight:800;font-variant-numeric:tabular-nums;line-height:1}
      .race-place{font-size:clamp(44px,8vh,84px)}.race-place small{font-size:.45em;opacity:.9}
      .race-speed{font-size:clamp(30px,5vh,54px)}.race-speed small{font-size:.45em;margin-left:6px}
      .race-cover{position:absolute;inset:0;z-index:3;display:grid;place-items:center;padding:24px;background:${l.cover};color:${l.coverText};font-size:clamp(24px,4vh,42px);font-weight:800;text-align:center}
      .race-say{position:absolute;inset-inline:0;top:17%;margin-inline:auto;width:max-content;max-width:calc(100% - 32px);display:flex;align-items:center;gap:20px;padding:12px 28px;border-radius:16px;background:${l.panel};color:${l.text};font-size:clamp(22px,3.6vh,38px);font-weight:800;text-align:center;z-index:2;pointer-events:none}
      .race-say canvas{width:auto;height:clamp(90px,16vh,170px);border-radius:10px}
      .race-rules{display:grid;gap:12px;justify-items:center;width:100%;font-size:21px;line-height:1.3}
      .race-rule{margin:0}
      .race-signs{display:flex;gap:20px;justify-content:center;margin-top:4px}
      .race-signs figure{margin:0;display:grid;gap:8px;justify-items:center;align-content:start}
      .race-signs canvas{width:min(200px,36vw);height:auto;border-radius:10px}
      .race-signs figcaption{display:grid;gap:2px}
      @media (max-height:640px){.race-rules{font-size:17px;gap:6px}.race-signs canvas{width:140px}}`;
    const box = document.createElement("div");
    box.innerHTML = `<div class="race-hud"><div class="race-place" role="img" data-k="place"></div><div class="race-speed" role="img" data-k="speed"></div></div><div class="race-say" aria-hidden="true" data-k="say" hidden></div><div class="vh" aria-live="polite" data-k="live"></div>`;
    this.ctx.mount.append(style, box);
    this.el = Object.fromEntries([...box.querySelectorAll<HTMLElement>("[data-k]")].map((e) => [e.dataset.k, e])) as typeof this.el;
  }
  private set(el: HTMLElement, value: string, html: string, label: string) {
    if (el.dataset.v === value) return;
    el.dataset.v = value;
    el.innerHTML = html;
    el.setAttribute("aria-label", label);
  }
  private hud() {
    const t = this.ctx.t, e = this.engine, of = e.rivals.length + 1, kph = e.kph;
    this.el.place.hidden = of === 1;
    this.set(this.el.place, `${e.place}`, `${e.place}<small>/${of}</small>`, t("place", { n: e.place, of }));
    this.set(this.el.speed, `${kph}`, `${kph}<small>${t("kph")}</small>`, t("speed", { n: kph }));
    if (performance.now() > this.sayUntil) this.el.say.hidden = true;
  }
  private say(text: string, seconds: number, picture?: HTMLCanvasElement) {
    this.el.say.hidden = !text;
    this.el.say.replaceChildren(text, ...(picture ? [picture] : []));
    this.sayUntil = performance.now() + seconds * 1000;
    if (seconds > 1.5) this.el.live.textContent = text;
  }
  private announceSwitch() {
    this.say(`${this.ctx.t("switch")} ${this.ctx.t("switch.go")}`, 3.4, this.copy(1));
  }
}

export const raceGame = (world: RaceWorld): GameDefinition => ({ manifest: world.manifest, create: () => new Race(world), strings: world.strings });

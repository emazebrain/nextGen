/**
 * Rider on a Storm (ADR 0047) on the eMazeBrain Game SDK. The engine holds the rules, the scene draws them, and this
 * file connects them to the patient's hands and to Session Rules, whose clock moves the ride. The game shows its own
 * timer, speed, packs and tokens (`ownHud`), because their places are the same for everyone (exception to ADR 0008).
 */
import type { GameDefinition, GameModule, InitContext, PauseReason, SessionStatus } from "@emb/game-sdk";
import { LINE_LOG_MS } from "@emb/game-sdk/eyes";
import { HALF_WIDTH, LINE_HALF_WIDTH, lineX, partAt, type Item, type PathPart } from "./course.ts";
import { isCounting, RideEngine, type RideEvent } from "./engine.ts";
import { CALM_PARAM, manifest, SETTINGS_PARAM } from "./manifest.ts";
import { THING_NAMES } from "./names.ts";
import { summarise, type InputWay, type RideRecord, type RideSummary, type ScreenLog } from "./report.ts";
import { RideScene } from "./scene.ts";
import { riderSettings, type RiderSettings, type Thing } from "./settings.ts";
import { strings } from "./strings.ts";

export { manifest };

const PRACTICE_S = 12;
const SAME_RIDE_SEED = 1971;

export interface RideMetrics extends Record<string, number | string | object> {
  ride: RideRecord;
  summary: RideSummary;
  screen: ScreenLog;
}

class RiderOnAStorm implements GameModule {
  private ctx!: InitContext;
  private settings!: RiderSettings;
  private scene!: RideScene;
  private engine!: RideEngine;
  private seed = SAME_RIDE_SEED;
  private calm = false;
  private mode: "waiting" | "practice" | "ready" | "main" = "waiting";
  private paused = false;
  private ended = false;
  private raf = 0;
  private lastFrame = 0;
  private lastActive = 0;
  private practiceLeft = 0;
  private practiceDone: (() => void) | null = null;
  // Steering
  private keys = new Set<string>();
  private pointer: { id: number; from: number; x: number } | null = null;
  private way: InputWay = "touch";
  private ways = new Map<InputWay, number>();
  private target: number | null = null;
  private padWas: { a: boolean; dir: number } = { a: false, dir: 0 };
  private el!: Record<"time" | "speed" | "packs" | "tokens" | "say" | "pit" | "live", HTMLElement>;
  private sayUntil = 0;
  private screen: ScreenLog = { items: [], parts: [] };
  private open = new Map<Item, ScreenLog["items"][number]>();
  private part: ScreenLog["parts"][number] | null = null;

  async init(ctx: InitContext): Promise<void> {
    this.ctx = ctx;
    this.settings = riderSettings(ctx.params[SETTINGS_PARAM]);
    this.calm = ctx.reducedMotion || ctx.params[CALM_PARAM] === true;
    if (!this.settings.same_ride) this.seed = ctx.params.seed;
    this.buildDom();
    try {
      this.scene = new RideScene(ctx.mount, { calm: this.calm });
    } catch {
      throw new Error(ctx.t("no3d"));
    }
    this.scene.prepare(this.settings.sprints.flatMap((s) => [s.object, ...s.distractors]));
    this.engine = new RideEngine({ settings: this.settings, seed: this.seed, practice: true });
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.letGo);
    ctx.mount.addEventListener("pointerdown", this.onPointerDown);
    ctx.mount.addEventListener("pointermove", this.onPointerMove);
    for (const e of ["pointerup", "pointercancel"] as const) ctx.mount.addEventListener(e, this.onPointerUp);
    ctx.session.onEnd(() => (this.ended = true));
    this.raf = requestAnimationFrame(this.frame);
  }

  startPractice(): Promise<{ trials: number }> {
    this.engine = new RideEngine({ settings: this.settings, seed: this.seed, practice: true });
    this.mode = "practice";
    this.practiceLeft = PRACTICE_S;
    this.say(this.ctx.t(this.settings.line_s ? "practice.line" : "practice"), 4);
    return new Promise((resolve) => (this.practiceDone = () => resolve({ trials: 1 })));
  }

  start(): void {
    this.letGo();
    this.engine = new RideEngine({ settings: this.settings, seed: this.seed, calm: this.calm });
    this.mode = "ready";
    this.say(this.ctx.t("start"), Infinity);
  }

  pause(_reason: PauseReason): void {
    this.paused = true;
    this.letGo();
    this.closeLog(true);
  }

  resume(): void {
    if (this.mode === "main") this.engine.interrupt();
    this.paused = false;
    this.lastFrame = 0;
  }

  end(_status: SessionStatus): RideMetrics {
    this.ended = true;
    this.closeLog(false);
    this.el.pit.hidden = true;
    const ride = { ...this.engine.record(), input: this.steeredBy() };
    return { ride, summary: summarise(ride), screen: this.screen };
  }

  /** The patient's last screen: tokens, top speed and a kind word. Counts only when the settings say so. */
  summary(): { title: string; lines: string[] } {
    const r = this.engine.record(), t = this.ctx.t, c = summarise(r).counting;
    return { title: t("end.title"), lines: [t("end.tokens", { n: r.tokens_total }), t("end.speed", { n: r.top_kph }), ...(this.settings.show_counts && c.asked ? [t("end.counts", { n: c.correct, of: c.asked })] : []), t("end.text")] };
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
    const steering = this.steering();
    if (this.mode === "practice") {
      this.handle(this.engine.update(Math.min(0.1, ms / 1000), steering));
      this.practiceLeft -= Math.min(250, ms) / 1000;
      if (this.practiceLeft <= 0) {
        this.mode = "waiting";
        this.practiceDone?.();
        this.practiceDone = null;
      }
    } else if (this.mode === "main") {
      // Session Rules owns the time: the ride moves by exactly what its clock moved.
      const active = this.ctx.session.state.activeMs;
      if (steering.target !== null || steering.axis) this.ways.set(this.way, (this.ways.get(this.way) ?? 0) + active - this.lastActive);
      this.handle(this.engine.update(Math.max(0, active - this.lastActive) / 1000, steering));
      this.lastActive = active;
      if (!this.ended) this.logScreen();
    }
    if (this.ended) return;
    this.hud();
    this.scene.draw(this.engine, ms);
  };

  private handle(events: RideEvent[]) {
    const t = this.ctx.t;
    for (const e of events) {
      if (e.type === "segment" && e.segment.kind === "line") {
        if (this.mode === "main") this.say(t("line"), 3, true);
      } else if (e.type === "segment" && e.segment.kind === "free") {
        if (this.settings.line_s) this.say(t("line.over"), 2.5, true);
      } else if (e.type === "segment") this.say(t("count", { things: this.name(this.settings.sprints[e.segment.row]!.object) }), Math.max(2.5, this.settings.intro_s), true);
      else if (e.type === "crash") {
        this.scene.crash();
        this.say(t(`crash.${e.obstacle.type}`), 1.6);
      } else if (e.type === "stolen") this.say(t("stolen"), 2);
      else if (e.type === "robbed_later") this.say(t("robbed"), 2);
      else if (e.type === "protected") this.say(t("protected"), 1.8);
      else if (e.type === "pack") this.say(t("pack"), 1.2);
      else if (e.type === "jet") this.say(t("jet"), 1.2);
      else if (e.type === "faster") this.say(t("faster"), 0.9);
      else if (e.type === "pit") this.openPit(e.object, e.options);
      else if (e.type === "answered") {
        this.el.pit.hidden = true;
        this.letGo();
      } else if (e.type === "passed" && this.mode === "main") {
        const w = this.ctx.mount.clientWidth, h = this.ctx.mount.clientHeight, o = e.obstacle, r = e.record, x = this.engine.obstacleX(o);
        this.ctx.session.trial({
          trialId: `o${o.id}`,
          level: 1,
          stimulusOnMs: Math.round(e.appeared_s * 1000),
          responseMs: r.reaction_ms,
          outcome: r.outcome === "avoided" || r.outcome === "jumped" ? "correct" : "error",
          target: { x: Math.round(w * (0.5 + x * 0.05)), y: Math.round(h * 0.5), hemifield: x < 0 ? "L" : "R" },
          tags: { type: o.type, part: o.part, sprint: r.sprint, outcome: r.outcome },
        });
      } else if (e.type === "done" && this.mode === "main") {
        this.closeLog(false);
        this.ctx.session.contentExhausted("content_exhausted");
        return;
      }
    }
  }

  /** Remembers what was on the screen and when, for the host to compare with the eyes. */
  private logScreen() {
    const now = performance.now(), e = this.engine, live = new Set(e.items());
    for (const [i, row] of this.open) if (!live.has(i)) { row.to = now; this.open.delete(i); }
    for (const i of live) if (!this.open.has(i)) {
      const row = { from: now, to: 0, x: Math.round((0.5 + i.x / 2) * 1000) / 1000, counts: i.counts };
      this.open.set(i, row);
      this.screen.items.push(row);
    }
    if (e.phase === "ride" && e.segment.kind === "line" && now - (this.screen.line?.at(-1)?.[0] ?? -Infinity) >= LINE_LOG_MS)
      (this.screen.line ??= []).push([Math.round(now), Math.round((0.5 + lineX(e.course.line!, e.at) / (2 * LINE_HALF_WIDTH)) * 1000) / 1000]);
    // Eyes that follow the line are not at rest, so the opening is left out.
    const part = e.phase === "ride" && e.segment.kind !== "line" ? partAt(e.course.turns, e.at) : null, counting = isCounting(e.segment);
    if (this.part && (this.part.part !== part || this.part.counting !== counting)) { this.part.to = now; this.part = null; }
    if (!this.part && part) this.screen.parts.push((this.part = { from: now, to: 0, part, counting }));
  }
  private closeLog(cut: boolean) {
    const now = performance.now();
    // A thing that was cut short by a pause is left out: it was not seen for its full time.
    for (const row of this.open.values()) row.to = cut ? row.from : now;
    this.open.clear();
    if (this.part) this.part.to = now;
    this.part = null;
    this.screen.items = this.screen.items.filter((i) => i.to > i.from);
  }

  // ---------------------------------------------------------------- steering

  private get riding() {
    return !this.paused && !this.ended && this.engine.phase === "ride" && this.mode !== "waiting";
  }
  /** The first steering move starts the clock. */
  private moved() {
    if (this.mode !== "ready" || this.paused) return;
    this.mode = "main";
    this.ctx.session.qualifyingInteraction();
    this.lastActive = this.ctx.session.state.activeMs;
    this.say("", 0);
  }
  private steering() {
    const pad = this.gamepad();
    const axis = (this.keys.has("ArrowRight") || this.keys.has("d") ? 1 : 0) - (this.keys.has("ArrowLeft") || this.keys.has("a") ? 1 : 0) || pad;
    if (axis) {
      this.target = null;
      this.way = axis === pad ? "controller" : "keyboard";
    }
    return { target: this.target, axis };
  }
  private steeredBy(): InputWay {
    const all = [...this.ways.values()].reduce((a, b) => a + b, 0), most = [...this.ways].sort((a, b) => b[1] - a[1])[0];
    return most && most[1] >= all * 0.9 ? most[0] : "mixed";
  }
  /** Reads an Xbox-style controller: stick or arrows to steer; at a pit stop, left and right to choose and A to answer. */
  private gamepad(): number {
    const p = [...(navigator.getGamepads?.() ?? [])].find((x) => x?.connected);
    if (!p) return 0;
    const stick = p.axes[0] ?? 0;
    const dir = p.buttons[14]?.pressed ? -1 : p.buttons[15]?.pressed ? 1 : Math.abs(stick) > 0.18 ? stick : 0;
    const a = p.buttons[0]?.pressed === true, was = this.padWas;
    this.padWas = { a, dir };
    if (this.engine.phase === "pit") {
      const buttons = [...this.el.pit.querySelectorAll("button")], at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (Math.abs(dir) > 0.5 && Math.abs(was.dir) <= 0.5) buttons[(at + (dir > 0 ? 1 : at < 0 ? 4 : 3)) % 4]?.focus();
      if (a && !was.a && at >= 0) buttons[at]!.click();
      return 0;
    }
    if (dir) this.moved();
    return this.riding ? dir : 0;
  }
  private letGo = () => {
    this.keys.clear();
    this.pointer = null;
    this.target = null;
  };
  private onKeyDown = (e: KeyboardEvent) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (this.engine.phase === "pit" && !this.paused && !e.repeat && /^[1-4]$/.test(k)) return void this.el.pit.querySelectorAll("button")[Number(k) - 1]?.click();
    if (!["ArrowLeft", "ArrowRight", "a", "d"].includes(k) || this.engine.phase === "pit") return;
    e.preventDefault();
    this.keys.add(k);
    this.moved();
  };
  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key);
  private onPointerDown = (e: PointerEvent) => {
    if (!this.riding || (e.target as Element).closest("button")) return;
    this.pointer = { id: e.pointerId, from: this.engine.x, x: e.clientX };
    this.ctx.mount.setPointerCapture?.(e.pointerId);
  };
  /** The rider moves as far as the finger does; a third of the screen is the whole path. */
  private onPointerMove = (e: PointerEvent) => {
    if (!this.riding || this.pointer?.id !== e.pointerId) return;
    const dx = e.clientX - this.pointer.x, across = Math.max(240, Math.min(this.ctx.mount.clientWidth * 0.38, 460));
    if (this.mode === "ready" && Math.abs(dx) < 6) return;
    this.moved();
    this.way = e.pointerType === "mouse" || e.pointerType === "pen" ? e.pointerType : "touch";
    const reach = this.engine.halfWidthAt(this.engine.at) - 0.4, want = this.pointer.from + (dx / across) * 2 * HALF_WIDTH;
    this.target = Math.max(-reach, Math.min(reach, want));
    // Past the edge, the finger starts again from there, so turning back answers at once.
    if (want !== this.target) this.pointer = { id: e.pointerId, from: this.target, x: e.clientX };
  };
  private onPointerUp = (e: PointerEvent) => {
    if (this.pointer?.id !== e.pointerId) return;
    this.pointer = null;
    this.target = null;
  };

  // ---------------------------------------------------------------- text on the screen

  private name(t: Thing): string {
    const n = THING_NAMES[t]!;
    return (this.ctx.params.lang === "he" ? n.he : undefined) ?? n.en;
  }

  private buildDom() {
    const style = document.createElement("style");
    // physical-ok: these places are the same for everyone and are not mirrored (ADR 0047).
    style.textContent = `
      .ros-hud{position:absolute;top:16px;display:flex;gap:10px;z-index:2;direction:ltr;pointer-events:none;color:#f4f6ff}
      .ros-l{left:16px}.ros-r{right:16px}
      .ros-b{display:flex;align-items:center;gap:10px;height:56px;padding:0 16px;border-radius:14px;background:rgb(14 18 38 / .88);font-size:26px;font-weight:700;font-variant-numeric:tabular-nums}
      .ros-b small{font-size:15px;font-weight:600}
      .ros-b svg{display:block;width:26px;height:26px}
      .ros-time{color:#ffcf6b;font-size:30px;letter-spacing:.02em}
      .ros-say{position:absolute;inset-inline:0;top:124px;margin-inline:auto;width:max-content;max-width:calc(100% - 32px);padding:12px 26px;border-radius:16px;background:rgb(14 18 38 / .88);color:#f4f6ff;font-size:24px;font-weight:700;text-align:center;z-index:2;pointer-events:none}
      .ros-say.ros-big{font-size:32px}
      .ros-pit{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:22px;padding:88px 16px 24px;z-index:3;background:rgb(8 11 28 / .55);color:#f4f6ff;text-align:center}
      .ros-pit h2{margin:0;font-size:clamp(24px,4vw,42px);line-height:1.2;text-wrap:balance;text-shadow:0 2px 14px #04102a}
      .ros-a{display:grid;grid-template-columns:repeat(4,minmax(72px,190px));gap:16px;direction:ltr}
      .ros-a button{height:clamp(84px,18vh,140px);border:0;border-radius:22px;background:#f2f4ff;color:#1b2150;font-family:inherit;font-weight:700;font-size:clamp(38px,6vw,68px);line-height:1;cursor:pointer;touch-action:manipulation}
      .ros-a button:focus-visible{outline:5px solid #ffc93a;outline-offset:4px}
      .ros-pit p{margin:0;font-size:20px;font-weight:600}
      @media (max-width:720px){.ros-b{height:44px;padding:0 10px;font-size:19px;gap:6px}.ros-hud{gap:6px;top:12px}.ros-l{left:8px}.ros-r{right:8px}.ros-time{font-size:21px}.ros-b svg{width:20px;height:20px}.ros-say{font-size:18px;top:140px;padding:10px 16px}.ros-say.ros-big{font-size:22px}.ros-a{grid-template-columns:repeat(2,minmax(110px,1fr))}}
      @media (max-width:520px){.ros-hud{flex-direction:column;align-items:flex-start}.ros-r{align-items:flex-end}}
      @media (max-height:480px){.ros-pit{gap:10px;padding:78px 12px 10px;overflow:auto}.ros-pit h2{font-size:22px}.ros-pit p{font-size:17px}.ros-a button{height:72px;font-size:36px}.ros-say{top:84px}}
      @media (max-height:480px) and (min-width:480px){.ros-hud{flex-direction:row}.ros-a{grid-template-columns:repeat(4,minmax(72px,150px))}}`;
    const box = document.createElement("div");
    const label = (k: string) => `role="img" data-k="${k}"`;
    box.innerHTML = `
      <div class="ros-hud ros-l"><div class="ros-b ros-time" ${label("time")}></div><div class="ros-b" ${label("speed")}></div></div>
      <div class="ros-hud ros-r"><div class="ros-b" ${label("packs")}></div><div class="ros-b" ${label("tokens")}></div></div>
      <div class="ros-say" aria-hidden="true" data-k="say" hidden></div>
      <div class="ros-pit" data-k="pit" role="group" hidden></div>
      <div class="vh" aria-live="polite" data-k="live"></div>`;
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
    const t = this.ctx.t, e = this.engine;
    const ms = this.mode === "main" ? this.ctx.session.state.activeMs : 0;
    const left = Math.max(0, Math.ceil(this.settings.game_s - ms / 1000)), time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    this.set(this.el.time, time, time, t("time", { time }));
    const kph = e.speed;
    this.set(this.el.speed, String(kph), `${kph}<small>${t("kph")}</small>`, t("speed", { n: kph }));
    this.set(this.el.packs, String(e.packs), `${PACK}${e.packs}`, t("packs", { n: e.packs }));
    this.set(this.el.tokens, String(e.tokens), `${COIN}${e.tokens}`, t("tokens", { n: e.tokens }));
    if (performance.now() > this.sayUntil) this.el.say.hidden = true;
    if (e.pit) {
      const n = Math.max(0, Math.ceil(e.pit.left_s)), p = this.el.pit.querySelector("p");
      if (p && p.dataset.n !== String(n)) {
        p.dataset.n = String(n);
        p.textContent = t("left", { n });
      }
    }
  }

  private say(text: string, seconds: number, big = false) {
    this.el.say.hidden = !text;
    this.el.say.textContent = text;
    this.el.say.classList.toggle("ros-big", big);
    this.sayUntil = performance.now() + seconds * 1000;
    if (big || seconds === Infinity) this.el.live.textContent = text;
  }

  private openPit(object: Thing, options: number[]) {
    this.letGo();
    this.el.say.hidden = true;
    const pit = this.el.pit, h = document.createElement("h2"), row = document.createElement("div"), p = document.createElement("p");
    h.id = "ros-ask";
    h.textContent = this.ctx.t("ask", { things: this.name(object) });
    row.className = "ros-a";
    for (const n of options) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = String(n);
      b.setAttribute("aria-label", this.ctx.t("option", { n }));
      b.addEventListener("click", () => !this.paused && this.handle(this.engine.answer(n)));
      row.append(b);
    }
    pit.setAttribute("aria-labelledby", "ros-ask");
    pit.replaceChildren(h, row, p);
    pit.hidden = false;
    this.el.live.textContent = h.textContent;
  }
}

const COIN = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#ffc93a" stroke="#c77800" stroke-width="3"/></svg>`;
const PACK = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1" y="3" width="22" height="18" rx="4" fill="#fff"/><path d="M12 7v10M7 12h10" stroke="#12a765" stroke-width="4"/></svg>`;

const game: GameDefinition = { manifest, create: () => new RiderOnAStorm(), strings };
export default game;

/**
 * Rock or Rocket (ADR 0050) on the eMazeBrain Game SDK. The run decides which object a press belongs to, the scene
 * draws, and this file connects them to the player's hands and to Session Rules, whose clock starts, stops and ends
 * the game. The game shows its own timer (`ownHud`), top left for everyone, as in Rider on a Storm.
 */
import type { GameDefinition, GameModule, InitContext, PauseReason, SessionStatus } from "@emb/game-sdk";
import { Run, type RunEvent } from "./engine.ts";
import { CALM_PARAM, manifest, SETTINGS_PARAM } from "./manifest.ts";
import { gameOrder, mainEnds, practiceOrder, type Kind } from "./order.ts";
import { outcomeOf, passed, summarise, type InputWay, type RockRecord, type RockSummary } from "./report.ts";
import { RockScene } from "./scene.ts";
import { gameFacts, rockSettings, type RockSettings } from "./settings.ts";
import { strings } from "./strings.ts";

export { manifest };

const PRACTICE_TRIES = 3;
/** A press that was still on its way from the practice does not start the game. */
const BEGIN_AFTER_MS = 400;
const SLOW_FRAME_MS = 25;

export interface RockMetrics extends Record<string, number | string | object> {
  rock: RockRecord;
  summary: RockSummary;
}

class RockOrRocket implements GameModule {
  private ctx!: InitContext;
  private settings!: RockSettings;
  private scene!: RockScene;
  private calm = false;
  private mode: "waiting" | "practice" | "between" | "ready" | "main" | "ending" = "waiting";
  private paused = false;
  private ended = false;
  private raf = 0;
  private lastFrame = 0;
  private run = new Run([]);
  private runEnds = 0;
  /**
   * Play time at one moment of the browser's clock. In the game it is taken from Session Rules when it starts and
   * after every pause; between those it only places pictures and presses, which need finer steps than its ticks.
   */
  private base = { browser: 0, play: 0 };
  private practice = { tries: 0, passed: false };
  private practiceDone: (() => void) | null = null;
  private readySince = 0;
  private ways = new Map<InputWay, number>();
  private padWas = false;
  private interruptions = 0;
  private frames = { drawn: 0, slow: 0, longest_ms: 0 };
  private direction: RockRecord["screen"]["direction"] | null = null;
  private el!: Record<"time" | "say" | "live", HTMLElement>;

  async init(ctx: InitContext): Promise<void> {
    this.ctx = ctx;
    this.settings = rockSettings(ctx.params[SETTINGS_PARAM]);
    this.calm = ctx.reducedMotion || ctx.params[CALM_PARAM] === true;
    this.buildDom();
    try {
      this.scene = new RockScene(ctx.mount, { calm: this.calm });
    } catch {
      throw new Error(ctx.t("no3d"));
    }
    window.addEventListener("keydown", this.onKeyDown);
    ctx.mount.addEventListener("pointerdown", this.onPointerDown);
    ctx.session.onEnd(() => (this.ended = true));
    this.raf = requestAnimationFrame(this.frame);
  }

  /** One picture of each object with one short line. */
  instructionsView(): HTMLElement {
    const box = document.createElement("div");
    box.className = "ror-how";
    for (const kind of ["rock", "rocket"] as const) {
      const one = document.createElement("div"), text = document.createElement("p"), [name, rest] = this.ctx.t(`how.${kind}`).split("|");
      const b = document.createElement("strong");
      b.textContent = name!;
      text.append(b, rest ?? "");
      one.append(this.scene.picture(kind, 320), text);
      one.firstElementChild!.setAttribute("aria-hidden", "true");
      box.append(one);
    }
    return box;
  }

  startPractice(): Promise<{ trials: number }> {
    this.practiceRound();
    return new Promise((resolve) => (this.practiceDone = () => resolve({ trials: 1 })));
  }
  private practiceRound() {
    const p = practiceOrder(this.settings, this.practice.tries);
    this.begin(new Run(p.objects), p.ends, "practice");
    this.say("");
  }
  private practiceOver() {
    this.practice.tries += 1;
    this.practice.passed = passed(this.run.records, this.settings);
    this.scene.clear();
    if (this.practice.passed || this.practice.tries >= PRACTICE_TRIES) {
      this.mode = "waiting";
      this.say("");
      this.practiceDone?.();
      this.practiceDone = null;
    } else {
      this.begin(new Run([]), 2500, "between");
      this.say(this.ctx.t("practice.again"));
    }
  }

  start(): void {
    this.mode = "ready";
    this.readySince = performance.now();
    this.say(this.ctx.t("begin"));
  }

  private begin(run: Run, ends: number, mode: typeof this.mode, play = 0) {
    this.run = run;
    this.runEnds = ends;
    this.mode = mode;
    this.base = { browser: performance.now(), play };
  }
  /** Play time at a moment of the browser's clock. */
  private at(browser: number) {
    return this.base.play + Math.max(0, browser - this.base.browser);
  }

  pause(_reason: PauseReason): void {
    if (this.paused) return;
    this.paused = true;
    const now = this.at(performance.now());
    this.run.interrupt(now);
    this.scene.clear();
    this.base = { browser: performance.now(), play: now };
  }

  resume(): void {
    this.paused = false;
    this.lastFrame = 0;
    if (this.mode === "main") this.interruptions += 1;
    const inGame = this.mode === "main" || this.mode === "ending";
    this.base = { browser: performance.now(), play: inGame ? this.ctx.session.state.activeMs : this.base.play };
  }

  end(_status: SessionStatus): RockMetrics {
    this.ended = true;
    this.say("");
    const rock = this.record();
    return { rock, summary: summarise(rock, this.settings) };
  }

  private record(): RockRecord {
    const all = [...this.ways.values()].reduce((a, b) => a + b, 0), most = [...this.ways].sort((a, b) => b[1] - a[1])[0];
    return {
      v: 1,
      objects: this.mode === "main" || this.mode === "ending" ? this.run.records : [],
      practice: { ...this.practice },
      input: most ? (most[1] >= all * 0.9 ? most[0] : "mixed") : null,
      interruptions: this.interruptions,
      calm: this.calm,
      screen: { width: Math.round(window.innerWidth), height: Math.round(window.innerHeight), direction: this.direction ?? this.directionNow() },
      frames: { ...this.frames },
    };
  }

  /** The player's last screen: how many rocks they broke and a kind word. Nothing about mistakes. */
  summary(): { title: string; lines: string[] } {
    const t = this.ctx.t, r = this.record();
    const n = r.objects.filter((o, i) => outcomeOf(o, r.objects[i - 1]) === "hit").length;
    return { title: t("end.title"), lines: [t("end.rocks", { n }), t("end.text")] };
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    this.scene?.destroy();
  }

  // ---------------------------------------------------------------- every frame

  private frame = (now: number) => {
    if (this.ended) return;
    this.raf = requestAnimationFrame(this.frame);
    const ms = this.lastFrame ? now - this.lastFrame : 16;
    this.lastFrame = now;
    if (this.paused) return;
    this.gamepad(now);
    const t = this.at(now);
    if (this.mode === "main") {
      this.frames.drawn += 1;
      if (ms > SLOW_FRAME_MS) this.frames.slow += 1;
      this.frames.longest_ms = Math.max(this.frames.longest_ms, Math.round(ms));
      const d = this.directionNow();
      this.direction = this.direction === null || this.direction === d ? d : "changed";
    }
    if (this.mode === "practice" || this.mode === "main") this.run.update(t).forEach(this.show);
    if (t >= this.runEnds) {
      if (this.mode === "practice") this.practiceOver();
      else if (this.mode === "between") this.practiceRound();
      else if (this.mode === "main") {
        // The rest of the time belongs to the ending. Session Rules ends the game when it is over.
        this.mode = "ending";
        this.report();
        this.say(this.ctx.t("safe"));
      }
    }
    this.hud();
    this.scene.draw(Math.min(ms, 100));
  };

  private show = (e: RunEvent) => {
    if (e.type === "show") {
      this.scene.show(e.object.kind, e.object.place);
      if (this.mode === "practice") this.say(e.object.block === 0 ? this.ctx.t(`practice.${e.object.kind}`) : "", false);
      this.el.live.textContent = this.ctx.t(e.object.kind);
    } else if (e.type === "hide") this.scene.leave(e.object.kind as Kind);
  };

  /** The answers as the host's trials, once, when the last object is over. */
  private report() {
    const w = this.ctx.mount.clientWidth, h = this.ctx.mount.clientHeight, all = this.run.records;
    all.forEach((o, i) => {
      const is = outcomeOf(o, all[i - 1]);
      if (o.block === 0 || !["hit", "missed", "left", "pressed"].includes(is)) return;
      const a = ((o.place + 0.5) * Math.PI) / 4, r = 0.343 * Math.min(w, h);
      this.ctx.session.trial({
        trialId: `o${i}`,
        level: o.block,
        stimulusOnMs: o.drawn!,
        responseMs: o.presses[0] ?? null,
        outcome: is === "missed" ? "omission" : is === "pressed" ? "commission" : "correct",
        target: { x: Math.round(w / 2 + Math.sin(a) * r), y: Math.round(h / 2 - Math.cos(a) * r), hemifield: o.place < 4 ? "R" : "L" },
        tags: { kind: o.kind },
      });
    });
  }

  private directionNow = () => (window.innerWidth >= window.innerHeight ? "landscape" : "portrait");

  // ---------------------------------------------------------------- the one action

  private press(way: InputWay, browser: number) {
    if (this.paused || this.ended) return;
    if (this.mode === "ready") {
      if (performance.now() - this.readySince < BEGIN_AFTER_MS) return;
      this.say("");
      this.ctx.session.qualifyingInteraction();
      this.begin(new Run(gameOrder(this.settings)), mainEnds(this.settings), "main", this.ctx.session.state.activeMs);
      return;
    }
    if (this.mode !== "practice" && this.mode !== "main") return;
    const e = this.run.press(this.at(browser));
    if (this.mode === "main") this.ways.set(way, (this.ways.get(way) ?? 0) + 1);
    if (e?.type === "press" && e.first) {
      const gone = e.object.hidden !== null && !(e.object.kind === "rock" && e.object.hidden === Math.round(this.at(browser)));
      this.scene.press(e.object.kind, e.object.place, !gone);
    }
  }
  private onPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    this.press(e.pointerType === "mouse" || e.pointerType === "pen" ? e.pointerType : "touch", e.timeStamp);
  };
  private onKeyDown = (e: KeyboardEvent) => {
    if ((e.key !== " " && e.key !== "Enter") || this.paused || this.mode === "waiting" || this.ended) return;
    e.preventDefault();
    if (!e.repeat) this.press("keyboard", e.timeStamp);
  };
  /** Any of the four round buttons of an Xbox-style controller. */
  private gamepad(now: number) {
    const p = [...(navigator.getGamepads?.() ?? [])].find((x) => x?.connected), down = !!p && [0, 1, 2, 3].some((i) => p.buttons[i]?.pressed);
    if (down && !this.padWas) this.press("controller", now);
    this.padWas = down;
  }

  // ---------------------------------------------------------------- text on the screen

  private buildDom() {
    const style = document.createElement("style");
    // physical-ok: the timer is top left for everyone and is not mirrored (ADR 0047).
    style.textContent = `
      .ror-time{position:absolute;top:16px;left:16px;z-index:2;display:flex;align-items:center;height:56px;padding:0 16px;border-radius:14px;background:rgb(14 18 38 / .88);color:#ffcf6b;font-size:30px;font-weight:700;font-variant-numeric:tabular-nums;direction:ltr;pointer-events:none}
      .ror-say{position:absolute;inset-inline:0;bottom:24px;margin-inline:auto;width:max-content;max-width:calc(100% - 32px);padding:12px 26px;border-radius:16px;background:rgb(14 18 38 / .88);color:#f4f6ff;font-size:28px;font-weight:700;text-align:center;z-index:2;pointer-events:none}
      @media (min-aspect-ratio:1/1){.ror-say.ror-aside{margin-inline:24px auto}}
      .ror-how{display:grid;grid-template-columns:1fr 1fr;gap:20px;width:100%}
      .ror-how canvas{display:block;width:100%;max-width:200px;margin-inline:auto;border-radius:20px}
      .ror-how p{margin:12px 0 0;font-size:22px;line-height:1.3}
      .ror-how strong{display:block;font-size:26px}
      @media (max-width:720px),(max-height:480px){.ror-time{height:44px;padding:0 10px;font-size:21px;top:12px;left:8px}.ror-say{font-size:20px;padding:10px 16px;bottom:14px}.ror-how{gap:12px}.ror-how p{font-size:17px;margin-top:8px}.ror-how strong{font-size:20px}.ror-how canvas{max-width:120px}}
      @media (max-height:480px){.ror-how canvas{max-width:84px}}`;
    document.head.append(style);
    const box = document.createElement("div");
    box.innerHTML = `<div class="ror-time" role="img" data-k="time"></div><div class="ror-say" aria-live="polite" data-k="say" hidden></div><div class="vh" aria-live="assertive" data-k="live"></div>`;
    this.ctx.mount.append(box);
    this.el = Object.fromEntries([...box.querySelectorAll<HTMLElement>("[data-k]")].map((e) => [e.dataset.k, e])) as typeof this.el;
  }

  private hud() {
    const ms = this.mode === "main" || this.mode === "ending" ? this.ctx.session.state.activeMs : 0;
    const left = Math.max(0, Math.ceil(gameFacts(this.settings).total_s - ms / 1000)), time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    if (this.el.time.textContent === time) return;
    this.el.time.textContent = time;
    this.el.time.setAttribute("aria-label", this.ctx.t("time", { time }));
  }

  private say(text: string, announce = true) {
    this.el.say.hidden = !text;
    this.el.say.setAttribute("aria-live", announce ? "polite" : "off");
    // In the practice the line stands clear of the objects.
    this.el.say.classList.toggle("ror-aside", !announce);
    this.el.say.textContent = text;
  }
}

const game: GameDefinition = { manifest, create: () => new RockOrRocket(), strings };
export default game;

/**
 * What the short Challenge Games have in common (ADR 0051): a practice with up to three tries, a press that begins
 * the game, the timer and the line of text on the screen, the clock, pauses, and how the game was played. Each game
 * adds what is on its screen and what a press means. Session Rules owns the time: it starts with the press that
 * begins the game, stops in a pause and ends the game.
 */
import { LEFT_THUMB, nextSpot, RIGHT_THUMB, sideOf, type PadButton, type Spot } from "./pad.ts";
import { EyeLogger, type Seen } from "./eyes.ts";
import type { EndReason, GameModule, InitContext, PauseReason, SessionStatus } from "./index.ts";

export type InputWay = "touch" | "mouse" | "pen" | "keyboard" | "controller" | "mixed";
/** How a game was played. Two games are compared only when these match. */
export interface Played {
  practice: { tries: number; passed: boolean };
  input: InputWay | null;
  interruptions: number;
  /** Less background movement. */
  calm: boolean;
  screen: { width: number; height: number; direction: "landscape" | "portrait" | "changed" };
  /** Pictures drawn, how many came late (more than 25 ms after the one before), and the longest wait. */
  frames: { drawn: number; slow: number; longest_ms: number };
}

const PRACTICE_TRIES = 3;
/** A press that was still on its way from the practice does not start the game. */
const BEGIN_AFTER_MS = 400;
const SLOW_FRAME_MS = 25;
const BETWEEN_MS = 2500;

export interface Press {
  way: Exclude<InputWay, "mixed">;
  /** Play time, in milliseconds. */
  t: number;
  /** Where on the game's area, in pixels. A key or a button is the middle, or the left or right edge. */
  x: number;
  y: number;
}
/** The things that can be chosen now, for the frame of a controller (ADR 0076). In pixels of the game's area. */
export interface Spots {
  /** Another key is another set of things: the frame goes back to the middle. */
  key: string;
  at: Spot[];
  /** Half the width of a thing. */
  r: number;
  /** Where the frame waits for the first push, so that no thing and no side is nearer. */
  middle: Spot;
}
type Mode = "waiting" | "practice" | "between" | "ready" | "main";

export abstract class ChallengeGame implements GameModule {
  protected ctx!: InitContext;
  protected calm = false;
  protected mode: Mode = "waiting";
  protected paused = false;
  protected ended = false;
  /** Counts the rounds of the practice from 0. */
  protected round = 0;
  /**
   * What keys and controller buttons do: press ("one"), or choose left or right ("sides"). In "pick" keys do nothing,
   * and a controller moves a frame from thing to thing.
   */
  protected readonly controls: "one" | "sides" | "pick" = "one";
  /** A "pick" game that is played with a controller: moving the frame takes time, so it gets more of it (ADR 0076). */
  protected withPad = false;
  private picked: { key: string; i: number | null } = { key: "", i: null };
  private readonly frameEl = document.createElement("div");
  private raf = 0;
  private lastFrame = 0;
  /**
   * Play time at one moment of the browser's clock. In the game it is taken from Session Rules when it starts and
   * after every pause; between those it only places pictures and presses, which need finer steps than its ticks.
   */
  private base = { browser: 0, play: 0 };
  private practicePassed = false;
  private practiceDone: (() => void) | null = null;
  private readySince = 0;
  private ways = new Map<InputWay, number>();
  private pressedAt = 0;
  private interruptions = 0;
  private frames = { drawn: 0, slow: 0, longest_ms: 0 };
  private direction: Played["screen"]["direction"] | null = null;
  protected readonly eyes = new EyeLogger();
  private el!: Record<"time" | "say" | "live", HTMLElement>;

  constructor(private readonly calmParam: string) {}

  /** Read the settings and build the picture. */
  protected abstract setup(): void;
  protected abstract totalSeconds(): number;
  protected abstract beginPractice(round: number): void;
  /** The practice round is over: was it passed? */
  protected abstract passedPractice(): boolean;
  /** `t` is the play time at which the game begins. */
  protected abstract beginMain(t: number): void;
  /** Before every picture, with the play time; not during a pause. */
  protected abstract update(t: number): void;
  protected abstract draw(ms: number): void;
  protected abstract press(p: Press): void;
  /** What a controller can choose now, in a "pick" game. */
  protected spots(): Spots | null {
    return null;
  }
  /** What the newest picture shows, for the host to compare with the eyes (ADR 0056). */
  protected seen(): Seen | null {
    return null;
  }
  /** A pause at play time `t`: take away what is on the screen. */
  protected abstract interrupt(t: number): void;
  protected abstract clear(): void;
  abstract end(status: SessionStatus, reason: EndReason): Record<string, number | string | object>;
  protected abstract teardown(): void;

  async init(ctx: InitContext): Promise<void> {
    this.ctx = ctx;
    this.calm = ctx.reducedMotion || ctx.params[this.calmParam] === true;
    this.buildDom();
    this.setup();
    window.addEventListener("keydown", this.onKeyDown);
    ctx.pad.onPress(this.onPad);
    ctx.mount.addEventListener("pointerdown", this.onPointerDown);
    ctx.session.onEnd(() => (this.ended = true));
    this.raf = requestAnimationFrame(this.frame);
  }

  startPractice(): Promise<{ trials: number }> {
    this.practiceRound();
    return new Promise((resolve) => (this.practiceDone = () => resolve({ trials: 1 })));
  }
  private practiceRound() {
    this.mode = "practice";
    this.withPad = this.picks && this.ctx.pad.used();
    this.setClock(0);
    this.say("");
    this.beginPractice(this.round);
  }
  /** The game calls this when a round of the practice has ended. */
  protected practiceOver(): void {
    this.round += 1;
    this.practicePassed = this.passedPractice();
    this.clear();
    if (this.practicePassed || this.round >= PRACTICE_TRIES) {
      this.mode = "waiting";
      this.say("");
      this.practiceDone?.();
      this.practiceDone = null;
    } else {
      this.mode = "between";
      this.setClock(0);
      this.say(this.ctx.t("practice.again"));
    }
  }

  start(): void {
    this.mode = "ready";
    // Who practised with a controller plays with it, also when somebody else taps to begin.
    this.withPad ||= this.picks && this.ctx.pad.used();
    this.readySince = performance.now();
    this.say(this.ctx.t("begin"));
  }

  /** The game calls this when its last part is over: it ends right away, and the last card follows (ADR 0058). */
  protected gameOver(): void {
    this.ctx.session.contentExhausted("trial_cap");
  }

  private setClock(play: number) {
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
    this.interrupt(now);
    this.eyes.cut();
    this.setClock(now);
  }

  resume(): void {
    this.paused = false;
    this.lastFrame = 0;
    if (this.mode === "main") this.interruptions += 1;
    this.setClock(this.mode === "main" ? this.ctx.session.state.activeMs : this.base.play);
  }

  protected played(): Played {
    const all = [...this.ways.values()].reduce((a, b) => a + b, 0), most = [...this.ways].sort((a, b) => b[1] - a[1])[0];
    let input = most ? (most[1] >= all * 0.9 ? most[0] : "mixed") : null;
    // The time was for a controller and the presses were not, or the other way round: not to be compared with either.
    if (this.picks && input && (input === "controller") !== this.withPad) input = "mixed";
    return {
      practice: { tries: this.round, passed: this.practicePassed },
      input,
      interruptions: this.interruptions,
      calm: this.calm,
      screen: { width: Math.round(window.innerWidth), height: Math.round(window.innerHeight), direction: this.direction ?? directionNow() },
      frames: { ...this.frames },
    };
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    this.teardown();
  }

  private frame = (now: number) => {
    if (this.ended) return;
    this.raf = requestAnimationFrame(this.frame);
    const ms = this.lastFrame ? now - this.lastFrame : 16;
    this.lastFrame = now;
    if (this.paused) return;
    if (this.mode === "main") {
      this.frames.drawn += 1;
      if (ms > SLOW_FRAME_MS) this.frames.slow += 1;
      this.frames.longest_ms = Math.max(this.frames.longest_ms, Math.round(ms));
      const d = directionNow();
      this.direction = this.direction === null || this.direction === d ? d : "changed";
    }
    if (this.mode === "between" && this.at(now) >= BETWEEN_MS) this.practiceRound();
    this.update(this.at(now));
    this.showTime();
    this.draw(Math.min(ms, 100));
    this.drawFrame();
    // The picture that ended the game is drawn, so nothing stays behind the last card, but it was not played.
    if (this.mode === "main" && !this.ended) this.eyes.add(now, this.seen());
  };

  private onPress(way: Press["way"], browser: number, x: number, y: number) {
    if (this.paused || this.ended) return;
    if (this.mode === "ready") {
      if (performance.now() - this.readySince < BEGIN_AFTER_MS) return;
      this.say("");
      this.withPad ||= this.picks && way === "controller";
      this.ctx.session.qualifyingInteraction();
      this.mode = "main";
      this.setClock(this.ctx.session.state.activeMs);
      this.beginMain(this.base.play);
      return;
    }
    if (this.mode !== "practice" && this.mode !== "main") return;
    if (this.mode === "main") this.ways.set(way, (this.ways.get(way) ?? 0) + 1);
    this.pressedAt = browser;
    this.press({ way, t: this.at(browser), x, y });
  }
  /** The press that is being handled landed on a thing at this place across the screen, 0 to 1. */
  protected tapped(across: number): void {
    if (this.mode === "main") this.eyes.tap(this.pressedAt, across);
  }
  private onPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    const box = this.ctx.mount.getBoundingClientRect();
    this.onPress(e.pointerType === "mouse" || e.pointerType === "pen" ? e.pointerType : "touch", e.timeStamp, e.clientX - box.x, e.clientY - box.y);
  };
  /** 0 is the left edge, 1 the right one. */
  private onButton(way: Press["way"], browser: number, across: number) {
    // Between the games any button begins; in a game of two sides only a side is an answer.
    if (this.controls === "sides" && across === 0.5 && this.mode !== "ready") return;
    this.onPress(way, browser, this.ctx.mount.clientWidth * across, this.ctx.mount.clientHeight / 2);
  }
  private onKeyDown = (e: KeyboardEvent) => {
    const across = e.key === " " || e.key === "Enter" ? 0.5 : this.controls === "sides" ? { ArrowLeft: 0, ArrowRight: 1 }[e.key] : undefined;
    if (across === undefined || this.picks || this.paused || this.mode === "waiting" || this.ended) return;
    e.preventDefault();
    if (!e.repeat) this.onButton("keyboard", e.timeStamp, across);
  };
  private get picks() {
    return this.controls === "pick";
  }
  private choosable(): Spots | null {
    const s = this.picks && !this.paused && !this.ended && (this.mode === "practice" || this.mode === "main") ? this.spots() : null;
    if (s && s.key !== this.picked.key) this.picked = { key: s.key, i: null };
    return s;
  }
  /** Moves the frame, or chooses what it stands on. */
  private pick(b: PadButton) {
    const s = this.choosable(), { i } = this.picked;
    if (!s) return;
    if (LEFT_THUMB.has(b)) this.picked.i = nextSpot(s.at, i === null ? s.middle : s.at[i]!, b) ?? i;
    else if (RIGHT_THUMB.has(b) && i !== null) this.onPress("controller", performance.now(), ...s.at[i]!);
  }
  private drawFrame() {
    const s = this.picks && this.ctx.pad.used() ? this.choosable() : null, el = this.frameEl;
    el.hidden = !s;
    if (!s) return;
    const { i } = this.picked, [x, y] = i === null ? s.middle : s.at[i]!, half = i === null ? 9 : s.r + 7;
    el.style.width = el.style.height = `${2 * half}px`;
    el.style.borderRadius = i === null ? "50%" : "12px";
    el.style.transform = `translate(${x - half}px,${y - half}px)`;
  }
  /** A controller: any round button, or for two sides the left and right ones, the arrows, the stick and the front buttons. */
  private onPad = (b: PadButton) => {
    if (this.picks && this.mode !== "ready") return this.pick(b);
    const side = this.controls === "sides" ? sideOf(b) : null;
    if (side) this.onButton("controller", performance.now(), side === "left" ? 0 : 1);
    else if (RIGHT_THUMB.has(b)) this.onButton("controller", performance.now(), 0.5);
  };

  private buildDom() {
    const style = document.createElement("style");
    // physical-ok: the timer is top left for everyone and is not mirrored (ADR 0047).
    style.textContent = `
      .cg-time{position:absolute;top:16px;left:16px;z-index:2;display:flex;align-items:center;height:56px;padding:0 16px;border-radius:14px;background:rgb(14 18 38 / .88);color:#ffcf6b;font-size:30px;font-weight:700;font-variant-numeric:tabular-nums;direction:ltr;pointer-events:none}
      .cg-say{position:absolute;inset-inline:0;bottom:24px;margin-inline:auto;width:max-content;max-width:calc(100% - 32px);padding:12px 26px;border-radius:16px;background:rgb(14 18 38 / .88);color:#f4f6ff;font-size:28px;font-weight:700;text-align:center;z-index:2;pointer-events:none}
      @media (min-aspect-ratio:1/1){.cg-say.cg-aside{margin-inline:24px auto}}
      .cg-pick{position:absolute;top:0;left:0;z-index:1;box-sizing:border-box;border:4px solid #fff;box-shadow:0 0 0 3px rgb(8 12 30 / .85),inset 0 0 0 2px rgb(8 12 30 / .85);pointer-events:none}
      .cg-pick[hidden]{display:none}
      .cg-how{display:grid;grid-template-columns:1fr 1fr;gap:20px;width:100%}
      .cg-how canvas{display:block;width:100%;max-width:200px;margin-inline:auto;border-radius:20px}
      .cg-how p{margin:12px 0 0;font-size:22px;line-height:1.3}
      .cg-how strong{display:block;font-size:26px}
      @media (max-width:720px),(max-height:480px){.cg-time{height:44px;padding:0 10px;font-size:21px;top:12px;left:8px}.cg-say{font-size:20px;padding:10px 16px;bottom:14px}.cg-how{gap:12px}.cg-how p{font-size:17px;margin-top:8px}.cg-how strong{font-size:20px}.cg-how canvas{max-width:120px}}
      @media (max-height:480px){.cg-how canvas{max-width:84px}}`;
    document.head.append(style);
    const box = document.createElement("div");
    box.innerHTML = `<div class="cg-time" role="img" data-k="time"></div><div class="cg-say" aria-live="polite" data-k="say" hidden></div><div class="vh" aria-live="assertive" data-k="live"></div>`;
    this.ctx.mount.append(box);
    this.frameEl.className = "cg-pick";
    this.frameEl.hidden = true;
    this.ctx.mount.append(this.frameEl);
    this.el = Object.fromEntries([...box.querySelectorAll<HTMLElement>("[data-k]")].map((e) => [e.dataset.k, e])) as typeof this.el;
  }

  /** Pictures for the first card, each over a line of text written as "Name|what to do". */
  protected pictures(items: Array<[picture: HTMLCanvasElement, text: string]>): HTMLElement {
    const box = document.createElement("div");
    box.className = "cg-how";
    for (const [picture, words] of items) {
      const one = document.createElement("div"), text = document.createElement("p"), [name, rest] = words.split("|");
      const b = document.createElement("strong");
      b.textContent = name!;
      text.append(b, rest ?? "");
      picture.setAttribute("aria-hidden", "true");
      one.append(picture, text);
      box.append(one);
    }
    return box;
  }

  private showTime() {
    const ms = this.mode === "main" ? this.ctx.session.state.activeMs : 0;
    const left = Math.max(0, Math.ceil(this.totalSeconds() - ms / 1000)), time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    if (this.el.time.textContent === time) return;
    this.el.time.textContent = time;
    this.el.time.setAttribute("aria-label", this.ctx.t("time", { time }));
  }

  /** The line of text. With `aside` it stands clear of the picture on a wide screen, and is not read out. */
  protected say(text: string, aside = false): void {
    if (this.el.say.textContent === text && this.el.say.hidden === !text) return;
    this.el.say.hidden = !text;
    this.el.say.setAttribute("aria-live", aside ? "off" : "polite");
    this.el.say.classList.toggle("cg-aside", aside);
    this.el.say.textContent = text;
  }
  /** Read out for screen readers only. */
  protected announce(text: string): void {
    this.el.live.textContent = text;
  }
}

const directionNow = () => (window.innerWidth >= window.innerHeight ? "landscape" : "portrait");

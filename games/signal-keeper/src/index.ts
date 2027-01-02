/**
 * Signal Keeper (ADR 0051) on the eMazeBrain Game SDK. A try shows a route and takes the answer, the scene draws, and
 * this file chooses the next route: one star longer after a right answer, one shorter after two wrong ones in a row.
 * The player is never told whether an answer was right, except in the practice.
 */
import type { GameDefinition } from "@emb/game-sdk";
import { ChallengeGame, type Press, type Spots } from "@emb/game-sdk/challenge";
import type { EyeLog, Seen } from "@emb/game-sdk/eyes";
import { Try, type Phase } from "./engine.ts";
import { CALM_PARAM, manifest, SETTINGS_PARAM } from "./manifest.ts";
import { finished, nextLength, summarise, type SignalRecord, type SignalSummary, type TryRecord } from "./report.ts";
import { practiceRoutes, ROUTES_PER_LENGTH, routesOf, starAt } from "./routes.ts";
import { SignalScene } from "./scene.ts";
import { LAST_ROUTE_S, limitSeconds, signalSettings, trySeconds, type SignalSettings } from "./settings.ts";
import { strings } from "./strings.ts";

export { manifest };

export interface SignalMetrics extends Record<string, number | string | object> {
  signal: SignalRecord;
  summary: SignalSummary;
  screen: EyeLog;
}
const PASS_N = 2;

class SignalKeeper extends ChallengeGame {
  protected override readonly controls = "pick"
  private settings!: SignalSettings;
  private scene!: SignalScene;
  private tries: TryRecord[] = [];
  private current: Try | null = null;
  private phase: Phase | null = null;
  private lit: number | null = null;

  protected setup(): void {
    this.settings = signalSettings(this.ctx.params[SETTINGS_PARAM]);
    this.scene = new SignalScene(this.ctx.mount, { calm: this.calm });
  }
  protected totalSeconds = () => limitSeconds(this.settings, this.withPad);

  instructionsView(): HTMLElement {
    return this.pictures((["watch", "repeat"] as const).map((k) => [this.scene.picture(k, 320), this.ctx.t(`how.${k}`)]));
  }

  protected beginPractice(): void {
    this.tries = [];
    this.next(400);
  }
  protected passedPractice = () => this.tries.filter((t) => t.answer === "right").length >= PASS_N;
  protected beginMain(t: number): void {
    this.tries = [];
    this.next(t);
  }

  /** The next route, or the end when all tries are done or another one would not fit any more. */
  private next(t: number) {
    const done = finished(this.tries);
    if (this.mode === "practice") {
      if (done.length === 3) return this.practiceOver();
      return this.show(practiceRoutes(this.round)[done.length]!, t);
    }
    const length = nextLength(done, this.settings.start_n);
    if (done.length >= this.settings.tries || t / 1000 + trySeconds(this.settings, length, this.withPad) + LAST_ROUTE_S > this.totalSeconds()) {
      this.current = null;
      return this.gameOver();
    }
    const used = this.tries.filter((x) => x.route.length === length).length;
    this.show(routesOf(length)[used % ROUTES_PER_LENGTH]!, t);
  }
  private show(route: number[], t: number) {
    this.current = new Try(route, t, this.settings);
    this.tries.push(this.current.record);
    this.phase = null;
  }

  protected update(t: number): void {
    this.lit = null;
    if (!this.current || (this.mode !== "practice" && this.mode !== "main")) return;
    // Session Rules allows for the longer game of a controller, so the game keeps its own end.
    if (this.mode === "main" && t / 1000 >= this.totalSeconds()) return this.gameOver();
    const { phase, star } = this.current.update(t);
    this.lit = star;
    if (phase !== this.phase) {
      this.phase = phase;
      if (phase === "dim") this.say(this.ctx.t("watch"), true);
      else if (phase === "repeat") this.say(this.ctx.t("repeat"), true);
      else if (phase === "rest") this.answered();
    }
    if (phase === "over") this.next(t);
  }
  private answered() {
    const r = this.current!.record;
    if (this.mode === "practice") return this.say(this.ctx.t(r.answer === "right" ? "practice.right" : "practice.look"), true);
    this.say(this.ctx.t("sent"), true);
    this.ctx.session.trial({ trialId: `t${this.tries.length}`, level: r.route.length, stimulusOnMs: r.lit[0]!, responseMs: null, outcome: r.answer === "right" ? "correct" : "error", tags: { answer: r.answer! } });
  }

  protected draw(ms: number): void {
    const r = this.current?.record;
    this.scene.draw(ms, { lit: this.lit, mark: !!r && this.phase === "dim", asked: r && this.phase === "repeat" ? { of: r.route.length, done: r.taps.length } : null, home: this.ended });
  }

  protected override seen(): Seen | null {
    const r = this.current?.record;
    if (this.phase === "dim") return { as: "mark", key: String(this.tries.length) };
    // A star keeps its moment until the next one lights up: the eyes may arrive when it is already dim again.
    return r && this.phase === "show" && r.lit.length ? { as: "item", key: `${this.tries.length}.${r.lit.length}`, x: this.scene.across(r.route[r.lit.length - 1]!) } : null;
  }

  protected override spots(): Spots | null {
    return this.current && this.phase === "repeat" ? { key: String(this.tries.length), ...this.scene.spots() } : null;
  }
  protected press({ t, x, y }: Press): void {
    const [a, b] = this.scene.toArea(x, y), star = starAt(a, b);
    if (!this.current?.tap(t, star, a, b)) return;
    this.scene.tap(star!);
    this.tapped(this.scene.across(star!));
  }

  protected interrupt(): void {
    this.current?.cut();
    this.clear();
  }
  protected clear(): void {
    this.lit = null;
    this.scene.clear();
  }
  protected teardown(): void {
    this.scene?.destroy();
  }

  end(): SignalMetrics {
    this.ended = true;
    this.say("");
    const signal = this.record();
    return { signal, summary: summarise(signal, this.settings), screen: this.eyes.log };
  }
  private record(): SignalRecord {
    return { v: 1, tries: this.mode === "main" ? this.tries : [], ...this.played() };
  }

  /** The player's last screen. Nothing about mistakes. */
  summary(): { title: string; lines: string[] } {
    const t = this.ctx.t;
    return { title: t("end.title"), lines: [t("end.routes", { n: finished(this.record().tries).length }), t("end.text")] };
  }
}

const game: GameDefinition = { manifest, create: () => new SignalKeeper(CALM_PARAM), strings };
export default game;

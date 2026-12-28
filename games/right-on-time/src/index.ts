/**
 * Right on Time (ADR 0054) on the eMazeBrain Game SDK. The run knows the line and the gates, the scene draws, and this
 * file connects them to the parts every short Challenge Game shares, and reads the steering. In the game a press looks
 * the same at an open and at a closed gate; only the practice gives hints.
 */
import type { GameDefinition } from "@emb/game-sdk";
import { ChallengeGame, type InputWay, type Press } from "@emb/game-sdk/challenge";
import type { EyeLog, Seen } from "@emb/game-sdk/eyes";
import { gamePlan, practicePlan } from "./course.ts";
import { Run, type Now } from "./engine.ts";
import { CALM_PARAM, manifest, SETTINGS_PARAM } from "./manifest.ts";
import { outcomeOf, passed, summarise, type OnTimeRecord, type OnTimeSummary } from "./report.ts";
import { OnTimeScene, type Look } from "./scene.ts";
import { gameFacts, LATE_S, onTimeSettings, type OnTimeSettings } from "./settings.ts";
import { strings } from "./strings.ts";

export { manifest };

export interface OnTimeMetrics extends Record<string, number | string | object> {
  ontime: OnTimeRecord;
  summary: OnTimeSummary;
  screen: EyeLog;
}
const APPEAR_S = 1.4;
/** A controller moves the ship this many track widths a second, with the stick all the way over. */
const STICK_SPEED = 0.9;
const STICK_REST = 0.15;

class RightOnTime extends ChallengeGame {
  private settings!: OnTimeSettings;
  private scene!: OnTimeScene;
  private run: Run | null = null;
  private now: Now | null = null;
  private last = 0;
  private said = "";
  private hinted = -1;
  /** Milliseconds each way of steering moved the ship along the line. */
  private steering = new Map<InputWay, number>();

  protected setup(): void {
    this.settings = onTimeSettings(this.ctx.params[SETTINGS_PARAM]);
    this.scene = new OnTimeScene(this.ctx.mount, this.calm);
    this.ctx.mount.addEventListener("pointermove", this.steer);
    this.ctx.mount.addEventListener("pointerdown", this.steer);
  }
  protected totalSeconds = () => gameFacts(this.settings).total_s;

  instructionsView(): HTMLElement {
    return this.pictures((["open", "closed"] as const).map((k) => [this.scene.picture(k, 320), this.ctx.t(`how.${k}`)]));
  }

  protected beginPractice(round: number): void {
    this.begin(new Run(practicePlan(this.settings, round), this.settings.swing_s));
  }
  protected passedPractice = () => passed(this.run!.gates, this.settings);
  protected beginMain(): void {
    this.begin(new Run(gamePlan(this.settings), this.settings.swing_s));
  }
  private begin(run: Run) {
    this.run = run;
    this.last = 0;
    this.hinted = -1;
    this.steering.clear();
  }

  private get following() {
    return this.now?.type === "line" || (this.now?.type === "intro" && this.now.part === 1);
  }
  private steer = (e: PointerEvent) => {
    if (!this.run || this.paused || !this.following) return;
    this.run.ship = this.scene.toTrack(e.clientX - this.ctx.mount.getBoundingClientRect().x);
    this.steered(e.pointerType === "mouse" || e.pointerType === "pen" ? e.pointerType : "touch");
  };
  private steered(way: InputWay) {
    if (this.now?.type === "line") this.steering.set(way, (this.steering.get(way) ?? 0) + 1);
  }
  private stick(ms: number) {
    const p = [...(navigator.getGamepads?.() ?? [])].find((x) => x?.connected);
    if (!p || !this.following) return;
    const a = p.buttons[14]?.pressed ? -1 : p.buttons[15]?.pressed ? 1 : (p.axes[0] ?? 0);
    if (Math.abs(a) < STICK_REST) return;
    this.run!.ship = Math.min(1, Math.max(0, this.run!.ship + (a * STICK_SPEED * ms) / 1000));
    this.steered("controller");
  }

  protected update(t: number): void {
    this.now = null;
    if (!this.run || (this.mode !== "practice" && this.mode !== "main")) return;
    const now = (this.now = this.run.update(t));
    this.stick(Math.min(100, t - this.last));
    this.last = t;
    if (now.type === "over") {
      if (this.mode === "practice") return this.practiceOver();
      this.report();
      return this.beginEnding(this.ctx.t("done"));
    }
    if (now.type === "intro") return this.once(`intro${now.part}`, () => this.say(this.ctx.t(`intro.${now.part}`)));
    if (now.type === "line") return this.once("line", () => this.say(""));
    this.once("gates", () => this.say(""));
    if (now.gate && now.told) this.once(`gate${now.at}`, () => this.announce(this.ctx.t(now.gate!.closed ? "closes" : "opens")));
    if (this.mode === "practice") this.hint(t);
  }
  private once(key: string, run: () => void) {
    if (this.said === key || (key === "gates" && this.said.startsWith("gate"))) return;
    this.said = key;
    run();
  }
  /** In the practice only: a word about the last gate when it did not go as asked. */
  private hint(t: number) {
    const { gates } = this.run!, i = gates.findLastIndex((g) => t >= g.due + LATE_S * 1000);
    if (i <= this.hinted) return;
    this.hinted = i;
    const is = outcomeOf(gates[i]!, gates[i - 1]);
    this.say(is === "missed" || is === "early" ? this.ctx.t("practice.open") : is === "pressed" || is === "unclear" ? this.ctx.t("practice.closed") : "", true);
  }

  protected draw(ms: number): void {
    const n = this.now, run = this.run, gates = n?.type === "gates" || (n?.type === "intro" && n.part === 2);
    const look: Look = { line: null, ship: gates || !run || !n ? 0.5 : run.ship, gate: null, mark: gates };
    if (n?.type === "line" || (n?.type === "intro" && n.part === 1)) look.line = { s: n.type === "line" ? n.s : 0, at: run!.lineAt };
    const appear_s = Math.min(APPEAR_S, this.settings.every_s - 0.1);
    if (n?.type === "gates" && n.gate && n.left_s < appear_s) look.gate = { state: !n.told ? "ahead" : n.gate.closed ? "closed" : "open", left_s: n.left_s, appear_s };
    this.scene.draw(ms, look);
  }

  /** The gates stay in the middle, so only the line says anything. */
  protected override seen(): Seen | null {
    return this.now?.type === "line" ? { as: "line", x: this.scene.across(this.run!.lineAt(this.now.s)) } : null;
  }

  protected press({ t }: Press): void {
    if (this.now?.type !== "gates") return;
    this.run!.press(t);
    this.scene.shield();
  }

  protected interrupt(t: number): void {
    this.run?.interrupt(t);
    this.clear();
  }
  protected clear(): void {
    this.now = null;
    this.said = "";
    this.scene.clear();
  }
  protected teardown(): void {
    this.ctx.mount.removeEventListener("pointermove", this.steer);
    this.ctx.mount.removeEventListener("pointerdown", this.steer);
    this.scene?.destroy();
  }

  end(): OnTimeMetrics {
    this.ended = true;
    this.say("");
    const ontime = this.record();
    return { ontime, summary: summarise(ontime, this.settings), screen: this.eyes.log };
  }
  private record(): OnTimeRecord {
    const run = this.mode === "main" || this.mode === "ending" ? this.run : null;
    const all = [...this.steering.values()].reduce((a, b) => a + b, 0), most = [...this.steering].sort((a, b) => b[1] - a[1])[0];
    return { v: 1, line: run?.line ?? { ship: [], line: [] }, steer: run && most ? (most[1] >= all * 0.9 ? most[0] : "mixed") : null, gates: run?.gates ?? [], ...this.played() };
  }

  /** The player's last screen. Nothing about mistakes. */
  summary(): { title: string; lines: string[] } {
    const t = this.ctx.t;
    return { title: t("end.title"), lines: [t("end.gates", { n: this.record().gates.filter((g) => g.drawn !== null).length }), t("end.text")] };
  }

  /** The gates as the host's trials, once, when the last one is over. */
  private report() {
    const { gates } = this.run!;
    gates.forEach((g, i) => {
      const is = outcomeOf(g, gates[i - 1]);
      if (is === "not_counted") return;
      const answered = is === "caught" || is === "pressed";
      this.ctx.session.trial({ trialId: `g${i}`, level: g.half, stimulusOnMs: g.drawn!, responseMs: answered ? g.due + g.presses[0]! - g.drawn! : null, outcome: is === "caught" || is === "left" ? "correct" : is === "missed" ? "timeout" : "error", tags: { gate: g.closed ? "closed" : "open", is } });
    });
  }
}

const game: GameDefinition = { manifest, create: () => new RightOnTime(CALM_PARAM), strings };
export default game;

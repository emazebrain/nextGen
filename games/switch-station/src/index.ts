/**
 * Switch Station (ADR 0052) on the eMazeBrain Game SDK. The run knows which box and which rule it is, the scene draws,
 * and this file connects them to the parts every short Challenge Game shares. In the game the player is never told
 * whether a box went to the right bin; in the practice a wrong one points to the sign.
 */
import type { GameDefinition } from "@emb/game-sdk";
import { ChallengeGame, type Press } from "@emb/game-sdk/challenge";
import type { EyeLog } from "@emb/game-sdk/eyes";
import { Run, type Now } from "./engine.ts";
import { CALM_PARAM, manifest, SETTINGS_PARAM } from "./manifest.ts";
import { boxOf, gamePlan, practicePlan } from "./order.ts";
import { outcomeOf, passed, summarise, type SwitchRecord, type SwitchSummary } from "./report.ts";
import { SwitchScene, type Look } from "./scene.ts";
import { gameFacts, switchSettings, type SwitchSettings } from "./settings.ts";
import { strings } from "./strings.ts";

export { manifest };

export interface SwitchMetrics extends Record<string, number | string | object> {
  switch: SwitchRecord;
  summary: SwitchSummary;
  screen: EyeLog;
}

class SwitchStation extends ChallengeGame {
  protected override readonly controls = "sides";
  private settings!: SwitchSettings;
  private scene!: SwitchScene;
  private run: Run | null = null;
  private look: Look = { rule: null, box: null };
  private said = "";

  protected setup(): void {
    this.settings = switchSettings(this.ctx.params[SETTINGS_PARAM]);
    this.scene = new SwitchScene(this.ctx.mount, { shape: this.ctx.t("sign.shape"), pattern: this.ctx.t("sign.pattern") }, getComputedStyle(this.ctx.mount).fontFamily);
  }
  protected totalSeconds = () => gameFacts(this.settings).total_s;

  instructionsView(): HTMLElement {
    return this.pictures((["shape", "pattern"] as const).map((k) => [this.scene.picture(k, 320), this.ctx.t(`how.${k}`)]));
  }

  protected beginPractice(round: number): void {
    this.run = new Run(practicePlan(this.settings, round));
  }
  protected passedPractice = () => passed(this.run!.records, this.settings);
  protected beginMain(): void {
    this.run = new Run(gamePlan(this.settings));
  }

  protected update(t: number): void {
    this.look = { rule: null, box: null };
    if (!this.run || (this.mode !== "practice" && this.mode !== "main")) return;
    const now = this.run.update(t);
    if (now.type === "over") {
      if (this.mode === "practice") return this.practiceOver();
      this.report();
      return this.beginEnding(this.ctx.t("done"));
    }
    this.look = { rule: now.type === "intro" && now.part === 3 ? null : now.rule, box: now.type === "box" && now.box ? boxOf(now.box.rule, now.box.side) : null };
    this.speak(now);
  }
  /** The rule before each part, and for screen readers every box. */
  private speak(now: Exclude<Now, { type: "over" }>) {
    const t = this.ctx.t;
    if (now.type === "intro") return this.once(`intro${now.part}`, () => this.say(t(now.part === 3 ? "intro.mixed" : now.rule === "shape" ? "intro.shape" : "intro.pattern")));
    if (!now.box) return;
    const box = boxOf(now.box.rule, now.box.side);
    this.once(`box${now.box.due}`, () => {
      this.say("");
      this.announce(`${t(`sign.${now.rule}`)}: ${t(box.shape)}, ${t(box.pattern)}`);
    });
  }
  private once(key: string, run: () => void) {
    if (this.said === key) return;
    this.said = key;
    run();
  }

  protected draw(ms: number): void {
    this.scene.draw(ms, this.look);
  }

  protected press({ t, x }: Press): void {
    const side = x < this.ctx.mount.clientWidth / 2 ? "left" : "right", box = this.run?.press(t, side);
    if (!box) return;
    this.scene.send(boxOf(box.rule, box.side), side);
    if (this.mode === "practice" && side !== box.side) this.say(this.ctx.t("practice.look"), true);
  }

  protected interrupt(t: number): void {
    this.run?.interrupt(t);
    this.clear();
  }
  protected clear(): void {
    this.look = { rule: null, box: null };
    this.said = "";
    this.scene.clear();
  }
  protected teardown(): void {
    this.scene?.destroy();
  }

  end(): SwitchMetrics {
    this.ended = true;
    this.say("");
    const record = this.record();
    return { switch: record, summary: summarise(record, this.settings), screen: this.eyes.log };
  }
  private record(): SwitchRecord {
    return { v: 1, boxes: this.run && (this.mode === "main" || this.mode === "ending") ? this.run.records : [], ...this.played() };
  }

  /** The player's last screen. Nothing about mistakes. */
  summary(): { title: string; lines: string[] } {
    const t = this.ctx.t;
    return { title: t("end.title"), lines: [t("end.boxes", { n: this.record().boxes.filter((b) => b.answer).length }), t("end.text")] };
  }

  /** The answers as the host's trials, once, when the last box is over. */
  private report() {
    this.run!.records.forEach((b, i) => {
      const is = outcomeOf(b);
      if (is === "not_counted") return;
      this.ctx.session.trial({ trialId: `b${i}`, level: b.part, stimulusOnMs: b.drawn!, responseMs: b.ms, outcome: is === "right" ? "correct" : is === "none" ? "timeout" : "error", tags: { rule: b.rule, changed: String(b.changed) } });
    });
  }
}

const game: GameDefinition = { manifest, create: () => new SwitchStation(CALM_PARAM), strings };
export default game;

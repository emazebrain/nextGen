/**
 * Crowded Sky (ADR 0053) on the eMazeBrain Game SDK. The run knows which satellites are there, the scene draws, and this
 * file connects them to the parts every short Challenge Game shares. In the game a tap looks the same whether it was
 * right or not; in the practice a wrong one gets a hint.
 */
import type { GameDefinition } from "@emb/game-sdk";
import { ChallengeGame, type Press, type Spots } from "@emb/game-sdk/challenge";
import type { EyeLog, Seen } from "@emb/game-sdk/eyes";
import { hitOf } from "@emb/game-sdk/places";
import { Run } from "./engine.ts";
import { CALM_PARAM, manifest, SETTINGS_PARAM } from "./manifest.ts";
import { kindOf, outcomeOf, passed, summarise, targetOf, type CrowdedRecord, type CrowdedSummary } from "./report.ts";
import { CrowdedScene, type Look, type Sign } from "./scene.ts";
import { crowdedSettings, forController, gameFacts, type CrowdedSettings } from "./settings.ts";
import { fits, gamePlan, practicePlan, rulesOf, THINGS } from "./sky.ts";
import { strings } from "./strings.ts";

export { manifest };

export interface CrowdedMetrics extends Record<string, number | string | object> {
  crowded: CrowdedRecord;
  summary: CrowdedSummary;
  screen: EyeLog;
}
const DARK: Look = { sign: null, mark: false, items: null, tapped: null };

class CrowdedSky extends ChallengeGame {
  protected override readonly controls = "pick"
  private settings!: CrowdedSettings;
  private scene!: CrowdedScene;
  private run: Run | null = null;
  private look = DARK;
  private said = "";

  protected setup(): void {
    this.settings = crowdedSettings(this.ctx.params[SETTINGS_PARAM]);
    this.scene = new CrowdedScene(this.ctx.mount, this.settings.items_n, rulesOf(this.settings.signs_n), practicePlan(this.settings, 0).skies[0]!.target, this.words, getComputedStyle(this.ctx.mount).fontFamily);
  }
  private words = (sign: Sign): string => {
    const t = this.ctx.t;
    if (typeof sign !== "number") return t(`sign.${sign}`);
    const { shape, pattern } = THINGS[sign]!;
    return t(`look.${pattern}`, { shape: t(`sign.${shape}`).toLowerCase() });
  };
  protected totalSeconds = () => gameFacts(this.timed()).total_s;
  private timed = () => (this.withPad ? forController(this.settings) : this.settings);

  instructionsView(): HTMLElement {
    return this.pictures((["find", "sign"] as const).map((k) => [this.scene.picture(k, 320), this.ctx.t(`how.${k}`)]));
  }

  protected beginPractice(round: number): void {
    this.scene.setPractice(true);
    this.run = new Run(practicePlan(this.timed(), round, this.withPad));
  }
  protected passedPractice = () => passed(this.run!, this.settings);
  protected beginMain(): void {
    this.scene.setPractice(false);
    this.run = new Run(gamePlan(this.timed()));
  }

  protected update(t: number): void {
    this.look = DARK;
    if (!this.run || (this.mode !== "practice" && this.mode !== "main")) return;
    const now = this.run.update(t, this.scene.wide);
    if (now.type === "over") {
      if (this.mode === "practice") return this.practiceOver();
      this.report();
      return this.gameOver();
    }
    if (now.type === "intro") {
      this.look = { ...DARK, sign: now.part === 1 ? now.target : "striped" };
      return this.once(`intro${now.part}`, this.ctx.t(`intro.${now.part}`));
    }
    if (now.type === "mark") this.look = { ...DARK, sign: now.target, mark: true, show: this.settings.looks_n > 1 };
    else if (now.type === "sky") this.look = { sign: now.target, mark: false, items: now.items, tapped: now.tapped };
    else {
      this.look = { sign: now.rule, mark: false, items: now.items, tapped: null };
      return this.once(`round${now.at}`, "");
    }
    this.once(now.type === "sky" ? `sky${now.at}` : "mark", "");
  }
  private once(key: string, text: string) {
    if (this.said === key) return;
    this.said = key;
    this.say(text);
  }

  protected draw(ms: number): void {
    this.scene.draw(ms, this.look);
  }

  /** Part 1 is a search. In part 2 the eyes go straight to the one satellite the sign asks for. */
  protected override seen(): Seen | null {
    if (this.look.mark) return { as: "mark", key: this.said };
    const { sign, items, tapped } = this.look;
    if (sign === null || !items) return null;
    const wanted = (kind: number, i: number) => (typeof sign === "number" ? kind === sign && !tapped?.has(i) : fits(kind, sign));
    return { as: typeof sign === "number" ? "search" : "find", key: this.said, things: items.map((item, i) => ({ x: this.scene.across(item), wanted: wanted(item[0], i) })) };
  }

  protected override spots(): Spots | null {
    return this.look.items && { key: this.said, ...this.scene.spots(this.look.items) };
  }
  protected press({ t, x, y }: Press): void {
    const run = this.run;
    if (!run) return;
    const at = this.scene.toSky(x, y), items = run.items, i = hitOf(items, at.x, at.y, at.w, at.h, at.reach), kind = run.tap(t, i);
    if (kind === null) return;
    this.scene.send(items[i!]!);
    this.tapped(this.scene.across(items[i!]!));
    if (this.mode !== "practice") return;
    const { sign } = this.look;
    if (typeof sign === "number") this.say(kind === sign ? "" : this.ctx.t("practice.look", { what: this.words(sign) }), true);
    else if (sign && !fits(kind, sign)) this.say(this.ctx.t("practice.sign"), true);
  }

  protected interrupt(): void {
    this.run?.interrupt();
    this.clear();
  }
  protected clear(): void {
    this.look = DARK;
    this.said = "";
    this.scene.clear();
  }
  protected teardown(): void {
    this.scene?.destroy();
  }

  end(): CrowdedMetrics {
    this.ended = true;
    this.say("");
    const crowded = this.record();
    return { crowded, summary: summarise(crowded, this.settings), screen: this.eyes.log };
  }
  private record(): CrowdedRecord {
    const run = this.mode === "main" ? this.run : null;
    return { v: 1, skies: run?.skies ?? [], rounds: run?.rounds ?? [], ...this.played() };
  }

  /** The player's last screen. Nothing about mistakes. */
  summary(): { title: string; lines: string[] } {
    const t = this.ctx.t, s = summarise(this.record(), this.settings);
    return { title: t("end.title"), lines: [t("end.found", { n: s.skies.found + s.rounds.right }), t("end.text")] };
  }

  /** The host's trials, once, when the last round is over: each sky as a whole, and each round. */
  private report() {
    const { skies, rounds } = this.run!, { session } = this.ctx;
    skies.forEach((s, i) => {
      if (s.cut || s.drawn === null) return;
      const missed = s.items.some(([kind], k) => kind === targetOf(s) && !s.taps.some(([, a]) => a === k));
      session.trial({ trialId: `s${i}`, level: 1, stimulusOnMs: s.drawn, responseMs: null, outcome: missed ? "timeout" : "correct", tags: { part: "sky" } });
    });
    rounds.forEach((r, i) => {
      const is = outcomeOf(r);
      if (is === "not_counted") return;
      session.trial({ trialId: `r${i}`, level: 2, stimulusOnMs: r.drawn!, responseMs: r.ms, outcome: is === "right" ? "correct" : is === "none" ? "timeout" : "error", tags: { part: "round", rule: r.rule, changed: String(r.changed), tapped: String(kindOf(r)) } });
    });
  }
}

const game: GameDefinition = { manifest, create: () => new CrowdedSky(CALM_PARAM), strings };
export default game;

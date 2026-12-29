/**
 * Rock or Rocket (ADR 0050) on the eMazeBrain Game SDK. The run decides which object a press belongs to, the scene
 * draws, and this file connects them to the parts every short Challenge Game shares (ADR 0051). The game shows its
 * own timer (`ownHud`), top left for everyone, as in Rider on a Storm.
 */
import type { GameDefinition } from "@emb/game-sdk";
import { ChallengeGame, type Press } from "@emb/game-sdk/challenge";
import type { EyeLog } from "@emb/game-sdk/eyes";
import { Run, type RunEvent } from "./engine.ts";
import { CALM_PARAM, manifest, SETTINGS_PARAM } from "./manifest.ts";
import { gameOrder, mainEnds, practiceOrder, type Kind } from "./order.ts";
import { outcomeOf, passed, summarise, type RockRecord, type RockSummary } from "./report.ts";
import { RockScene } from "./scene.ts";
import { gameFacts, rockSettings, type RockSettings } from "./settings.ts";
import { strings } from "./strings.ts";

export { manifest };

export interface RockMetrics extends Record<string, number | string | object> {
  rock: RockRecord;
  summary: RockSummary;
  /** When the game was on, and nothing else: its objects are too near the middle to tell where the eyes go (ADR 0062). */
  screen: EyeLog;
}

class RockOrRocket extends ChallengeGame {
  private settings!: RockSettings;
  private scene!: RockScene;
  private run = new Run([]);
  private runEnds = 0;

  protected setup(): void {
    this.settings = rockSettings(this.ctx.params[SETTINGS_PARAM]);
    try {
      this.scene = new RockScene(this.ctx.mount, { calm: this.calm });
    } catch {
      throw new Error(this.ctx.t("no3d"));
    }
  }
  protected totalSeconds = () => gameFacts(this.settings).total_s;

  instructionsView(): HTMLElement {
    return this.pictures((["rock", "rocket"] as const).map((k) => [this.scene.picture(k, 320), this.ctx.t(`how.${k}`)]));
  }

  protected beginPractice(round: number): void {
    const p = practiceOrder(this.settings, round);
    this.run = new Run(p.objects);
    this.runEnds = p.ends;
  }
  protected passedPractice = () => passed(this.run.records, this.settings);

  protected beginMain(): void {
    this.run = new Run(gameOrder(this.settings));
    this.runEnds = mainEnds(this.settings);
  }

  protected update(t: number): void {
    if (this.mode !== "practice" && this.mode !== "main") return;
    this.run.update(t).forEach(this.show);
    if (t < this.runEnds) return;
    if (this.mode === "practice") return this.practiceOver();
    this.report();
    this.gameOver();
  }
  protected draw(ms: number): void {
    this.scene.draw(ms);
  }

  private show = (e: RunEvent) => {
    if (e.type === "show") {
      this.scene.show(e.object.kind, e.object.place);
      if (this.mode === "practice") this.say(e.object.block === 0 ? this.ctx.t(`practice.${e.object.kind}`) : "", true);
      this.announce(this.ctx.t(e.object.kind));
    } else if (e.type === "hide") this.scene.leave(e.object.kind as Kind);
  };

  protected press({ t }: Press): void {
    const e = this.run.press(t);
    if (e?.type !== "press" || !e.first) return;
    const gone = e.object.hidden !== null && !(e.object.kind === "rock" && e.object.hidden === Math.round(t));
    this.scene.press(e.object.kind, e.object.place, !gone);
  }

  protected interrupt(t: number): void {
    this.run.interrupt(t);
    this.scene.clear();
  }
  protected clear(): void {
    this.scene.clear();
  }
  protected teardown(): void {
    this.scene?.destroy();
  }

  end(): RockMetrics {
    this.ended = true;
    this.say("");
    const rock = this.record();
    return { rock, summary: summarise(rock, this.settings), screen: this.eyes.log };
  }
  private record(): RockRecord {
    return { v: 1, objects: this.mode === "main" ? this.run.records : [], ...this.played() };
  }

  /** The player's last screen: how many rocks they broke and a kind word. Nothing about mistakes. */
  summary(): { title: string; lines: string[] } {
    const t = this.ctx.t, r = this.record();
    const n = r.objects.filter((o, i) => outcomeOf(o, r.objects[i - 1]) === "hit").length;
    return { title: t("end.title"), lines: [t("end.rocks", { n }), t("end.text")] };
  }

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
}

const game: GameDefinition = { manifest, create: () => new RockOrRocket(CALM_PARAM), strings };
export default game;

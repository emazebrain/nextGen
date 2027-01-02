/**
 * Star Route (ADR 0055) on the eMazeBrain Game SDK. The run knows the charts and where the fuel is, the scene draws, and
 * this file connects them to the parts every short Challenge Game shares. In the game nothing says that a mark was
 * wrong or that a star was used before; the practice gives hints.
 */
import type { GameDefinition } from "@emb/game-sdk";
import { ChallengeGame, type Press, type Spots } from "@emb/game-sdk/challenge";
import type { EyeLog, Seen } from "@emb/game-sdk/eyes";
import { hitOf } from "@emb/game-sdk/places";
import { FUEL, gamePlan, practicePlan } from "./charts.ts";
import { Run, type Now } from "./engine.ts";
import { CALM_PARAM, manifest, SETTINGS_PARAM } from "./manifest.ts";
import { passed, summarise, type StarRecord, type StarSummary } from "./report.ts";
import { StarScene, type Look } from "./scene.ts";
import { gameFacts, starSettings, type StarSettings } from "./settings.ts";
import { strings } from "./strings.ts";

export { manifest };

export interface StarMetrics extends Record<string, number | string | object> {
  star: StarRecord;
  summary: StarSummary;
  screen: EyeLog;
}
const DARK: Look = { sign: false, mark: false, chart: null, stars: null, tank: null };

class StarRoute extends ChallengeGame {
  protected override readonly controls = "pick"
  private settings!: StarSettings;
  private scene!: StarScene;
  private run: Run | null = null;
  private now: Now | null = null;
  private said = "";

  protected setup(): void {
    this.settings = starSettings(this.ctx.params[SETTINGS_PARAM]);
    this.scene = new StarScene(this.ctx.mount, this.ctx.t("sign"), getComputedStyle(this.ctx.mount).fontFamily);
  }
  protected totalSeconds = () => gameFacts(this.settings, this.withPad).total_s;

  instructionsView(): HTMLElement {
    return this.pictures((["sign", "stars"] as const).map((k) => [this.scene.picture(k, 320), this.ctx.t(`how.${k}`)]));
  }

  protected beginPractice(round: number): void {
    this.scene.setPractice(true);
    this.run = new Run(practicePlan(round, this.withPad));
  }
  protected passedPractice = () => passed(this.run!, this.settings);
  protected beginMain(): void {
    this.scene.setPractice(false);
    this.run = new Run(gamePlan(this.settings, this.withPad));
  }

  protected update(t: number): void {
    this.now = null;
    if (!this.run || (this.mode !== "practice" && this.mode !== "main")) return;
    const now = this.run.update(t, this.scene.wide);
    if (now.type === "over") {
      if (this.mode === "practice") return this.practiceOver();
      this.report();
      return this.gameOver();
    }
    this.now = now;
    if (now.type === "intro") this.once(`intro${now.part}`, this.ctx.t(`intro.${now.part}`));
    else if (now.type === "ready") this.once(`ready${now.at}`, this.ctx.t("ready", { n: now.stars }));
    else this.once(now.type === "mark" ? "mark" : `${now.type}${now.at}`, "");
  }
  private once(key: string, text: string) {
    if (this.said === key) return;
    this.said = key;
    this.say(text);
  }

  protected draw(): void {
    const n = this.now, look = { ...DARK };
    if (n?.type === "intro" && n.part === 1) look.sign = true;
    if (n?.type === "mark") Object.assign(look, { sign: true, mark: true });
    if (n?.type === "chart") Object.assign(look, { sign: true, chart: { signs: n.signs, marked: n.marked } });
    if (n?.type === "ready") look.tank = { of: n.stars, full: 0 };
    if (n?.type === "stars") Object.assign(look, { stars: { places: n.stars, open: n.open }, tank: { of: n.stars.length, full: n.fuel } });
    this.scene.draw(look);
  }

  /** The charts only: in the memory part nothing says where to look before the tap. */
  protected override seen(): Seen | null {
    const n = this.now;
    return n?.type === "mark" ? { as: "mark", key: "" } : n?.type === "chart" ? { as: "search", key: String(n.at), things: n.signs.map((s, i) => ({ x: this.scene.across(s), wanted: s[0] === FUEL && !n.marked.has(i) })) } : null;
  }

  protected override spots(): Spots | null {
    const n = this.now;
    return n?.type === "chart" ? { key: `chart${n.at}`, ...this.scene.spots(n.signs, true) } : n?.type === "stars" ? { key: `stars${n.at}`, ...this.scene.spots(n.stars, false) } : null;
  }
  protected press({ t, x, y }: Press): void {
    const run = this.run;
    if (!run || !this.now) return;
    const things = run.things, at = this.scene.toArea(x, y, this.now.type === "chart" ? things.length : null), i = hitOf(things, at.x, at.y, at.w, at.h, at.reach), did = run.tap(t, i);
    if (!did) return;
    this.tapped(this.scene.across(things[i!]!));
    if ("open" in did) this.announce(this.ctx.t(did.open === "fuel" ? "fuel" : "empty"));
    if (this.mode !== "practice") return;
    if ("mark" in did) this.say(did.mark === FUEL ? "" : this.ctx.t("practice.sign"), true);
    else this.say(did.open === "used" ? this.ctx.t("practice.used") : did.open === "again" ? this.ctx.t("practice.again_star") : "", true);
  }

  protected interrupt(): void {
    this.run?.interrupt();
    this.clear();
  }
  protected clear(): void {
    this.now = null;
    this.said = "";
  }
  protected teardown(): void {
    this.scene?.destroy();
  }

  end(): StarMetrics {
    this.ended = true;
    this.say("");
    const star = this.record();
    return { star, summary: summarise(star, this.settings), screen: this.eyes.log };
  }
  private record(): StarRecord {
    const run = this.mode === "main" ? this.run : null;
    return { v: 1, charts: run?.charts ?? [], rounds: run?.rounds ?? [], ...this.played() };
  }

  /** The player's last screen. Nothing about mistakes. */
  summary(): { title: string; lines: string[] } {
    const t = this.ctx.t;
    return { title: t("end.title"), lines: [t("end.fuel", { n: summarise(this.record(), this.settings).rounds.reduce((a, r) => a + r.fuel, 0) }), t("end.text")] };
  }

  /** The host's trials, once, when the search is over: each chart and each round as a whole. */
  private report() {
    const { charts, rounds } = this.run!, { session } = this.ctx, sums = summarise(this.run!, this.settings).rounds;
    charts.forEach((c, i) => {
      if (c.cut || c.drawn === null) return;
      const missed = c.signs.some(([kind], k) => kind === FUEL && !c.taps.some(([, a]) => a === k));
      session.trial({ trialId: `c${i}`, level: 1, stimulusOnMs: c.drawn, responseMs: null, outcome: missed ? "timeout" : "correct", tags: { part: "chart" } });
    });
    rounds.forEach((r, i) => {
      if (r.drawn === null) return;
      const s = sums[i]!;
      session.trial({ trialId: `r${i}`, level: s.stars, stimulusOnMs: r.drawn, responseMs: null, outcome: !s.finished ? "timeout" : s.returns ? "error" : "correct", tags: { part: "stars" } });
    });
  }
}

const game: GameDefinition = { manifest, create: () => new StarRoute(CALM_PARAM), strings };
export default game;

/** What more than one game of a set measures, side by side and never added up (ADR 0050 to 0055). */
import { Alert, Card } from "@emb/ui";
import type { ChallengeGameId } from "@emb/challenge";
import { summarise as summariseCrowded } from "@emb/game-crowded-sky/report";
import { crowdedSettings } from "@emb/game-crowded-sky/settings";
import { summarise as summariseRide } from "@emb/game-rider-on-a-storm/report";
import { summarise as summariseOnTime } from "@emb/game-right-on-time/report";
import { onTimeSettings } from "@emb/game-right-on-time/settings";
import { summarise as summariseRock } from "@emb/game-rock-or-rocket/report";
import { rockSettings } from "@emb/game-rock-or-rocket/settings";
import { summarise as summariseSignal } from "@emb/game-signal-keeper/report";
import { signalSettings } from "@emb/game-signal-keeper/settings";
import { summarise as summariseStar } from "@emb/game-star-route/report";
import { starSettings } from "@emb/game-star-route/settings";
import { summarise as summariseSwitch } from "@emb/game-switch-station/report";
import { switchSettings } from "@emb/game-switch-station/settings";
import type { ChallengeSet } from "../../../api/challenge.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { useFormat } from "./figures.tsx";
import { StackTable, doneOf } from "./shared.tsx";

const SHARED = ["steering", "finding", "memory", "holding", "switching", "reaction", "steady", "left", "right"] as const;
/** A measure as it is shown. Null = too few to tell; missing = not a measure of this game. */
type Shared = Partial<Record<(typeof SHARED)[number], string | null>>;

function useShared() {
  const t = useT();
  const f = useFormat();
  const ms = (v: number | null) => (v === null ? null : f.ms(v)), of = (enough: boolean, n: number, all: number) => (enough && all ? t("challenge.of", { n, of: all }) : null);
  return (set: ChallengeSet, g: ChallengeGameId): Shared => {
    const m = doneOf(set, g)?.metrics, body = set.rules[g]?.body;
    if (m?.ride) {
      const { reactions: r, reactions_by_side: by, off_line } = summariseRide(m.ride);
      return { steering: off_line === null ? null : f.fine(off_line), reaction: ms(r.median_ms), steady: r.spread_ms === null ? null : `±${f.ms(r.spread_ms)}`, left: ms(by.left.median_ms), right: ms(by.right.median_ms) };
    }
    if (m?.rock) {
      const s = summariseRock(m.rock, rockSettings(body));
      return { holding: of(s.enough.rockets, s.rockets.pressed, s.rockets.judged), reaction: ms(s.median_ms), steady: s.spread_ms === null ? null : `±${f.ms(s.spread_ms)}`, left: ms(s.left.median_ms), right: ms(s.right.median_ms) };
    }
    if (m?.switch) {
      // How long sorting takes with mixed rules. Its sides are the bins, not where something appeared.
      const s = summariseSwitch(m.switch, switchSettings(body));
      return { reaction: ms(s.mixed.median_ms), switching: of(s.enough, s.mixed.right, s.mixed.judged) };
    }
    if (m?.crowded) {
      const s = summariseCrowded(m.crowded, crowdedSettings(body));
      return { finding: of(s.enough.skies, s.skies.found, s.skies.targets), switching: of(s.enough.rounds, s.rounds.right, s.rounds.judged) };
    }
    if (m?.ontime) {
      const s = summariseOnTime(m.ontime, onTimeSettings(body));
      return { steering: s.off_line === null ? null : f.fine(s.off_line), holding: of(s.enough, s.all.pressed, s.all.closed) };
    }
    if (m?.signal) {
      const s = summariseSignal(m.signal, signalSettings(body));
      return { memory: s.span === null ? null : t("signal.shared", { n: f.num(s.span, 1) }) };
    }
    if (m?.star) {
      const s = summariseStar(m.star, starSettings(body));
      return { finding: of(s.enough.charts, s.signs.found, s.signs.targets), memory: s.enough.memory ? t("star.shared", { n: s.returns }) : null };
    }
    return {};
  };
}

export function SharedMeasures({ set, games }: { set: ChallengeSet; games: ChallengeGameId[] }) {
  const t = useT();
  const { locale } = usePrefs();
  const sharedOf = useShared();
  const all = games.map((g) => ({ g, values: sharedOf(set, g) }));
  // Only what at least two of the games in this set measure, and only the games that measure any of it.
  const rows = SHARED.filter((k) => all.filter(({ values }) => k in values).length > 1), parts = all.filter(({ values }) => rows.some((k) => k in values));
  if (!rows.length) return null;
  return (
    <section aria-labelledby="shared-measures">
      <Card>
        <h2 id="shared-measures" className="app-cardtitle">
          {t("challenge.shared")}
        </h2>
        <StackTable
          caption={t("challenge.shared")}
          head={[t("challenge.measure"), ...parts.map(({ g }) => localText(CHALLENGE_ENTRIES[g].manifest.name, locale))]}
          rows={rows.map((k) => ({ key: k, cells: [t(`challenge.shared.${k}` as MessageId), ...parts.map(({ values: { [k]: v } }) => (v === undefined ? "–" : (v ?? t("challenge.tooFew"))))] }))}
        />
        <Alert tone="info">{t("challenge.shared.hint")}</Alert>
      </Card>
    </section>
  );
}

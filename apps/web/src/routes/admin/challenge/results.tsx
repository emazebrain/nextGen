/**
 * The results of one set (ADR 0047, 0050): one part for each game, then the measures that more than one of them has,
 * side by side and never added up. Results and changes only; nothing here says why, or anything about the brain.
 */
import type { ReactNode } from "react";
import { useParams } from "react-router";
import { Alert, Card, Chip, MazeLoader, PageHeader } from "@emb/ui";
import { isChallengeGame, type ChallengeGameId, type ResultRules } from "@emb/challenge";
import { summarise as summariseRide } from "@emb/game-rider-on-a-storm/report";
import { summarise as summariseRock } from "@emb/game-rock-or-rocket/report";
import { rockSettings } from "@emb/game-rock-or-rocket/settings";
import type { Group } from "@emb/game-sdk/stats";
import { summarise as summariseCrowded, type Found } from "@emb/game-crowded-sky/report";
import { crowdedSettings } from "@emb/game-crowded-sky/settings";
import { summarise as summariseSwitch } from "@emb/game-switch-station/report";
import { switchSettings } from "@emb/game-switch-station/settings";
import { useChallengeSet, useChallengeSets, type ChallengeSet } from "../../../api/challenge.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { useTitle } from "../../../lib/title.ts";
import { LoadError } from "../../shared.tsx";
import { BackLink, NoticeBar, useFlash } from "../common.tsx";
import { useFormat } from "./figures.tsx";
import { RiderChips, RiderPart } from "./rider-results.tsx";
import { GameChips, GamePart } from "./game-results.tsx";
import { rockView } from "./rock-results.tsx";
import { signalView } from "./signal-results.tsx";
import { switchView } from "./switch-results.tsx";
import { crowdedView } from "./crowded-results.tsx";
import { StackTable, VersionChip, doneOf, useWhen } from "./shared.tsx";

/** The short games, whose results are built from the same parts. */
const PARTS: Record<Exclude<ChallengeGameId, "rider-on-a-storm">, (p: { set: ChallengeSet; all: ChallengeSet[] }) => ReactNode> = {
  "rock-or-rocket": (p) => <GamePart view={rockView} {...p} />,
  "signal-keeper": (p) => <GamePart view={signalView} {...p} />,
  "switch-station": (p) => <GamePart view={switchView} {...p} />,
  "crowded-sky": (p) => <GamePart view={crowdedView} {...p} />,
};

export function ChallengeResultsPage() {
  const t = useT();
  const { locale } = usePrefs();
  const when = useWhen();
  const { id = "" } = useParams();
  const q = useChallengeSet(id), sets = useChallengeSets();
  const [notice] = useFlash();
  useTitle(t("challenge.results"));
  if (q.isPending || sets.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const set = q.data.set, all = sets.data ?? [], games = set.games.filter(isChallengeGame);
  const first = (q.data.current_results_rules as unknown as ResultRules).first;
  return (
    <div className="app-page chal-results">
      <BackLink to="/admin/challenge">{t("challenge.title")}</BackLink>
      <PageHeader title={t("challenge.results.of", { n: set.demo_patient })} description={t("challenge.results.when", { when: when(set.started_at), name: set.started_by_name })} />
      <NoticeBar notice={notice} />
      <div className="chal-stack">
        {games.map((g) => (
          <section key={g} aria-labelledby={`game-${g}`}>
            <h2 id={`game-${g}`} className="chal-results__game">
              {localText(CHALLENGE_ENTRIES[g].manifest.name, locale)}
            </h2>
            <div className="chal-chips chal-results__chips">
              <VersionChip version={set.rules[g]?.version ?? null} />
              {set.is_draft && <Chip tone="warning">{t("challenge.draftRun")}</Chip>}
              {g === "rider-on-a-storm" ? <RiderChips ride={doneOf(set, g)?.metrics.ride} /> : <GameChips metrics={doneOf(set, g)?.metrics} />}
            </div>
            {g === "rider-on-a-storm" ? <RiderPart set={set} all={all} first={first} /> : PARTS[g]({ set, all })}
          </section>
        ))}
        <SharedMeasures set={set} games={games} />
      </div>
    </div>
  );
}

const SHARED = ["finding", "switching", "reaction", "steady", "left", "right"] as const;
type Counted = Found | Group;
/** What a game has of the measures that several games share: a time in milliseconds, or how many of how many. */
function sharedOf(set: ChallengeSet, g: ChallengeGameId): Partial<Record<(typeof SHARED)[number], number | Counted | null>> {
  const m = doneOf(set, g)?.metrics;
  if (m?.ride) {
    const s = summariseRide(m.ride);
    return { reaction: s.reactions.median_ms, steady: s.reactions.spread_ms, left: s.reactions_by_side.left.median_ms, right: s.reactions_by_side.right.median_ms };
  }
  if (m?.rock) {
    const s = summariseRock(m.rock, rockSettings(set.rules[g]?.body));
    return { reaction: s.median_ms, steady: s.spread_ms, left: s.left.median_ms, right: s.right.median_ms };
  }
  // How long sorting takes with mixed rules. Its sides are the bins, not where something appeared.
  if (m?.switch) {
    const s = summariseSwitch(m.switch, switchSettings(set.rules[g]?.body));
    return { reaction: s.mixed.median_ms, switching: s.enough ? s.mixed : null };
  }
  if (m?.crowded) {
    const s = summariseCrowded(m.crowded, crowdedSettings(set.rules[g]?.body));
    return { finding: s.enough.skies ? s.skies : null, switching: s.enough.rounds ? s.rounds : null };
  }
  return {};
}
function SharedMeasures({ set, games }: { set: ChallengeSet; games: ChallengeGameId[] }) {
  const t = useT();
  const f = useFormat();
  const { locale } = usePrefs();
  const all = games.map((g) => ({ g, values: sharedOf(set, g) }));
  // Only what at least two of the games in this set measure, and only the games that measure any of it.
  const rows = SHARED.filter((k) => all.filter(({ values }) => k in values).length > 1), parts = all.filter(({ values }) => rows.some((k) => k in values));
  if (!rows.length) return null;
  const show = (k: (typeof SHARED)[number], v: number | Counted | null | undefined) => {
    if (v === undefined) return "–";
    if (v === null) return t("challenge.tooFew");
    if (typeof v === "object") return "found" in v ? t("challenge.of", { n: v.found, of: v.targets }) : t("challenge.of", { n: v.right, of: v.judged });
    return k === "steady" ? `±${f.ms(v)}` : f.ms(v);
  };
  return (
    <section aria-labelledby="shared-measures">
      <Card>
        <h2 id="shared-measures" className="app-cardtitle">
          {t("challenge.shared")}
        </h2>
        <StackTable
          caption={t("challenge.shared")}
          head={[t("challenge.measure"), ...parts.map(({ g }) => localText(CHALLENGE_ENTRIES[g].manifest.name, locale))]}
          rows={rows.map((k) => ({ key: k, cells: [t(`challenge.shared.${k}` as MessageId), ...parts.map(({ values }) => show(k, values[k]))] }))}
        />
        <Alert tone="info">{t("challenge.shared.hint")}</Alert>
      </Card>
    </section>
  );
}

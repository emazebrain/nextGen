/**
 * The results of one set (ADR 0047, 0050): one part for each game, then the measures that more than one of them has,
 * side by side and never added up. Results and changes only; nothing here says why, or anything about the brain.
 */
import type { ReactNode } from "react";
import { useParams } from "react-router";
import { Alert, Card, Chip, MazeLoader, PageHeader } from "@emb/ui";
import { isChallengeGame, type ChallengeGameId, type ResultRules } from "@emb/challenge";
import { useChallengeSet, useChallengeSets, type ChallengeSet } from "../../../api/challenge.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { useTitle } from "../../../lib/title.ts";
import { LoadError } from "../../shared.tsx";
import { BackLink, NoticeBar, useFlash } from "../common.tsx";
import { RiderChips, RiderPart } from "./rider-results.tsx";
import { GameChips, GamePart } from "./game-results.tsx";
import { rockView } from "./rock-results.tsx";
import { signalView } from "./signal-results.tsx";
import { switchView } from "./switch-results.tsx";
import { starView } from "./star-results.tsx";
import { crowdedView } from "./crowded-results.tsx";
import { ontimeView } from "./ontime-results.tsx";
import { SharedMeasures } from "./shared-measures.tsx";
import { VersionChip, doneOf, useWhen } from "./shared.tsx";

/** The short games, whose results are built from the same parts. */
const PARTS: Record<Exclude<ChallengeGameId, "rider-on-a-storm">, (p: { set: ChallengeSet; all: ChallengeSet[] }) => ReactNode> = {
  "rock-or-rocket": (p) => <GamePart view={rockView} {...p} />,
  "signal-keeper": (p) => <GamePart view={signalView} {...p} />,
  "switch-station": (p) => <GamePart view={switchView} {...p} />,
  "crowded-sky": (p) => <GamePart view={crowdedView} {...p} />,
  "right-on-time": (p) => <GamePart view={ontimeView} {...p} />,
  "star-route": (p) => <GamePart view={starView} {...p} />,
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

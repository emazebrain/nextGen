/**
 * What the results of the short Challenge Games share (ADR 0051): how the game was played, the earlier game it can
 * stand beside or why it can't, and the cards. Each game adds its own measures. It describes and gives no reasons.
 */
import type { ReactNode } from "react";
import { Alert, Card, Chip } from "@emb/ui";
import { sameSettings, type ChallengeGameId } from "@emb/challenge";
import type { Played } from "@emb/game-sdk/challenge";
import type { ChallengeResult, ChallengeSet } from "../../../api/challenge.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { useT, type MessageId } from "../../../i18n/index.tsx";
import { EyesCard } from "./eyes.tsx";
import { Figures, useFormat, type Row } from "./figures.tsx";
import { doneOf, useWhen } from "./shared.tsx";

type Metrics = ChallengeResult["metrics"];
type T = ReturnType<typeof useT>;
type Format = ReturnType<typeof useFormat>;
/** A result holds the record of one game. */
export const playedOf = (m: Metrics | undefined): Played | undefined => m?.rock ?? m?.signal ?? m?.switch ?? m?.crowded ?? m?.ontime ?? m?.star;

/** Why two games can't stand side by side; nothing when they can. */
export type Difference = "settings" | "device" | "way" | "steering" | "hand" | "direction" | "calm" | "interrupted";
export function differences(a: ChallengeSet, b: ChallengeSet, game: ChallengeGameId): Difference[] {
  const x = doneOf(a, game)!.metrics, y = doneOf(b, game)!.metrics, p = playedOf(x)!, q = playedOf(y)!, out: Difference[] = [];
  if (!sameSettings(a.rules, b.rules, game)) out.push("settings");
  if (x.about?.device !== y.about?.device) out.push("device");
  if (p.input !== q.input || p.input === "mixed" || p.input === null) out.push("way");
  if (x.ontime?.steer !== y.ontime?.steer || x.ontime?.steer === "mixed") out.push("steering");
  if (x.about?.hand !== y.about?.hand) out.push("hand");
  if (p.screen.direction !== q.screen.direction || p.screen.direction === "changed") out.push("direction");
  if (p.calm !== q.calm) out.push("calm");
  if (p.interruptions || q.interruptions) out.push("interrupted");
  return out;
}

export function GameChips({ metrics: m }: { metrics: Metrics | undefined }) {
  const t = useT();
  const r = playedOf(m), a = m?.about;
  if (!r) return null;
  return (
    <>
      {r.input && <Chip>{t(`challenge.way.${r.input}` as MessageId)}</Chip>}
      {a && <Chip>{t(`challenge.device.${a.device}` as MessageId)}</Chip>}
      {a?.hand && <Chip>{t(`challenge.hand.${a.hand}` as MessageId)}</Chip>}
      {a?.experience && <Chip>{t(`challenge.experience.${a.experience}` as MessageId)}</Chip>}
      <Chip>{t(`challenge.direction.${r.screen.direction}` as MessageId)}</Chip>
      {r.calm && <Chip>{t("challenge.calmRun")}</Chip>}
      {r.interruptions > 0 && <Chip tone="warning">{t("challenge.interrupted")}</Chip>}
    </>
  );
}

export interface Tools<S> {
  t: T;
  f: Format;
  now: S;
  /** The game it stands beside, if there is one. */
  then: S | null;
  /** One measure of this game, and of the one before it. */
  row: (label: string, pick: (s: S) => ReactNode) => Row;
}
export interface GameView<S> {
  id: ChallengeGameId;
  /** The measures of a finished game; undefined when it has no record. */
  summary: (m: Metrics, set: ChallengeSet) => S | undefined;
  cards: (x: Tools<S>) => Array<{ title: string; rows: Row[]; hint: string }>;
  /** What this game adds to "How the game went". */
  went: (x: Tools<S>) => { rows: Row[]; hint?: string };
  /** How large a change can be chance, beside an earlier game. */
  chance: (x: Tools<S>) => string | null;
  notes?: (x: Tools<S>) => ReactNode;
}

export function GamePart<S>({ view, set, all }: { view: GameView<S>; set: ChallengeSet; all: ChallengeSet[] }) {
  const t = useT();
  const f = useFormat();
  const when = useWhen();
  const summaryOf = (s: ChallengeSet | undefined) => {
    const done = doneOf(s, view.id);
    return done && view.summary(done.metrics, s!);
  };
  const now = summaryOf(set);
  if (!now) return <Alert tone="info">{t("challenge.unfinished")}</Alert>;
  const older = all
    .filter((s) => s.id !== set.id && s.finished_at && s.demo_patient === set.demo_patient && s.started_at < set.started_at && summaryOf(s))
    .sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
  const before = older.find((s) => differences(set, s, view.id).length === 0), then = summaryOf(before) ?? null;
  const why = !before && older[0] ? differences(set, older[0], view.id) : [];
  const eye = doneOf(set, view.id)!.eye;
  const p = playedOf(doneOf(set, view.id)!.metrics)!, q = playedOf(doneOf(before, view.id)?.metrics);

  const tools: Tools<S> = { t, f, now, then, row: (label, pick) => [label, pick(now), then ? pick(then) : undefined] };
  const both = (label: MessageId, pick: (x: Played) => ReactNode): Row => [t(label), pick(p), q && pick(q)];
  const went = view.went(tools);
  const cards = [
    ...view.cards(tools),
    {
      title: t("challenge.card.played"),
      rows: [
        both("challenge.row.practice", (x) => t("challenge.practiceResult", { passed: x.practice.passed ? "yes" : "no", n: x.practice.tries })),
        ...went.rows,
        both("challenge.row.pauses", (x) => f.num(x.interruptions)),
        both("challenge.row.slow", (x) => f.pct(x.frames.drawn ? x.frames.slow / x.frames.drawn : null)),
      ],
      hint: went.hint,
    },
  ];
  return (
    <div className="chal-stack">
      {before ? (
        <Alert tone="info">
          {t("challenge.comparedGame", { when: when(before.started_at) })} {view.chance(tools)}
        </Alert>
      ) : why.length ? (
        <Alert tone="warning" title={t("challenge.notComparable", { when: when(older[0]!.started_at) })}>
          <ul>
            {why.map((d) => (
              <li key={d}>{t(`challenge.differs.${d}` as MessageId)}</li>
            ))}
          </ul>
        </Alert>
      ) : (
        <Alert tone="info">{t("challenge.noEarlierGame")}</Alert>
      )}
      {view.notes?.(tools)}
      <div className="chal-cards">
        {cards.map(({ title, rows, hint }) => (
          <Card key={title} className="chal-card">
            <h3 className="app-cardtitle">{title}</h3>
            <Figures rows={rows} compared={!!then} caption={title} game />
            {hint && <p className="app-muted">{hint}</p>}
          </Card>
        ))}
      </div>
      {eye && <EyesCard eye={eye} before={doneOf(before, view.id)?.eye ?? null} facingOnly={CHALLENGE_ENTRIES[view.id].eyes === "facing"} />}
    </div>
  );
}

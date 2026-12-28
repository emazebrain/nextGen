/**
 * What happened in a game of Rock or Rocket (ADR 0050). Its measures always stand together, because someone who presses
 * slowly and carefully also presses fewer rockets. It describes and gives no reasons.
 */
import type { ReactNode } from "react";
import { Alert, Card, Chip } from "@emb/ui";
import { sameSettings } from "@emb/challenge";
import { CHANCE_SIDE_MS, chanceGap, summarise, type Part, type RockSummary } from "@emb/game-rock-or-rocket/report";
import { rockSettings } from "@emb/game-rock-or-rocket/settings";
import type { ChallengeResult, ChallengeSet } from "../../../api/challenge.ts";
import { useT, type MessageId } from "../../../i18n/index.tsx";
import { Figures, useFormat, type Row } from "./figures.tsx";
import { doneOf, useWhen } from "./shared.tsx";

const ROCK = "rock-or-rocket";
type Metrics = ChallengeResult["metrics"];

/** Why two games can't stand side by side; nothing when they can. */
export type Difference = "settings" | "device" | "way" | "hand" | "direction" | "calm" | "interrupted";
export function differences(a: ChallengeSet, b: ChallengeSet): Difference[] {
  const x = doneOf(a, ROCK)!.metrics, y = doneOf(b, ROCK)!.metrics, p = x.rock!, q = y.rock!, out: Difference[] = [];
  if (!sameSettings(a.rules, b.rules, ROCK)) out.push("settings");
  if (x.about?.device !== y.about?.device) out.push("device");
  if (p.input !== q.input || p.input === "mixed" || p.input === null) out.push("way");
  if (x.about?.hand !== y.about?.hand) out.push("hand");
  if (p.screen.direction !== q.screen.direction || p.screen.direction === "changed") out.push("direction");
  if (p.calm !== q.calm) out.push("calm");
  if (p.interruptions || q.interruptions) out.push("interrupted");
  return out;
}

export function RockChips({ metrics: m }: { metrics: Metrics | undefined }) {
  const t = useT();
  const r = m?.rock, a = m?.about;
  if (!r) return null;
  return (
    <>
      {r.input && <Chip>{t(`rock.way.${r.input}` as MessageId)}</Chip>}
      {a && <Chip>{t(`rock.device.${a.device}` as MessageId)}</Chip>}
      {a?.hand && <Chip>{t(`rock.hand.${a.hand}` as MessageId)}</Chip>}
      {a?.experience && <Chip>{t(`rock.experience.${a.experience}` as MessageId)}</Chip>}
      <Chip>{t(`rock.direction.${r.screen.direction}` as MessageId)}</Chip>
      {r.calm && <Chip>{t("challenge.calmRun")}</Chip>}
      {r.interruptions > 0 && <Chip tone="warning">{t("rock.interrupted")}</Chip>}
    </>
  );
}

export function RockPart({ set, all }: { set: ChallengeSet; all: ChallengeSet[] }) {
  const t = useT();
  const f = useFormat();
  const when = useWhen();
  const summaryOf = (s: ChallengeSet) => summarise(doneOf(s, ROCK)!.metrics.rock!, rockSettings(s.rules[ROCK]?.body));
  if (!doneOf(set, ROCK)?.metrics.rock) return <Alert tone="info">{t("rock.unfinished")}</Alert>;
  const older = all
    .filter((s) => s.id !== set.id && s.finished_at && s.demo_patient === set.demo_patient && s.started_at < set.started_at && doneOf(s, ROCK)?.metrics.rock)
    .sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
  const before = older.find((s) => differences(set, s).length === 0), r = doneOf(set, ROCK)!.metrics.rock!, now = summaryOf(set), then = before ? summaryOf(before) : null, old = before ? doneOf(before, ROCK)!.metrics.rock! : null;
  const why = !before && older[0] ? differences(set, older[0]) : [];

  const table = (title: string, rows: Row[]) => <Figures rows={rows} compared={!!then} caption={title} game />;
  const row = (label: MessageId, pick: (s: RockSummary) => ReactNode): Row => [t(label), pick(now), then ? pick(then) : undefined];
  const of = (n: number, all_: number, enough = true) => (enough && all_ ? t("challenge.of", { n, of: all_ }) : t("challenge.tooFew"));
  const time = (v: number | null) => (v === null ? t("challenge.tooFew") : f.ms(v));
  const pair = (keys: ["first_half" | "left", "second_half" | "right"]) =>
    keys.flatMap((k) => {
      const p = (pick: (x: Part, s: RockSummary) => ReactNode) => (s: RockSummary) => pick(s[k], s);
      return [
        row(`rock.row.pressed.${k}` as MessageId, p((x, s) => of(x.pressed, x.rockets, s.enough.rockets))),
        row(`rock.row.missed.${k}` as MessageId, p((x, s) => of(x.missed, x.rocks, s.enough.rocks))),
        row(`rock.row.time.${k}` as MessageId, p((x) => time(x.median_ms))),
      ];
    });
  const played = (label: MessageId, a: ReactNode, b: ReactNode): Row => [t(label), a, then ? b : undefined];
  const practice = (p: { tries: number; passed: boolean }) => t("rock.practice", { passed: p.passed ? "yes" : "no", n: p.tries });
  const cards: Array<[title: MessageId, rows: Row[], hint: string]> = [
    [
      "rock.card.main",
      [
        row("rock.row.pressed", (s) => of(s.rockets.pressed, s.rockets.judged, s.enough.rockets)),
        row("rock.row.missed", (s) => of(s.rocks.missed, s.rocks.judged, s.enough.rocks)),
        row("rock.row.time", (s) => time(s.median_ms)),
        row("rock.row.steady", (s) => (s.spread_ms === null ? t("challenge.tooFew") : `±${f.ms(s.spread_ms)}`)),
      ],
      t("rock.hint.together"),
    ],
    ["rock.card.halves", pair(["first_half", "second_half"]), t("rock.hint.halves")],
    ["rock.card.sides", pair(["left", "right"]), t("rock.hint.sides", { gap: CHANCE_SIDE_MS })],
    [
      "rock.card.played",
      [
        played("rock.row.practice", practice(r.practice), old && practice(old.practice)),
        row("rock.row.unclear", (s) => f.num(s.unclear)),
        row("rock.row.early", (s) => f.num(s.early)),
        row("rock.row.notCounted", (s) => f.num(s.not_counted)),
        row("rock.row.extra", (s) => f.num(s.extra_presses)),
        played("rock.row.pauses", f.num(r.interruptions), old && f.num(old.interruptions)),
        played("rock.row.slow", f.pct(r.frames.drawn ? r.frames.slow / r.frames.drawn : null), old && f.pct(old.frames.drawn ? old.frames.slow / old.frames.drawn : null)),
      ],
      t("rock.hint.unclear"),
    ],
  ];
  return (
    <div className="chal-stack">
      {before ? (
        <Alert tone="info">
          {t("rock.compared", { when: when(before.started_at) })} {now.enough.rockets && then!.enough.rockets && t("rock.chance", { n: chanceGap((now.rockets.pressed + then!.rockets.pressed) / 2, (now.rockets.judged + then!.rockets.judged) / 2) })}
        </Alert>
      ) : why.length ? (
        <Alert tone="warning" title={t("rock.notComparable", { when: when(older[0]!.started_at) })}>
          <ul>
            {why.map((d) => (
              <li key={d}>{t(`rock.differs.${d}` as MessageId)}</li>
            ))}
          </ul>
        </Alert>
      ) : (
        <Alert tone="info">{t("rock.noEarlier")}</Alert>
      )}
      {!now.enough.rockets && now.unclear > 0 && <Alert tone="warning">{t("rock.tooFast")}</Alert>}
      {now.enough.rockets && now.no_room && <Alert tone="info">{t("rock.noRoom")}</Alert>}
      <div className="chal-cards">
        {cards.map(([title, rows, hint]) => (
          <Card key={title} className="chal-card">
            <h3 className="app-cardtitle">{t(title)}</h3>
            {table(t(title), rows)}
            <p className="app-muted">{hint}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}

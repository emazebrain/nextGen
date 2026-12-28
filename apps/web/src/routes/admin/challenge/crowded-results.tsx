/**
 * What happened in a game of Crowded Sky (ADR 0053). Found targets and wrong taps always stand together, because
 * someone who taps everything finds everything.
 */
import { Alert } from "@emb/ui";
import { chanceGap, type Group } from "@emb/game-sdk/stats";
import { summarise, type CrowdedSummary, type Found } from "@emb/game-crowded-sky/report";
import { crowdedSettings } from "@emb/game-crowded-sky/settings";
import type { MessageId } from "../../../i18n/index.tsx";
import type { GameView, Tools } from "./game-results.tsx";

const CROWDED = "crowded-sky";

function cards({ t, f, row }: Tools<CrowdedSummary>) {
  const few = t("challenge.tooFew");
  const found = (x: Found, s: CrowdedSummary) => (s.enough.skies ? t("challenge.of", { n: x.found, of: x.targets }) : few);
  const taps = (n: number, s: CrowdedSummary) => (s.enough.skies ? f.num(n) : few);
  const right = (g: Group, s: CrowdedSummary) => (s.enough.rounds && g.judged ? t("challenge.of", { n: g.right, of: g.judged }) : few);
  const time = (g: Group, s: CrowdedSummary) => (!s.enough.rounds || !g.judged ? few : g.median_ms === null ? t("switch.noTime") : f.ms(g.median_ms));
  return [
    {
      title: t("crowded.card.find"),
      rows: [
        row(t("crowded.row.found"), (s) => found(s.skies, s)),
        row(t("crowded.row.wrong"), (s) => taps(s.wrong_taps.all, s)),
        row(t("crowded.row.wrong.pattern"), (s) => taps(s.wrong_taps.same_pattern, s)),
        row(t("crowded.row.wrong.shape"), (s) => taps(s.wrong_taps.same_shape, s)),
      ],
      hint: t("crowded.hint.find"),
    },
    {
      title: t("crowded.card.rule"),
      rows: [
        row(t("crowded.row.right"), (s) => right(s.rounds, s)),
        row(t("crowded.row.time"), (s) => time(s.rounds, s)),
        ...(["changed", "same"] as const).flatMap((k) => [row(t(`switch.row.right.${k}` as MessageId), (s) => right(s[k], s)), row(t(`switch.row.time.${k}` as MessageId), (s) => time(s[k], s))]),
      ],
      hint: t("crowded.hint.rule"),
    },
    {
      title: t("crowded.card.sides"),
      rows: [
        row(t("crowded.row.found.left"), (s) => found(s.skies.left, s)),
        row(t("crowded.row.found.right"), (s) => found(s.skies.right, s)),
        row(t("crowded.row.right.left"), (s) => right(s.left, s)),
        row(t("crowded.row.right.right"), (s) => right(s.right, s)),
      ],
      hint: t("crowded.hint.sides"),
    },
  ];
}

export const crowdedView: GameView<CrowdedSummary> = {
  id: CROWDED,
  summary: (m, set) => m.crowded && summarise(m.crowded, crowdedSettings(set.rules[CROWDED]?.body)),
  cards,
  went: ({ t, f, row }) => ({
    rows: [
      row(t("crowded.row.strays"), (s) => f.num(s.strays)),
      row(t("crowded.row.otherSign"), (s) => f.num(s.wrong.other_sign)),
      row(t("crowded.row.plain"), (s) => f.num(s.wrong.plain)),
      row(t("crowded.row.none"), (s) => f.num(s.none)),
      row(t("crowded.row.notCounted"), (s) => t("crowded.cut", { skies: s.not_counted.skies, rounds: s.not_counted.rounds })),
      row(t("crowded.row.extra"), (s) => f.num(s.extra)),
    ],
    hint: t("crowded.hint.went"),
  }),
  chance: ({ t, now, then }) =>
    now.enough.rounds && then?.enough.rounds ? t("crowded.chance", { n: chanceGap((now.rounds.right + then.rounds.right) / 2, (now.rounds.judged + then.rounds.judged) / 2) }) : null,
  notes: ({ t, now }) => now.enough.rounds && now.rounds.median_ms === null && <Alert tone="info">{t("switch.manyWrong")}</Alert>,
};

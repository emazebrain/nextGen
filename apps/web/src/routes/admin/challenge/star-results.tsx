/**
 * What happened in a game of Star Route (ADR 0055). Signs found and wrong marks always stand together. The memory
 * result needs at least three finished rounds.
 */
import { Alert } from "@emb/ui";
import { LEAST_ROUNDS, summarise, type StarSummary } from "@emb/game-star-route/report";
import { starSettings } from "@emb/game-star-route/settings";
import type { GameView, Tools } from "./game-results.tsx";

const STAR = "star-route";

function cards({ t, f, now, row }: Tools<StarSummary>) {
  const few = t("challenge.tooFew");
  const memory = (n: number, s: StarSummary) => (!s.enough.memory ? few : s.finished === s.rounds.length ? t("star.times", { n }) : t("star.timesIn", { n, rounds: s.finished }));
  return [
    {
      title: t("star.card.charts"),
      rows: [row(t("star.row.found"), (s) => (s.enough.charts ? t("challenge.of", { n: s.signs.found, of: s.signs.targets }) : few)), row(t("star.row.wrong"), (s) => (s.enough.charts ? f.num(s.wrong_marks) : few))],
      hint: t("star.hint.charts"),
    },
    {
      title: t("star.card.memory"),
      rows: [row(t("star.row.returns"), (s) => memory(s.returns, s)), row(t("star.row.again"), (s) => memory(s.again, s)), row(t("star.row.finished"), (s) => t("challenge.of", { n: s.finished, of: s.rounds.length }))],
      hint: t("star.hint.memory"),
    },
    {
      title: t("star.card.rounds"),
      rows: now.rounds.map((r, i) =>
        row(t("star.row.round", { i: i + 1, n: r.stars }), (s) => {
          const x = s.rounds[i]!;
          return !s.enough.memory ? few : x.finished ? t("star.times", { n: x.returns }) : t("star.notFinished");
        }),
      ),
      hint: t("star.hint.rounds"),
    },
  ];
}

export const starView: GameView<StarSummary> = {
  id: STAR,
  summary: (m, set) => m.star && summarise(m.star, starSettings(set.rules[STAR]?.body)),
  cards,
  went: ({ t, f, row }) => ({ rows: [row(t("star.row.strays"), (s) => f.num(s.strays)), row(t("star.row.notCounted"), (s) => f.num(s.not_counted))] }),
  chance: ({ t }) => t("star.chance"),
  notes: ({ t, now }) => !now.enough.memory && <Alert tone="info">{t("star.unfinished", { n: LEAST_ROUNDS })}</Alert>,
};

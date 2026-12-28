/** What happened in a game of Signal Keeper (ADR 0051): how long a route the player can repeat in order. */
import { Alert } from "@emb/ui";
import { USUAL_CHANGE, summarise, type SignalSummary } from "@emb/game-signal-keeper/report";
import { signalSettings } from "@emb/game-signal-keeper/settings";
import type { GameView, Tools } from "./game-results.tsx";

const SIGNAL = "signal-keeper";

function cards({ t, f, now, then, row }: Tools<SignalSummary>) {
  const lengths = [...new Set([...now.by_length, ...(then?.by_length ?? [])].map((l) => l.length))].sort((a, b) => a - b);
  return [
    {
      title: t("signal.card.main"),
      rows: [
        row(t("signal.row.span"), (s) => (s.span === null ? t("challenge.tooFew") : t("signal.span", { n: f.num(s.span, 1) }))),
        row(t("signal.row.longest"), (s) => (s.longest === null ? t("challenge.nothing") : t("signal.stars", { n: s.longest }))),
        row(t("signal.row.right"), (s) => t("challenge.of", { n: s.right, of: s.finished })),
        row(t("signal.row.wrongOrder"), (s) => f.num(s.wrong_order)),
        row(t("signal.row.wrongStar"), (s) => f.num(s.wrong_star)),
      ],
      hint: t("signal.hint.span"),
    },
    {
      title: t("signal.card.lengths"),
      rows: lengths.map((n) =>
        row(t("signal.stars", { n }), (s) => {
          const l = s.by_length.find((x) => x.length === n);
          return l ? t("challenge.of", { n: l.right, of: l.tries }) : "–";
        }),
      ),
      hint: t("signal.hint.lengths"),
    },
  ];
}

export const signalView: GameView<SignalSummary> = {
  id: SIGNAL,
  summary: (m, set) => m.signal && summarise(m.signal, signalSettings(set.rules[SIGNAL]?.body)),
  cards,
  went: ({ t, f, row }) => ({ rows: [row(t("signal.row.cut"), (s) => f.num(s.cut)), row(t("signal.row.strays"), (s) => f.num(s.strays))], hint: t("signal.hint.strays") }),
  chance: ({ t }) => t("signal.chance", { n: USUAL_CHANGE }),
  notes: ({ t, now }) => !now.enough && <Alert tone="info">{t("signal.tooFew", { n: now.finished })}</Alert>,
};

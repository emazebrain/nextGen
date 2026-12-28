/**
 * What happened in a game of Right on Time (ADR 0054). Closed gates pressed and open gates missed always stand
 * together. How early or late the presses came includes the device's own delay.
 */
import { chanceGap } from "@emb/game-sdk/stats";
import { summarise, type OnTimeSummary, type Part } from "@emb/game-right-on-time/report";
import { onTimeSettings } from "@emb/game-right-on-time/settings";
import type { MessageId } from "../../../i18n/index.tsx";
import type { GameView, Tools } from "./game-results.tsx";

const ON_TIME = "right-on-time";

function cards({ t, f, row }: Tools<OnTimeSummary>) {
  const few = t("challenge.tooFew"), of = (s: OnTimeSummary, n: number, all: number) => (s.enough && all ? t("challenge.of", { n, of: all }) : few);
  const timing = (p: Part) => (p.median_ms === null ? few : t("ontime.timing", { side: Math.round(p.median_ms) < 0 ? "early" : "late", time: f.ms(Math.abs(p.median_ms)) }));
  const varied = (p: Part) => (p.spread_ms === null ? few : `±${f.ms(p.spread_ms)}`);
  return [
    { title: t("ontime.card.line"), rows: [row(t("ontime.row.offLine"), (s) => (s.off_line === null ? few : f.fine(s.off_line)))], hint: t("ontime.hint.line") },
    {
      title: t("ontime.card.gates"),
      rows: [
        row(t("ontime.row.pressed"), (s) => of(s, s.all.pressed, s.all.closed)),
        row(t("ontime.row.missed"), (s) => of(s, s.all.missed, s.all.open)),
        row(t("ontime.row.timing"), (s) => timing(s.all)),
        row(t("ontime.row.varied"), (s) => varied(s.all)),
      ],
      hint: t("ontime.hint.gates"),
    },
    {
      title: t("ontime.card.halves"),
      rows: (["first_half", "second_half"] as const).flatMap((k) => [
        row(t(`ontime.row.pressed.${k}` as MessageId), (s) => of(s, s[k].pressed, s[k].closed)),
        row(t(`ontime.row.missed.${k}` as MessageId), (s) => of(s, s[k].missed, s[k].open)),
        row(t(`ontime.row.varied.${k}` as MessageId), (s) => varied(s[k])),
      ]),
      hint: t("ontime.hint.halves"),
    },
  ];
}

export const ontimeView: GameView<OnTimeSummary> = {
  id: ON_TIME,
  summary: (m, set) => m.ontime && summarise(m.ontime, onTimeSettings(set.rules[ON_TIME]?.body)),
  cards,
  went: ({ t, f, row }) => ({
    rows: [
      row(t("rock.row.unclear"), (s) => f.num(s.unclear)),
      row(t("rock.row.early"), (s) => f.num(s.early)),
      row(t("ontime.row.notCounted"), (s) => f.num(s.not_counted)),
      row(t("rock.row.extra"), (s) => f.num(s.extra)),
    ],
    hint: t("ontime.hint.unclear"),
  }),
  chance: ({ t, now, then }) => (now.enough && then?.enough ? t("ontime.chance", { n: chanceGap((now.all.pressed + then.all.pressed) / 2, (now.all.closed + then.all.closed) / 2) }) : null),
};

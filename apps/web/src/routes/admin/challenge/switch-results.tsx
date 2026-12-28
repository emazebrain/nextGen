/**
 * What happened in a game of Switch Station (ADR 0052). Right answers come first, and a time only beside enough of
 * them. "Just changed" stands beside "stayed the same" without a score for the difference, which is unsteady for one
 * person.
 */
import { Alert } from "@emb/ui";
import { chanceGap } from "@emb/game-sdk/stats";
import { summarise, type Group, type SwitchSummary } from "@emb/game-switch-station/report";
import { switchSettings } from "@emb/game-switch-station/settings";
import type { MessageId } from "../../../i18n/index.tsx";
import type { GameView, Tools } from "./game-results.tsx";

const SWITCH = "switch-station";

function cards({ t, f, row }: Tools<SwitchSummary>) {
  const right = (g: Group, enough = true) => (enough && g.judged ? t("challenge.of", { n: g.right, of: g.judged }) : t("challenge.tooFew"));
  const time = (g: Group, enough = true) => (!enough || !g.judged ? t("challenge.tooFew") : g.median_ms === null ? t("switch.noTime") : f.ms(g.median_ms));
  const pair = (k: "changed" | "same" | "left" | "right") => [row(t(`switch.row.right.${k}` as MessageId), (s) => right(s[k], s.enough)), row(t(`switch.row.time.${k}` as MessageId), (s) => time(s[k], s.enough))];
  return [
    {
      title: t("switch.card.main"),
      rows: [
        row(t("switch.row.right"), (s) => right(s.mixed, s.enough)),
        row(t("switch.row.time"), (s) => time(s.mixed, s.enough)),
        row(t("switch.row.right.one"), (s) => right(s.one)),
        row(t("switch.row.time.one"), (s) => time(s.one)),
      ],
      hint: t("switch.hint.main"),
    },
    { title: t("switch.card.changes"), rows: [...pair("changed"), ...pair("same")], hint: t("switch.hint.changes") },
    { title: t("switch.card.bins"), rows: [...pair("left"), ...pair("right")], hint: t("switch.hint.bins") },
  ];
}

export const switchView: GameView<SwitchSummary> = {
  id: SWITCH,
  summary: (m, set) => m.switch && summarise(m.switch, switchSettings(set.rules[SWITCH]?.body)),
  cards,
  went: ({ t, f, row }) => ({
    rows: [
      row(t("switch.row.wrong"), (s) => f.num(s.wrong)),
      row(t("switch.row.none"), (s) => f.num(s.none)),
      row(t("switch.row.notCounted"), (s) => f.num(s.not_counted)),
      row(t("rock.row.extra"), (s) => f.num(s.extra)),
    ],
    hint: t("switch.hint.went"),
  }),
  chance: ({ t, now, then }) => (now.enough && then?.enough ? t("switch.chance", { n: chanceGap((now.mixed.right + then.mixed.right) / 2, (now.mixed.judged + then.mixed.judged) / 2) }) : null),
  notes: ({ t, now }) => now.enough && now.mixed.median_ms === null && <Alert tone="info">{t("switch.manyWrong")}</Alert>,
};

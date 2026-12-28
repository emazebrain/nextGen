/**
 * What happened in a game of Rock or Rocket (ADR 0050). Its measures always stand together, because someone who presses
 * slowly and carefully also presses fewer rockets.
 */
import type { ReactNode } from "react";
import { Alert } from "@emb/ui";
import { chanceGap } from "@emb/game-sdk/stats";
import { CHANCE_SIDE_MS, summarise, type RockSummary } from "@emb/game-rock-or-rocket/report";
import { rockSettings } from "@emb/game-rock-or-rocket/settings";
import type { MessageId } from "../../../i18n/index.tsx";
import type { GameView, Tools } from "./game-results.tsx";

const ROCK = "rock-or-rocket";

function cards({ t, f, row }: Tools<RockSummary>) {
  const of = (n: number, all: number, enough: boolean): ReactNode => (enough && all ? t("challenge.of", { n, of: all }) : t("challenge.tooFew"));
  const time = (v: number | null) => (v === null ? t("challenge.tooFew") : f.ms(v));
  const parts = (keys: ReadonlyArray<"first_half" | "second_half" | "left" | "right">) =>
    keys.flatMap((k) => [
      row(t(`rock.row.pressed.${k}` as MessageId), (s) => of(s[k].pressed, s[k].rockets, s.enough.rockets)),
      row(t(`rock.row.missed.${k}` as MessageId), (s) => of(s[k].missed, s[k].rocks, s.enough.rocks)),
      row(t(`rock.row.time.${k}` as MessageId), (s) => time(s[k].median_ms)),
    ]);
  return [
    {
      title: t("rock.card.main"),
      rows: [
        row(t("rock.row.pressed"), (s) => of(s.rockets.pressed, s.rockets.judged, s.enough.rockets)),
        row(t("rock.row.missed"), (s) => of(s.rocks.missed, s.rocks.judged, s.enough.rocks)),
        row(t("rock.row.time"), (s) => time(s.median_ms)),
        row(t("rock.row.steady"), (s) => (s.spread_ms === null ? t("challenge.tooFew") : `±${f.ms(s.spread_ms)}`)),
      ],
      hint: t("rock.hint.together"),
    },
    { title: t("rock.card.halves"), rows: parts(["first_half", "second_half"]), hint: t("rock.hint.halves") },
    { title: t("rock.card.sides"), rows: parts(["left", "right"]), hint: t("rock.hint.sides", { gap: CHANCE_SIDE_MS }) },
  ];
}

export const rockView: GameView<RockSummary> = {
  id: ROCK,
  summary: (m, set) => m.rock && summarise(m.rock, rockSettings(set.rules[ROCK]?.body)),
  cards,
  went: ({ t, f, row }) => ({
    rows: [
      row(t("rock.row.unclear"), (s) => f.num(s.unclear)),
      row(t("rock.row.early"), (s) => f.num(s.early)),
      row(t("rock.row.notCounted"), (s) => f.num(s.not_counted)),
      row(t("rock.row.extra"), (s) => f.num(s.extra_presses)),
    ],
    hint: t("rock.hint.unclear"),
  }),
  chance: ({ t, now, then }) => (now.enough.rockets && then?.enough.rockets ? t("rock.chance", { n: chanceGap((now.rockets.pressed + then.rockets.pressed) / 2, (now.rockets.judged + then.rockets.judged) / 2) }) : null),
  notes: ({ t, now }) => (
    <>
      {!now.enough.rockets && now.unclear > 0 && <Alert tone="warning">{t("rock.tooFast")}</Alert>}
      {now.enough.rockets && now.no_room && <Alert tone="info">{t("rock.noRoom")}</Alert>}
    </>
  ),
};

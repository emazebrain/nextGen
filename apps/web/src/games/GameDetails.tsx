/** What a game trains, how it is played and for whom: the facts on its Library page. */
import { Clock } from "lucide-react";
import { Chip } from "@emb/ui";
import type { GameManifest } from "@emb/game-sdk";
import { usePrefs, useT, type MessageId } from "../i18n/index.tsx";
import { findDraft, localText } from "./registry.ts";

export function GameDetails({ manifest: m }: { manifest: GameManifest }) {
  const t = useT();
  const { locale } = usePrefs();
  return (
    <dl className="app-dl">
      <div>
        <dt>{t("game.skills")}</dt>
        <dd className="chips">
          {m.taxonomy.skills.map((s) => (
            <Chip key={s} tone="brand">
              {t(`skill.${s}` as MessageId)}
            </Chip>
          ))}
        </dd>
      </div>
      {(m.taxonomy.regions.length > 0 || !findDraft(m.id)) && <div>
        <dt>{t("game.regions")}</dt>
        <dd dir="ltr" className="emb-tnum">
          {m.taxonomy.regions.join(", ")}
        </dd>
      </div>}
      <div>
        <dt>{t("game.modes")}</dt>
        <dd className="chips">
          {m.capabilities.modes.map((md) => (
            <Chip key={md}>{t("game.mode", { mode: md })}</Chip>
          ))}
        </dd>
      </div>
      <div>
        <dt>{t("game.lifeLoss")}</dt>
        <dd>{m.lifeLossEvents.map((ev) => localText(ev.label, locale)).join(" · ")}</dd>
      </div>
      <div>
        <dt>
          <Clock size={16} aria-hidden="true" className="inline-icon" />
          {t("library.minutes", { n: m.minutes })}
        </dt>
        <dd>{t("library.ages", { from: m.ageRange[0], to: m.ageRange[1] })}</dd>
      </div>
      {m.credits && (
        <div>
          <dt>{t("library.credits")}</dt>
          <dd>{localText(m.credits, locale)}</dd>
        </div>
      )}
    </dl>
  );
}

/** Every setting of Crowded Sky (ADR 0053). */
import { BEFORE, DEFAULT_SETTINGS, LIMITS, RULE_S, START_S, checkSettings, gameFacts, type CrowdedSettings } from "@emb/game-crowded-sky/settings";
import { useT } from "../../../i18n/index.tsx";
import { clock } from "./shared.tsx";
import { SimpleSettingsPage, Timetable, type SimpleSettings } from "./simple-settings.tsx";

function Facts({ s }: { s: CrowdedSettings }) {
  const t = useT();
  const f = gameFacts(s);
  let at = 0;
  const rows = ([["start", START_S], ["skies", f.skies_s], ["rule", RULE_S], ["rounds", f.rounds_s]] as const).map(([part, s]) => ({ key: part, from: at, to: (at += s), label: t("crowded.row", { part }) }));
  return (
    <>
      <p>
        <strong>{t("challenge.gameFacts.length", { time: clock(f.total_s) })}</strong>
      </p>
      <p>{t("crowded.facts.targets", { n: f.targets, side: f.targets / 2, rounds: s.rounds_n, changes: f.changes })}</p>
      <Timetable rows={rows} />
    </>
  );
}

const view: SimpleSettings<CrowdedSettings> = {
  id: "crowded-sky",
  starting: DEFAULT_SETTINGS,
  before: BEFORE,
  limits: LIMITS,
  check: checkSettings,
  parts: [
    { part: "skies", keys: ["sky_n", "sky_s", "items_n", "targets_n", "shapes_n", "looks_n"] },
    { part: "rounds", keys: ["rounds_n", "round_s", "signs_n", "change_pct"] },
    { part: "practice", keys: ["pass_n"] },
  ],
  Facts,
};
export const CrowdedSettingsPage = () => <SimpleSettingsPage view={view} />;

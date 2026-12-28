/** Every setting of Switch Station (ADR 0052). */
import { DEFAULT_SETTINGS, ENDING_S, LIMITS, RULE_S, checkSettings, gameFacts, type SwitchSettings } from "@emb/game-switch-station/settings";
import { useT } from "../../../i18n/index.tsx";
import { clock } from "./shared.tsx";
import { SimpleSettingsPage, Timetable, type SimpleSettings } from "./simple-settings.tsx";

function Facts({ s }: { s: SwitchSettings }) {
  const t = useT();
  const f = gameFacts(s);
  let at = 0;
  const rows = ([["rule", RULE_S], ["shape", f.one_s], ["rule", RULE_S], ["pattern", f.one_s], ["rule", RULE_S], ["mixed", f.mixed_s], ["end", ENDING_S]] as const).map(([part, s], i) => ({ key: `${part}${i}`, from: at, to: (at += s), label: t("switch.row", { part }) }));
  return (
    <>
      <p>
        <strong>{t("challenge.gameFacts.length", { time: clock(f.total_s) })}</strong>
      </p>
      <p>{t("switch.facts.boxes", { one: 2 * s.one_n, mixed: s.mixed_n, changes: f.changes })}</p>
      <Timetable rows={rows} />
    </>
  );
}

const view: SimpleSettings<SwitchSettings> = {
  id: "switch-station",
  starting: DEFAULT_SETTINGS,
  limits: LIMITS,
  check: checkSettings,
  parts: [
    { part: "pace", keys: ["every_s"] },
    { part: "boxes", keys: ["one_n", "mixed_n", "change_pct"] },
    { part: "practice", keys: ["pass_n"] },
  ],
  Facts,
};
export const SwitchSettingsPage = () => <SimpleSettingsPage view={view} />;

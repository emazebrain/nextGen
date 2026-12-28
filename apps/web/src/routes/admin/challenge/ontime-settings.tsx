/** Every setting of Right on Time (ADR 0054). */
import { DEFAULT_SETTINGS, ENDING_S, LIMITS, RULE_S, START_S, checkSettings, gameFacts, type OnTimeSettings } from "@emb/game-right-on-time/settings";
import { useT } from "../../../i18n/index.tsx";
import { clock } from "./shared.tsx";
import { SimpleSettingsPage, Timetable, type SimpleSettings } from "./simple-settings.tsx";

function Facts({ s }: { s: OnTimeSettings }) {
  const t = useT();
  const f = gameFacts(s);
  let at = 0;
  const rows = ([["start", START_S], ["line", s.line_s], ["rule", RULE_S], ["gates", f.gates_s], ["end", ENDING_S]] as const).map(([part, s]) => ({ key: part, from: at, to: (at += s), label: t("ontime.row", { part }) }));
  return (
    <>
      <p>
        <strong>{t("challenge.gameFacts.length", { time: clock(f.total_s) })}</strong>
      </p>
      <p>{t("ontime.facts.gates", { open: f.open, closed: f.closed })}</p>
      <Timetable rows={rows} />
    </>
  );
}

const view: SimpleSettings<OnTimeSettings> = {
  id: "right-on-time",
  starting: DEFAULT_SETTINGS,
  limits: LIMITS,
  check: checkSettings,
  parts: [
    { part: "line", keys: ["line_s", "swing_s"] },
    { part: "gates", keys: ["gates_n", "every_s", "closed_pct", "tell_s"] },
    { part: "practice", keys: ["pass_open", "pass_closed"] },
  ],
  Facts,
};
export const OnTimeSettingsPage = () => <SimpleSettingsPage view={view} />;

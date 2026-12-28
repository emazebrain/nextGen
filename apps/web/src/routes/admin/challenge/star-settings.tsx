/** Every setting of Star Route (ADR 0055). */
import { DEFAULT_SETTINGS, ENDING_S, LIMITS, RULE_S, START_S, checkSettings, gameFacts, type StarSettings } from "@emb/game-star-route/settings";
import { useT } from "../../../i18n/index.tsx";
import { clock } from "./shared.tsx";
import { SimpleSettingsPage, Timetable, type SimpleSettings } from "./simple-settings.tsx";

function Facts({ s }: { s: StarSettings }) {
  const t = useT();
  const f = gameFacts(s);
  let at = 0;
  const rows = ([["start", START_S], ["charts", f.charts_s], ["rule", RULE_S], ["stars", f.memory_s], ["end", ENDING_S]] as const).map(([part, s]) => ({ key: part, from: at, to: (at += s), label: t("star.row", { part }) }));
  return (
    <>
      <p>
        <strong>{t("star.facts.length", { time: clock(f.total_s) })}</strong>
      </p>
      <p>{t("star.facts.fuel", { n: f.fuel, opens: f.opens })}</p>
      <Timetable rows={rows} />
    </>
  );
}

const view: SimpleSettings<StarSettings> = {
  id: "star-route",
  starting: DEFAULT_SETTINGS,
  limits: LIMITS,
  check: checkSettings,
  parts: [
    { part: "charts", keys: ["charts_n", "chart_s", "signs_n", "fuel_n"] },
    { part: "stars", keys: ["round1_n", "round2_n", "round3_n", "round4_n"] },
    { part: "practice", keys: ["pass_n"] },
  ],
  Facts,
};
export const StarSettingsPage = () => <SimpleSettingsPage view={view} />;

/** Every setting of Signal Keeper (ADR 0051). */
import { DEFAULT_SETTINGS, LIMITS, MAX_GAME_S, checkSettings, triesThatFit, type SignalSettings } from "@emb/game-signal-keeper/settings";
import { useT } from "../../../i18n/index.tsx";
import { clock } from "./shared.tsx";
import { SimpleSettingsPage, type SimpleSettings } from "./simple-settings.tsx";

function Facts({ s }: { s: SignalSettings }) {
  const t = useT();
  return (
    <>
      <p>
        <strong>{t("signal.facts.length", { time: clock(MAX_GAME_S), tries: s.tries })}</strong>
      </p>
      <p>{t("signal.facts.fit")}</p>
      <ul className="chal-timetable">
        {[4, 6, 8].map((n) => (
          <li key={n}>
            <span>{t("signal.stars", { n })}</span>
            <span>{t("signal.facts.tries", { n: Math.min(s.tries, triesThatFit(s, n)) })}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

const view: SimpleSettings<SignalSettings> = {
  id: "signal-keeper",
  starting: DEFAULT_SETTINGS,
  limits: LIMITS,
  check: checkSettings,
  parts: [
    { part: "routes", keys: ["tries", "start_n"] },
    { part: "light", keys: ["lit_s", "gap_s"] },
    { part: "least", keys: ["least_tries"] },
  ],
  Facts,
};
export const SignalSettingsPage = () => <SimpleSettingsPage view={view} />;

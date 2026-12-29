/** Every setting of Rock or Rocket (ADR 0050). */
import { Button } from "@emb/ui";
import { DEFAULT_SETTINGS, LIMITS, MIX_B, checkSettings, gameFacts, type RockSettings } from "@emb/game-rock-or-rocket/settings";
import { rocksBetween } from "@emb/game-rock-or-rocket/order";
import { useT } from "../../../i18n/index.tsx";
import { clock } from "./shared.tsx";
import { Tip } from "./tips.tsx";
import { SimpleSettingsPage, Timetable, type SimpleSettings } from "./simple-settings.tsx";

const MIX_A = { rocks_q: DEFAULT_SETTINGS.rocks_q, rockets_q: DEFAULT_SETTINGS.rockets_q };
function Mixes({ s, set }: { s: RockSettings; set: (over: Partial<RockSettings>) => void }) {
  const t = useT();
  const is = (m: typeof MIX_B) => s.rocks_q === m.rocks_q && s.rockets_q === m.rockets_q;
  return (
    <div className="chal-choices">
      <p>
        {t("rock.mix.hint")} <Tip id="rock.tip.mix" label={t("rock.mix.name")} />
      </p>
      <div className="chal-chips">
        <Button variant="secondary" disabled={is(MIX_A)} onClick={() => set(MIX_A)}>
          {t("rock.mix.a")}
        </Button>
        <Button variant="secondary" disabled={is(MIX_B)} onClick={() => set(MIX_B)}>
          {t("rock.mix.b")}
        </Button>
      </div>
    </div>
  );
}
function Facts({ s }: { s: RockSettings }) {
  const t = useT();
  const f = gameFacts(s), between = rocksBetween(s);
  const block = (n: number) => f.warm_up_s + n * f.block_s;
  return (
    <>
      <p>
        <strong>{t("challenge.gameFacts.length", { time: clock(f.total_s) })}</strong>
      </p>
      <p>{t("rock.facts.objects", { rocks: f.rocks, rockets: f.rockets, share: Math.round(f.rocket_share * 100) })}</p>
      <p>{t("rock.facts.between", { row: s.rockets_row, least: between[0], most: between[1] })}</p>
      <Timetable
        rows={[
          { key: "warm", from: 0, to: f.warm_up_s, label: t("rock.row", { part: "warm", n: 0 }) },
          ...Array.from({ length: s.blocks }, (_, i) => ({ key: `block${i}`, from: block(i), to: block(i + 1), label: t("rock.row", { part: "block", n: i + 1 }) })),
        ]}
      />
    </>
  );
}

const view: SimpleSettings<RockSettings> = {
  id: "rock-or-rocket",
  starting: DEFAULT_SETTINGS,
  limits: LIMITS,
  check: checkSettings,
  parts: [
    { part: "pace", keys: ["every_s", "shown_s"] },
    { part: "objects", keys: ["rocks_q", "rockets_q", "rockets_row", "blocks"], more: (s, set) => <Mixes s={s} set={set} /> },
    { part: "practice", keys: ["pass_rocks", "pass_rockets"] },
    { part: "least", keys: ["least_rocks", "least_rockets"] },
  ],
  Facts,
};
export const RockSettingsPage = () => <SimpleSettingsPage view={view} />;

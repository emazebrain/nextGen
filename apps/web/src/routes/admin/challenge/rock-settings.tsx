/**
 * Every setting of Rock or Rocket (ADR 0050). Checked as you type with the same rules the game and the API use, beside
 * the length of the game and the number of objects these settings give.
 */
import { Alert, Button, Card, Chip } from "@emb/ui";
import { DEFAULT_SETTINGS, LIMITS, MIX_B, checkSettings, gameFacts, type Issue, type RockSettings } from "@emb/game-rock-or-rocket/settings";
import { rocksBetween } from "@emb/game-rock-or-rocket/order";
import { useT, type MessageId } from "../../../i18n/index.tsx";
import { NumberField } from "./fields.tsx";
import { GameSettingsPage, type SettingsFormProps } from "./game-settings.tsx";
import { DraftActions, RuleState } from "./rule-draft.tsx";
import { sameBody, useRuleForm } from "./rules.tsx";
import { clock } from "./shared.tsx";

type Key = keyof RockSettings;
const PARTS: Array<{ part: string; keys: Key[] }> = [
  { part: "pace", keys: ["every_s", "shown_s"] },
  { part: "objects", keys: ["rocks_q", "rockets_q", "blocks"] },
  { part: "practice", keys: ["pass_rocks", "pass_rockets"] },
  { part: "least", keys: ["least_rocks", "least_rockets"] },
];

export const RockSettingsPage = () => <GameSettingsPage id="rock-or-rocket" form={(p) => <SettingsForm {...p} />} />;

function SettingsForm({ rule, rules, onNotice }: SettingsFormProps) {
  const t = useT();
  const { form: s, setForm, dirty, reset } = useRuleForm<RockSettings>(rule, DEFAULT_SETTINGS);
  const { errors } = checkSettings(s);
  const say = (i: Issue) => t(`rock.issue.${i.code}` as MessageId, { n: i.n ?? 0 });
  const sound = !errors.some((e) => e.code === "out_of_range");
  const f = sound ? gameFacts(s) : null;
  const mix = (over: Partial<RockSettings>) => ({ rocks_q: s.rocks_q, rockets_q: s.rockets_q, ...over });
  const between = f ? rocksBetween(s) : null;
  return (
    <div className="chal-settings">
      <div className="chal-stack">
        {PARTS.map(({ part, keys }) => (
          <Card key={part}>
            <h2 className="app-cardtitle">{t(`rock.part.${part}` as MessageId)}</h2>
            <div className="chal-fields">
              {keys.map((k) => {
                const [min, max] = LIMITS[k], bad = errors.find((e) => e.field === k);
                return (
                  <NumberField
                    key={k}
                    label={t(`rock.set.${k}` as MessageId)}
                    hint={t(`rock.hint.${k}` as MessageId)}
                    value={s[k]}
                    limits={LIMITS[k]}
                    onChange={(v) => setForm({ ...s, [k]: v })}
                    {...(bad ? { error: bad.code === "out_of_range" ? t("challenge.problem.range", { min, max }) : say(bad) } : {})}
                  />
                );
              })}
            </div>
            {part === "objects" && (
              <div className="chal-choices">
                <p>{t("rock.mix.hint")}</p>
                <div className="chal-chips">
                  <Button variant="secondary" disabled={sameBody(mix({}), mix({ rocks_q: DEFAULT_SETTINGS.rocks_q, rockets_q: DEFAULT_SETTINGS.rockets_q }))} onClick={() => setForm({ ...s, rocks_q: DEFAULT_SETTINGS.rocks_q, rockets_q: DEFAULT_SETTINGS.rockets_q })}>
                    {t("rock.mix.a")}
                  </Button>
                  <Button variant="secondary" disabled={sameBody(mix({}), mix(MIX_B))} onClick={() => setForm({ ...s, ...MIX_B })}>
                    {t("rock.mix.b")}
                  </Button>
                </div>
              </div>
            )}
          </Card>
        ))}
      </div>
      <aside className="chal-side" tabIndex={0} aria-label={t("rock.facts")}>
        <Card>
          <h2 className="app-cardtitle">{t("rider.status")}</h2>
          <RuleState rule={rule} />
          <div aria-live="polite" className="chal-issues">
            {errors.some((e) => e.field === "game") && <Alert tone="danger" title={t("rider.fix")}>{errors.filter((e) => e.field === "game").map(say).join(" ")}</Alert>}
            {errors.length === 0 && <Chip tone="success">{t("rider.allFits")}</Chip>}
          </div>
          <DraftActions rule={rule} rules={rules} body={s} dirty={dirty} blocked={errors.length > 0} onReset={reset} onNotice={onNotice} />
          {!sameBody(s, DEFAULT_SETTINGS) && (
            <button type="button" className="app-textlink" onClick={() => setForm({ ...DEFAULT_SETTINGS })}>
              {t("rider.toStart")}
            </button>
          )}
        </Card>
        {f && between && (
          <Card>
            <h2 className="app-cardtitle">{t("rock.facts")}</h2>
            <p>
              <strong>{t("rock.facts.length", { time: clock(f.total_s) })}</strong>
            </p>
            <p>{t("rock.facts.objects", { rocks: f.rocks, rockets: f.rockets, share: Math.round(f.rocket_share * 100) })}</p>
            <p>{t("rock.facts.between", { least: between[0], most: between[1] })}</p>
            <ol className="chal-timetable">
              {[
                ["warm", 0, f.warm_up_s, 0] as const,
                ...Array.from({ length: s.blocks }, (_, i) => ["block", f.warm_up_s + i * f.block_s, f.warm_up_s + (i + 1) * f.block_s, i + 1] as const),
                ["end", f.warm_up_s + s.blocks * f.block_s, f.total_s, 0] as const,
              ].map(([part, from, to, n]) => (
                <li key={`${part}${n}`} className={to > 240 ? "is-over" : undefined}>
                  <span className="emb-tnum" dir="ltr">{`${clock(from)}–${clock(to)}`}</span>
                  <span>{t("rock.row", { part, n })}</span>
                </li>
              ))}
            </ol>
            <p className="app-muted">{t("rock.facts.hint")}</p>
          </Card>
        )}
      </aside>
    </div>
  );
}

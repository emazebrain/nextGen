/**
 * Every setting of Rider on a Storm (ADR 0047). The page checks as you type with the same rules the game and the API
 * use, and shows the ride second by second, so parts that don't fit are seen before they are saved.
 */
import { useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Alert, Button, Card, CheckboxField, Chip, MazeLoader, PageHeader, SelectField, Segmented, TextField } from "@emb/ui";
import { THING_NAMES } from "@emb/game-rider-on-a-storm/names";
import {
  DEFAULT_SETTINGS, LIMITS, MAX_SPRINTS, OBSTACLES, QUARTERS, SPEED_LOSS_LIMIT, THINGS, checkSettings, slotsPerSprint, sprintFacts, timetable,
  type Issue, type NumberSetting, type PerQuarter, type ProblemCode, type RiderSettings, type SprintSettings, type Thing, type WarningCode,
} from "@emb/game-rider-on-a-storm/settings";
import { useClinicalRules, type ClinicalRules, type SubjectRules } from "../../../api/challenge.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { useTitle } from "../../../lib/title.ts";
import { LoadError } from "../../shared.tsx";
import { BackLink, NoticeBar, useFlash, type Notice } from "../common.tsx";
import { DraftActions, RuleState } from "./rule-draft.tsx";
import { sameBody, useRuleForm } from "./rules.tsx";
import { clock } from "./shared.tsx";

const ID = "rider-on-a-storm";
const TIME: NumberSetting[] = ["game_s", "free_ride_s", "sprint_s", "pit_s"];
const COUNTING: NumberSetting[] = ["shown_at_once", "view_s", "intro_s", "first_item_s", "share_min", "share_max"];
const SPEED: NumberSetting[] = ["speed_start", "speed_step", "tokens_per_step", "speed_max", "pit_drop", "narrow_s"];

export function RiderSettingsPage() {
  const t = useT();
  const { locale } = usePrefs();
  const q = useClinicalRules();
  const [notice, setNotice] = useFlash();
  const name = localText(CHALLENGE_ENTRIES[ID].manifest.name, locale);
  useTitle(t("rider.settings.title", { name }));
  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return (
    <div className="app-page">
      <BackLink to="/admin/challenge/rules">{t("challenge.tab.rules")}</BackLink>
      <PageHeader title={t("rider.settings.title", { name })} description={t("rider.settings.description")} />
      <NoticeBar notice={notice} />
      <SettingsForm rule={q.data.subjects.find((s) => s.subject === ID)!} rules={q.data} onNotice={setNotice} />
    </div>
  );
}

function SettingsForm({ rule, rules, onNotice }: { rule: SubjectRules; rules: ClinicalRules; onNotice: (n: Notice) => void }) {
  const t = useT();
  const { form: s, setForm, dirty, reset } = useRuleForm<RiderSettings>(rule);
  const { errors, warnings } = checkSettings(s);
  const set = (over: Partial<RiderSettings>) => setForm({ ...s, ...over });
  const errorOf = (field: string) => errors.find((e) => e.field === field && !e.sprint);
  const say = (i: Issue<ProblemCode | WarningCode>) => t(`rider.issue.${i.code}` as MessageId, { n: i.n ?? 0, sprint: i.sprint ?? 0, setting: i.field.includes(".") || i.sprint ? "" : t(`rider.set.${i.field}` as MessageId) });
  const number = (k: NumberSetting) => {
    const [min, max, step] = LIMITS[k], bad = errorOf(k);
    return (
      <NumberField
        key={k}
        label={t(`rider.set.${k}` as MessageId)}
        hint={t(`rider.hint.${k}` as MessageId)}
        value={s[k]}
        limits={[min, max, step]}
        onChange={(v) => set({ [k]: v })}
        {...(TIME.includes(k) && k !== "pit_s" ? { aside: clock(s[k]) } : {})}
        {...(bad ? { error: bad.code === "out_of_range" ? t("challenge.problem.range", { min, max }) : say(bad) } : {})}
      />
    );
  };
  const tick = (k: "extra_sprint" | "extra_question" | "narrow_way_past" | "same_ride" | "show_counts") => (
    <CheckboxField key={k} label={t(`rider.set.${k}` as MessageId)} hint={t(`rider.hint.${k}` as MessageId)} checked={s[k]} onChange={(e) => set({ [k]: e.target.checked })} />
  );
  // Values that are not numbers yet can't be drawn as a timetable.
  const sound = !errors.some((e) => e.code === "out_of_range");
  // Field-level problems are shown at their field; these concern the ride as a whole or one sprint.
  const general = errors.filter((e) => e.sprint || !(e.field in LIMITS));

  return (
    <div className="chal-settings">
      <div className="chal-stack">
        <Card>
          <h2 className="app-cardtitle">{t("rider.part.time")}</h2>
          <div className="chal-fields">{TIME.map(number)}</div>
          <div className="chal-choices">
            {tick("extra_sprint")}
            {s.extra_sprint && tick("extra_question")}
            <Segmented legend={t("rider.set.end")} name="ride-end" value={s.end} onChange={(end) => set({ end })} options={[{ value: "exact", label: t("rider.end.exact") }, { value: "finish_sprint", label: t("rider.end.finish") }]} />
          </div>
        </Card>
        <Card>
          <h2 className="app-cardtitle">{t("rider.part.counting")}</h2>
          <div className="chal-fields">{COUNTING.map(number)}</div>
        </Card>
        <Card>
          <h2 className="app-cardtitle">{t("rider.part.sprints")}</h2>
          <p className="app-muted">{t("rider.sprints.hint")}</p>
          {s.sprints.map((_, i) => (
            <SprintFields key={i} s={s} i={i} sound={sound} errors={errors.filter((e) => e.sprint === i + 1).map(say)} onChange={(row) => set({ sprints: s.sprints.map((x, j) => (j === i ? row : x)) })} onRemove={s.sprints.length > 1 ? () => set({ sprints: s.sprints.filter((_x, j) => j !== i) }) : null} />
          ))}
          {s.sprints.length < MAX_SPRINTS && (
            <Button variant="secondary" icon={<Plus size={18} aria-hidden="true" />} onClick={() => set({ sprints: [...s.sprints, structuredClone(s.sprints[s.sprints.length % DEFAULT_SETTINGS.sprints.length] ?? DEFAULT_SETTINGS.sprints[0]!)] })}>
              {t("rider.sprints.add")}
            </Button>
          )}
        </Card>
        <Card>
          <h2 className="app-cardtitle">{t("rider.part.speed")}</h2>
          <div className="chal-fields">{SPEED.map(number)}</div>
          <div className="chal-scroll" role="region" tabIndex={0} aria-label={t("rider.obstacles")}>
            <table className="emb-table chal-obstacles">
              <caption className="emb-vh">{t("rider.obstacles")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("rider.obstacles")}</th>
                  <th scope="col">{t("rider.obstacle.used")}</th>
                  <th scope="col">{t("rider.obstacle.loss")}</th>
                  <th scope="col">{t("rider.obstacle.pack")}</th>
                </tr>
              </thead>
              <tbody>
                {OBSTACLES.map((o) => {
                  const name = t(`rider.obstacle.${o}` as MessageId), bad = !!errorOf(`speed_loss.${o}`);
                  return (
                    <tr key={o}>
                      <th scope="row">{name}</th>
                      <td>
                        <input type="checkbox" aria-label={`${name}: ${t("rider.obstacle.used")}`} checked={s.obstacles[o]} onChange={(e) => set({ obstacles: { ...s.obstacles, [o]: e.target.checked } })} />
                      </td>
                      <td>
                        <BareNumber label={`${name}: ${t("rider.obstacle.loss")}`} value={s.speed_loss[o]} min={SPEED_LOSS_LIMIT[0]} max={SPEED_LOSS_LIMIT[1]} invalid={bad} onChange={(v) => set({ speed_loss: { ...s.speed_loss, [o]: v } })} />
                      </td>
                      <td>
                        <input type="checkbox" aria-label={`${name}: ${t("rider.obstacle.pack")}`} checked={s.pack_protects[o]} onChange={(e) => set({ pack_protects: { ...s.pack_protects, [o]: e.target.checked } })} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="chal-choices">{tick("narrow_way_past")}</div>
        </Card>
        <Card>
          <h2 className="app-cardtitle">{t("rider.part.other")}</h2>
          <div className="chal-choices">
            {tick("same_ride")}
            {tick("show_counts")}
          </div>
        </Card>
      </div>

      <aside className="chal-side" tabIndex={0} aria-label={t("rider.timetable")}>
        <Card>
          <h2 className="app-cardtitle">{t("rider.status")}</h2>
          <RuleState rule={rule} />
          <div aria-live="polite" className="chal-issues">
            {general.length > 0 && (
              <Alert tone="danger" title={t("rider.fix")}>
                <ul>{general.map((e, i) => <li key={i}>{e.code === "out_of_range" ? t("rider.issue.number", { sprint: e.sprint ?? 0 }) : say(e)}</li>)}</ul>
              </Alert>
            )}
            {errors.length === 0 && warnings.length > 0 && (
              <Alert tone="warning" title={t("rider.check")}>
                <ul>{warnings.map((w, i) => <li key={i}>{say(w)}</li>)}</ul>
              </Alert>
            )}
            {errors.length === 0 && warnings.length === 0 && <Chip tone="success">{t("rider.allFits")}</Chip>}
          </div>
          <DraftActions rule={rule} rules={rules} body={s} dirty={dirty} blocked={errors.length > 0} onReset={reset} onNotice={onNotice} />
          {!sameBody(s, DEFAULT_SETTINGS) && (
            <button type="button" className="app-textlink" onClick={() => setForm(structuredClone(DEFAULT_SETTINGS))}>
              {t("rider.toStart")}
            </button>
          )}
        </Card>
        {sound && (
          <Card>
            <h2 className="app-cardtitle">{t("rider.timetable")}</h2>
            <ol className="chal-timetable">
              {timetable(s).map((r, i) => (
                <li key={i} className={r.to_s > s.game_s ? "is-over" : undefined}>
                  <span className="emb-tnum" dir="ltr">{`${clock(r.from_s)}–${clock(r.to_s)}`}</span>
                  <span>{t("rider.row", { part: r.part, n: r.n })}</span>
                </li>
              ))}
              <li>
                <span className="emb-tnum" dir="ltr">{clock(s.game_s)}</span>
                <span>{t("rider.row", { part: "end", n: 0 })}</span>
              </li>
            </ol>
            <p className="app-muted">{t("rider.timetable.hint")}</p>
          </Card>
        )}
      </aside>
    </div>
  );
}

/** Keeps what was typed, so a field can be empty for a moment; the form then holds NaN, which can't be saved. */
function useTyped(value: number, onChange: (v: number) => void) {
  const [text, setText] = useState(String(value));
  const shown = Number(text) === value || (text.trim() === "" && Number.isNaN(value)) ? text : Number.isNaN(value) || value === null ? "" : String(value);
  return { value: shown, onChange: (raw: string) => (setText(raw), onChange(raw.trim() === "" ? NaN : Number(raw))) };
}
function NumberField({ label, hint, value, limits: [min, max, step], onChange, error, aside }: { label: string; hint: string; value: number; limits: readonly [number, number, number]; onChange: (v: number) => void; error?: string; aside?: string }) {
  const typed = useTyped(value, onChange);
  // Any value in the range is accepted, not only the steps of the arrows; the check decides.
  return <TextField label={label} hint={hint} type="number" inputMode="decimal" min={min} max={max} step={step} value={typed.value} onChange={(e) => typed.onChange(e.target.value)} {...(error ? { error } : {})} {...(aside ? { labelAside: <span className="app-muted emb-tnum">{aside}</span> } : {})} />;
}
function BareNumber({ label, value, min, max, invalid, onChange }: { label: string; value: number; min: number; max: number; invalid: boolean; onChange: (v: number) => void }) {
  const typed = useTyped(value, onChange);
  return <input className="emb-input chal-num" type="number" inputMode="numeric" aria-label={label} aria-invalid={invalid || undefined} min={min} max={max} value={typed.value} onChange={(e) => typed.onChange(e.target.value)} />;
}

function SprintFields({ s, i, sound, errors, onChange, onRemove }: { s: RiderSettings; i: number; sound: boolean; errors: string[]; onChange: (row: SprintSettings) => void; onRemove: (() => void) | null }) {
  const t = useT();
  const { locale } = usePrefs();
  const id = useId();
  const row = s.sprints[i]!, n = i + 1;
  const name = (x: Thing) => localText(THING_NAMES[x]!, locale);
  const facts = sound ? sprintFacts(s, i) : null;
  const quarter = (k: "objects" | "decoys") => (
    <tr>
      <th scope="row">{t(`rider.${k}` as MessageId)}</th>
      {QUARTERS.map((qr, j) => (
        <td key={qr}>
          <BareNumber
            label={t("rider.quarterOf", { what: t(`rider.${k}` as MessageId), quarter: t(`rider.quarter.${qr}` as MessageId), sprint: n })}
            value={row[k][j]!}
            min={0}
            max={30}
            invalid={!Number.isInteger(row[k][j])}
            onChange={(v) => onChange({ ...row, [k]: row[k].map((x, m) => (m === j ? v : x)) as PerQuarter })}
          />
        </td>
      ))}
      <td className="emb-tnum is-numeric">{facts ? (k === "objects" ? facts.objects : facts.distractors) : "–"}</td>
    </tr>
  );
  return (
    <section className="chal-sprint" aria-labelledby={`${id}-t`}>
      <div className="chal-sprint__head">
        <h3 id={`${id}-t`}>{t("rider.sprintN", { n })}</h3>
        {onRemove && (
          <Button variant="secondary" icon={<Trash2 size={18} aria-hidden="true" />} onClick={onRemove}>
            <span className="emb-vh">{t("rider.sprints.remove", { n })}</span>
          </Button>
        )}
      </div>
      <div className="chal-fields">
        <SelectField label={t("rider.count")} value={row.object} onChange={(e) => onChange({ ...row, object: e.target.value as Thing })}>
          {THINGS.map((x) => (
            <option key={x} value={x}>
              {name(x)}
            </option>
          ))}
        </SelectField>
        {[0, 1, 2].slice(0, Math.min(3, row.distractors.length + 1)).map((j) => (
          <SelectField
            key={j}
            label={t("rider.distractorN", { n: j + 1 })}
            value={row.distractors[j] ?? ""}
            onChange={(e) => {
              const d = [...row.distractors];
              if (e.target.value) d[j] = e.target.value as Thing;
              else d.splice(j, 1);
              onChange({ ...row, distractors: d });
            }}
          >
            {(j > 0 || !row.distractors[j]) && <option value="">{t("rider.none")}</option>}
            {THINGS.map((x) => (
              <option key={x} value={x}>
                {name(x)}
              </option>
            ))}
          </SelectField>
        ))}
      </div>
      <div className="chal-scroll" role="region" tabIndex={0} aria-label={t("rider.quarters", { n })}>
        <table className="emb-table chal-quarters">
          <thead>
            <tr>
              <td />
              {QUARTERS.map((qr) => (
                <th key={qr} scope="col">
                  {t(`rider.quarter.${qr}` as MessageId)}
                </th>
              ))}
              <th scope="col" className="is-numeric">
                {t("rider.total")}
              </th>
            </tr>
          </thead>
          <tbody>
            {quarter("objects")}
            {quarter("decoys")}
          </tbody>
        </table>
      </div>
      {facts && facts.object_every_s !== null && (
        <p className="app-muted">{t("rider.facts", { share: Math.round(facts.share), every: Math.round(facts.object_every_s * 10) / 10, used: facts.objects + facts.distractors, slots: slotsPerSprint(s) })}</p>
      )}
      {errors.map((e, k) => (
        <p key={k} className="emb-field__error">
          {e}
        </p>
      ))}
    </section>
  );
}

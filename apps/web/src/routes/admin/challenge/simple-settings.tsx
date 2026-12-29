/**
 * The settings page of a Challenge Game whose settings are all numbers (ADR 0050, 0051). Checked as you type with the
 * same rules the game and the API use, beside what these settings give.
 */
import type { ReactNode } from "react";
import { Alert, Card, Chip } from "@emb/ui";
import type { ChallengeGameId, RuleCheck, RuleIssue } from "@emb/challenge";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { useT, type MessageId } from "../../../i18n/index.tsx";
import { NumberField } from "./fields.tsx";
import { GameSettingsPage, type SettingsFormProps } from "./game-settings.tsx";
import { DraftActions, RuleState } from "./rule-draft.tsx";
import { sameBody, useRuleForm } from "./rules.tsx";
import { clock } from "./shared.tsx";
import { TippedTitle, type TipId } from "./tips.tsx";

type Numbers<S> = { [K in keyof S]: number };
export interface SimpleSettings<S> {
  id: ChallengeGameId;
  starting: S;
  /** What settings mean that were saved before some of the numbers existed, where that is not the starting value. */
  before?: Partial<S>;
  limits: Record<keyof S & string, readonly [min: number, max: number, step: number]>;
  check: (s: unknown) => RuleCheck;
  /** The cards of the page, in order, with the settings on each. */
  parts: Array<{ part: string; keys: Array<keyof S & string>; more?: (s: S, set: (over: Partial<S>) => void) => ReactNode }>;
  /** How long the game is and what it holds; asked only while every number is in its range. */
  Facts: (p: { s: S }) => ReactNode;
}

export function SimpleSettingsPage<S extends Numbers<S>>({ view }: { view: SimpleSettings<S> }) {
  return <GameSettingsPage id={view.id} form={(p) => <SettingsForm view={view} {...p} />} />;
}

function SettingsForm<S extends Numbers<S>>({ view, rule, rules, onNotice }: SettingsFormProps & { view: SimpleSettings<S> }) {
  const t = useT();
  const { form: s, setForm, dirty, reset } = useRuleForm<S>(rule, { ...view.starting, ...view.before });
  const { errors } = view.check(s), { words } = CHALLENGE_ENTRIES[view.id], { Facts } = view;
  const say = (i: RuleIssue) => (i.code === "not_a_choice" ? t("challenge.problem.unknown") : t(`${words}.issue.${i.code}` as MessageId, { n: i.n ?? 0 }));
  const whole = errors.filter((e) => !(e.field in view.limits));
  const set = (over: Partial<S>) => setForm({ ...s, ...over });
  return (
    <div className="chal-settings">
      <div className="chal-stack">
        {view.parts.map(({ part, keys, more }) => (
          <Card key={part}>
            <TippedTitle id={`${words}.tip.part.${part}` as TipId}>{t(`${words}.part.${part}` as MessageId)}</TippedTitle>
            <div className="chal-fields">
              {keys.map((k) => {
                const [min, max] = view.limits[k], bad = errors.find((e) => e.field === k);
                return (
                  <NumberField
                    key={k}
                    label={t(`${words}.set.${k}` as MessageId)}
                    hint={t(`${words}.hint.${k}` as MessageId)}
                    tip={`${words}.tip.${k}` as TipId}
                    start={view.starting[k]}
                    value={s[k]}
                    limits={view.limits[k]}
                    onChange={(v) => set({ [k]: v } as Partial<S>)}
                    {...(bad ? { error: bad.code === "out_of_range" ? t("challenge.problem.range", { min, max }) : say(bad) } : {})}
                  />
                );
              })}
            </div>
            {more?.(s, set)}
          </Card>
        ))}
      </div>
      <aside className="chal-side" tabIndex={0} aria-label={t("challenge.gameFacts")}>
        <Card>
          <TippedTitle id="challenge.tip.status">{t("rider.status")}</TippedTitle>
          <RuleState rule={rule} />
          <div aria-live="polite" className="chal-issues">
            {whole.length > 0 && (
              <Alert tone="danger" title={t("rider.fix")}>
                {whole.map(say).join(" ")}
              </Alert>
            )}
            {errors.length === 0 && <Chip tone="success">{t("rider.allFits")}</Chip>}
          </div>
          <DraftActions rule={rule} rules={rules} body={s} dirty={dirty} blocked={errors.length > 0} onReset={reset} onNotice={onNotice} />
          {!sameBody(s, view.starting) && (
            <button type="button" className="app-textlink" onClick={() => setForm({ ...view.starting })}>
              {t("rider.toStart")}
            </button>
          )}
        </Card>
        {!errors.some((e) => e.code === "out_of_range") && (
          <Card>
            <TippedTitle id="challenge.tip.facts">{t("challenge.gameFacts")}</TippedTitle>
            <Facts s={s} />
            <p className="app-muted">{t("challenge.gameFacts.hint")}</p>
          </Card>
        )}
      </aside>
    </div>
  );
}

/** The parts of a game one after the other, with their times. */
export function Timetable({ rows }: { rows: Array<{ key: string; from: number; to: number; label: string }> }) {
  return (
    <ol className="chal-timetable">
      {rows.map(({ key, from, to, label }) => (
        <li key={key} className={to > 240 ? "is-over" : undefined}>
          <span className="emb-tnum" dir="ltr">{`${clock(from)}–${clock(to)}`}</span>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

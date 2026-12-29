/** Clinical Rules (ADR 0047): who approves, the set, what the results screen shows first, and every approved version. */
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button, Card, CheckboxField, EmptyState, MazeLoader, PageHeader, SelectField, TextField } from "@emb/ui";
import { CHALLENGE_GAMES, MEASURES, STARTING_RULES, canonical, checkRules, isChallengeGame, withAllGames, type ResultRules, type SetRules } from "@emb/challenge";
import { useClinicalRules, useNameApprover, useRuleHistory, type ClinicalRules, type RuleVersion, type SubjectRules } from "../../../api/challenge.ts";
import { CHALLENGE_ENTRIES } from "../../../challenge/registry.ts";
import { localText } from "../../../games/registry.ts";
import { usePrefs, useT, type MessageId } from "../../../i18n/index.tsx";
import { useTitle } from "../../../lib/title.ts";
import { LoadError } from "../../shared.tsx";
import { routerLink, useMoney } from "../billing.tsx";
import { NoticeBar, useFlash, type Notice } from "../common.tsx";
import { DraftActions, RuleState } from "./rule-draft.tsx";
import { MeasureTip, Tip, TippedTitle, type TipId } from "./tips.tsx";
import { ChallengeTabs, VersionChip, subjectName, useWhen } from "./shared.tsx";

export const sameBody = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** The form's own copy of a rule: starts from the draft, or from what is approved, and follows both when they change. */
/** `start` fills in what a draft written before a setting existed lacks. */
export function useRuleForm<T extends object>(rule: SubjectRules, start?: T): { form: T; setForm: (f: T) => void; dirty: boolean; reset: () => void } {
  const saved = (rule.draft?.body ?? rule.current.body) as T;
  const full = { ...start, ...saved } as T;
  const [form, setForm] = useState<T>(full);
  const stamp = JSON.stringify(full);
  useEffect(() => setForm(JSON.parse(stamp) as T), [stamp]);
  return { form, setForm, dirty: !sameBody(form, saved), reset: () => setForm(full) };
}

export function ClinicalRulesPage() {
  const t = useT();
  const { locale } = usePrefs();
  const q = useClinicalRules();
  const [notice, setNotice] = useFlash();
  useTitle(t("challenge.tab.rules"));
  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  const rule = (s: string) => q.data.subjects.find((x) => x.subject === s)!;
  return (
    <div className="app-page">
      <PageHeader title={t("challenge.tab.rules")} description={t("challenge.rules.description")} />
      <ChallengeTabs />
      <NoticeBar notice={notice} />
      <div className="chal-stack">
        <ApproverCard rules={q.data} onNotice={setNotice} />
        <Card>
          <TippedTitle id="challenge.tip.games">{t("challenge.gameSettings")}</TippedTitle>
          <ul className="chal-games">
            {/* While a new version goes out, the server may not know the newest game yet. */}
            {CHALLENGE_GAMES.filter(rule).map((id) => (
              <li key={id}>
                <div>
                  <span className="emb-tipped">
                    <strong>{routerLink({ href: `/admin/challenge/rules/${id}`, className: "app-textlink", children: localText(CHALLENGE_ENTRIES[id].manifest.name, locale) })}</strong>
                    <Tip id={`challenge.tip.game.${id}` satisfies TipId} label={localText(CHALLENGE_ENTRIES[id].manifest.name, locale)} />
                  </span>
                  <RuleState rule={rule(id)} />
                </div>
                {routerLink({ href: `/admin/challenge/rules/${id}`, className: "emb-btn emb-btn--secondary", children: t("challenge.openSettings") })}
              </li>
            ))}
          </ul>
        </Card>
        <SetCard rule={rule("set")} rules={q.data} onNotice={setNotice} />
        <ResultsCard rule={rule("results")} rules={q.data} onNotice={setNotice} />
        <HistoryCard />
      </div>
    </div>
  );
}

function ApproverCard({ rules, onNotice }: { rules: ClinicalRules; onNotice: (n: Notice) => void }) {
  const t = useT();
  const name = useNameApprover();
  const [who, setWho] = useState("");
  // Nobody names themselves; the API and the database say the same.
  const others = rules.admins.filter((a) => !a.me && a.id !== rules.lead?.user_id);
  return (
    <Card>
      <TippedTitle id="challenge.tip.approver">{t("challenge.approver")}</TippedTitle>
      <p>{rules.lead ? t(rules.can_approve ? "challenge.approver.you" : "challenge.approver.is", { name: rules.lead.name }) : t("challenge.approver.nobody")}</p>
      <p className="app-muted">{t("challenge.approver.hint")}</p>
      {others.length > 0 ? (
        <form
          className="chal-inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (!who) return;
            name.mutate(who, {
              onSuccess: () => {
                onNotice({ tone: "success", text: t("challenge.approver.saved", { name: others.find((a) => a.id === who)?.name ?? "" }) });
                setWho("");
              },
              onError: () => onNotice({ tone: "danger", text: t("challenge.err.save") }),
            });
          }}
        >
          <SelectField label={t(rules.lead ? "challenge.approver.change" : "challenge.approver.choose")} tip={<Tip id="challenge.tip.who" label={t(rules.lead ? "challenge.approver.change" : "challenge.approver.choose")} />} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">{t("challenge.approver.pick")}</option>
            {others.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </SelectField>
          <Button type="submit" variant="secondary" disabled={!who} loading={name.isPending}>
            {t("challenge.approver.save")}
          </Button>
        </form>
      ) : (
        <p>{t(rules.lead ? "challenge.approver.noOthersToChange" : "challenge.approver.noOthers")}</p>
      )}
      <p className="app-muted">
        {t("challenge.approver.missing")}{" "}
        {routerLink({ href: "/admin/users/new", className: "app-textlink", children: t("admin.users.new") })}
      </p>
    </Card>
  );
}

function SetCard({ rule, rules, onNotice }: { rule: SubjectRules; rules: ClinicalRules; onNotice: (n: Notice) => void }) {
  const t = useT();
  const { locale } = usePrefs();
  const money = useMoney();
  // A list from before a game existed does not name it: it is shown at the end, as not in the set.
  const all = <T extends { body: Record<string, unknown> }>(r: T): T => ({ ...r, body: withAllGames(r.body as unknown as SetRules) as unknown as Record<string, unknown> });
  const { form, setForm, dirty, reset } = useRuleForm<SetRules>({ ...rule, current: all(rule.current), draft: rule.draft && all(rule.draft) });
  const problems = checkRules("set", form).errors;
  const included = form.games.filter((g) => g.included).length;
  const move = (i: number, by: number) => {
    const games = [...form.games];
    [games[i], games[i + by]] = [games[i + by]!, games[i]!];
    setForm({ ...form, games });
  };
  return (
    <Card>
      <TippedTitle id="challenge.tip.set">{t("challenge.subject.set")}</TippedTitle>
      <RuleState rule={rule} />
      <div className="pform">
        <fieldset className="billing-steps" aria-label={t("challenge.set.games")}>
          <legend className="emb-field__label emb-tipped">
            {t("challenge.set.games")}
            <Tip id="challenge.tip.setGames" label={t("challenge.set.games")} />
          </legend>
          {form.games.map((g, i) => (
            <div key={g.id} className="chal-order">
              <CheckboxField label={localText(CHALLENGE_ENTRIES[g.id].manifest.name, locale)} checked={g.included} onChange={(e) => setForm({ ...form, games: form.games.map((x) => (x.id === g.id ? { ...x, included: e.target.checked } : x)) })} />
              {form.games.length > 1 && (
                <span className="chal-chips">
                  <Button variant="secondary" disabled={i === 0} onClick={() => move(i, -1)} icon={<ArrowUp size={18} aria-hidden="true" />}>
                    <span className="emb-vh">{t("challenge.set.up")}</span>
                  </Button>
                  <Button variant="secondary" disabled={i === form.games.length - 1} onClick={() => move(i, 1)} icon={<ArrowDown size={18} aria-hidden="true" />}>
                    <span className="emb-vh">{t("challenge.set.down")}</span>
                  </Button>
                </span>
              )}
            </div>
          ))}
          {problems.some((p) => p.code === "no_games") && <p className="emb-field__error">{t("challenge.problem.no_games")}</p>}
        </fieldset>
        <TextField
          label={t("challenge.set.repeat")}
          hint={t("challenge.set.repeatHint")}
          tip={<Tip id="challenge.tip.repeat" label={t("challenge.set.repeat")} range={{ limits: [0, 24, 1], start: STARTING_RULES.set.repeat_warning_months }} />}
          type="number"
          min={0}
          max={24}
          value={Number.isNaN(form.repeat_warning_months) || form.repeat_warning_months === null ? "" : form.repeat_warning_months}
          onChange={(e) => setForm({ ...form, repeat_warning_months: e.target.value === "" ? NaN : Number(e.target.value) })}
          {...(problems.some((p) => p.field === "repeat_warning_months") ? { error: t("challenge.problem.range", { min: 0, max: 24 }) } : {})}
        />
        <p className="app-muted">
          {t("challenge.set.price", { count: included, each: money.cents(rules.price_cents), total: money.cents(rules.price_cents * included) })}{" "}
          {routerLink({ href: "/admin/billing/settings", className: "app-textlink", children: t("challenge.set.priceLink") })} <Tip id="challenge.tip.price" label={t("challenge.set.priceLabel")} />
        </p>
        <DraftActions rule={rule} rules={rules} body={form} dirty={dirty} blocked={problems.length > 0} onReset={reset} onNotice={onNotice} />
      </div>
    </Card>
  );
}

function ResultsCard({ rule, rules, onNotice }: { rule: SubjectRules; rules: ClinicalRules; onNotice: (n: Notice) => void }) {
  const t = useT();
  const { form, setForm, dirty, reset } = useRuleForm<ResultRules>(rule);
  const problems = checkRules("results", form).errors;
  return (
    <Card>
      <TippedTitle id="challenge.tip.results">{t("challenge.subject.results")}</TippedTitle>
      <RuleState rule={rule} />
      <p>{t("challenge.results.hint")}</p>
      <div className="pform">
        <fieldset className="billing-steps chal-measures" aria-label={t("challenge.results.first")}>
          <legend className="emb-field__label emb-tipped">
            {t("challenge.results.first")}
            <Tip id="challenge.tip.first" label={t("challenge.results.first")} />
          </legend>
          {MEASURES.map((m) => (
            // Always kept in the one order the screen has, so ticking a box off and on is no change.
            <CheckboxField key={m} label={t(`challenge.measure.${m}` as MessageId)} tip={<MeasureTip measure={m} label={t(`challenge.measure.${m}` as MessageId)} />} checked={form.first.includes(m)} onChange={(e) => setForm({ first: MEASURES.filter((x) => (x === m ? e.target.checked : form.first.includes(x))) })} />
          ))}
          {problems.length > 0 && <p className="emb-field__error">{t("challenge.problem.no_measures")}</p>}
        </fieldset>
        <DraftActions rule={rule} rules={rules} body={form} dirty={dirty} blocked={problems.length > 0} onReset={reset} onNotice={onNotice} />
      </div>
    </Card>
  );
}

function HistoryCard() {
  const t = useT();
  const when = useWhen();
  const q = useRuleHistory();
  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  return (
    <section>
      <TippedTitle id="challenge.tip.history">{t("challenge.history")}</TippedTitle>
      {q.data.length === 0 ? (
        <EmptyState title={t("challenge.history.none")}>{t("challenge.history.noneHint")}</EmptyState>
      ) : (
        <ol className="chal-history">
          {q.data.map((v) => (
            <li key={`${v.subject}-${v.version}`}>
              <div className="chal-chips">
                <strong>{t(subjectName(v.subject))}</strong>
                <VersionChip version={v.version} />
              </div>
              <p className="app-muted">{t("challenge.approvedBy", { name: v.approved_by, when: when(v.approved_at) })}</p>
              <p>
                <bdi>{v.why}</bdi>
              </p>
              <Changed version={v} all={q.data} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The settings of a game that this version changed, by name. */
function Changed({ version: v, all }: { version: RuleVersion; all: RuleVersion[] }) {
  const t = useT();
  if (!isChallengeGame(v.subject)) return null;
  const words = CHALLENGE_ENTRIES[v.subject].words;
  const before = all.find((x) => x.subject === v.subject && x.version === v.version - 1);
  if (!before) return null;
  const names = Object.keys(v.body).filter((k) => !sameBody(v.body[k], before.body[k])).map((k) => t(`${words}.set.${k}` as MessageId));
  return names.length ? <p className="app-muted">{t("challenge.history.changed", { names: names.join(", ") })}</p> : null;
}

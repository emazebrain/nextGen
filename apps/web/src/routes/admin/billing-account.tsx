/**
 * Restricting, suspending and reactivating a clinic, and payment plans, for the platform admin (billing design
 * document, "Restricted and suspended" and "Set up a payment plan"). Nothing here happens automatically.
 */
import { useState, type FormEvent } from "react";
import { useIntl } from "react-intl";
import { Alert, Button, Card, Chip, ConfirmDialog, SelectField, TextField, type ChipTone } from "@emb/ui";
import { amountText, useClinicAccount, useEndPlan, useMakePlan, useSetAccount, type AccountState, type PaymentPlan, type Statement } from "../../api/billing.ts";
import { ApiError } from "../../api/http.ts";
import { useT, type MessageId } from "../../i18n/index.tsx";
import { useMoney } from "./billing.tsx";
import { useDay } from "./billing-statements.tsx";
import type { Notice } from "./common.tsx";
import { LogFact, LogWithMore } from "./billing-log.tsx";

const TONE: Record<AccountState, ChipTone> = { active: "success", restricted: "warning", suspended: "danger" };

export function AccountChip({ state }: { state: AccountState }) {
  const t = useT();
  return <Chip tone={TONE[state]}>{t(`billing.account.${state}` as MessageId)}</Chip>;
}

/** On the clinic page: the account's state, the three actions, and who changed it when and why. */
export function AccountCard({ clinic, onNotice }: { clinic: string; onNotice: (n: Notice) => void }) {
  const t = useT();
  const day = useDay();
  const q = useClinicAccount(clinic);
  const set = useSetAccount(clinic);
  const intl = useIntl();
  const [target, setTarget] = useState<AccountState | null>(null);
  const [reason, setReason] = useState("");
  const state = q.data?.state ?? "active";
  const others = (["restricted", "suspended", "active"] as const).filter((s) => s !== state);
  const confirm = () => {
    if (!target || !reason.trim()) return;
    set.mutate(
      { state: target, reason: reason.trim() },
      {
        onSuccess: () => {
          onNotice({ tone: "success", text: t(`billing.account.done.${target}` as MessageId) });
          setTarget(null);
          setReason("");
        },
        onError: () => {
          onNotice({ tone: "danger", text: t("billing.err.save") });
          setTarget(null);
        },
      },
    );
  };
  return (
    <Card as="section" labelledBy="billing-account-title">
      <h2 id="billing-account-title" className="app-cardtitle">
        {t("billing.account.title")} <AccountChip state={state} />
      </h2>
      <p className="app-muted">{t(`billing.account.means.${state}` as MessageId)}</p>
      <div className="billing-actions__buttons">
        {others.map((s) => (
          <Button key={s} variant="secondary" onClick={() => setTarget(s)}>
            {t(`billing.account.do.${s}` as MessageId)}
          </Button>
        ))}
      </div>
      {q.data && q.data.events.length > 0 && (
        <LogWithMore
          rows={q.data.events}
          getKey={(e) => e.id}
          title={t("billing.account.history")}
          renderRow={(e) => (
            <>
              <span>
                <strong>{t(`billing.account.${e.state}` as MessageId)}</strong> · <bdi>{e.reason}</bdi>
              </span>
              <span className="app-muted">
                {day(e.created_at, false)}
                {e.created_by ? (
                  <>
                    {" · "}
                    <bdi>{e.created_by}</bdi>
                  </>
                ) : null}
              </span>
            </>
          )}
          renderFull={(e) => (
            <>
              <p className="billing-logdialog__head">
                <AccountChip state={e.state} />
                <span className="app-muted">{intl.formatDate(new Date(e.created_at), { dateStyle: "long", timeStyle: "short" })}</span>
              </p>
              <dl>
                <LogFact label={t("billing.account.reason")}>
                  <bdi>{e.reason}</bdi>
                </LogFact>
                <LogFact label={t("billing.log.by")}>{e.created_by ? <bdi>{e.created_by}</bdi> : null}</LogFact>
              </dl>
            </>
          )}
        />
      )}
      <ConfirmDialog
        open={target !== null}
        {...(target && target !== "active" ? { tone: "danger" as const } : {})}
        title={target ? t(`billing.account.confirm.${target}` as MessageId) : ""}
        confirmLabel={target ? t(`billing.account.do.${target}` as MessageId) : ""}
        cancelLabel={t("common.cancel")}
        busy={set.isPending}
        onCancel={() => setTarget(null)}
        onConfirm={confirm}
      >
        <p>{target ? t(`billing.account.means.${target}` as MessageId) : ""}</p>
        <TextField label={t("billing.account.reason")} hint={t("billing.account.reasonHint")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required />
      </ConfirmDialog>
    </Card>
  );
}

/** The instalments of a plan: date, amount, and whether the payments so far cover it. Shown to the clinic too. */
export function PlanList({ plan }: { plan: PaymentPlan }) {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  return (
    <ul className="plainlist billing-people">
      {plan.instalments.map((x) => (
        <li key={x.due_date} className="billing-people__row">
          <span>
            {day(x.due_date, false)} · <strong className="emb-tnum">{money.cents(x.amount_cents)}</strong>
          </span>
          <Chip tone={x.paid ? "success" : x.late ? "danger" : "neutral"}>{t(x.paid ? "billing.plan.paid" : x.late ? "billing.plan.late" : "billing.plan.waiting")}</Chip>
        </li>
      ))}
    </ul>
  );
}

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const addMonthsTo = (iso: string, months: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  const dayOfMonth = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(dayOfMonth, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString().slice(0, 10);
};

/** On an issued statement with something left to pay: make a plan (equal instalments), or end the live one. */
export function PlanSection({ s, plan, onNotice }: { s: Statement; plan: PaymentPlan | null; onNotice: (n: Notice) => void }) {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  const make = useMakePlan(s.id);
  const end = useEndPlan(s.id);
  const [form, setForm] = useState({ count: "3", first: new Date().toLocaleDateString("en-CA"), every: "month" as "week" | "two_weeks" | "month" });
  const [ending, setEnding] = useState(false);
  const [reason, setReason] = useState("");
  const count = Math.min(24, Math.max(2, Number(form.count) || 2));
  const each = Math.floor(s.balance_cents / count);
  // The last instalment takes the cents that do not divide evenly.
  const preview = Array.from({ length: count }, (_, i) => ({
    due_date: form.every === "month" ? addMonthsTo(form.first, i) : addDays(form.first, i * (form.every === "week" ? 7 : 14)),
    amount_cents: i === count - 1 ? s.balance_cents - each * (count - 1) : each,
  }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    make.mutate(preview, {
      onSuccess: () => onNotice({ tone: "success", text: t("billing.plan.made") }),
      onError: (err) => onNotice({ tone: "danger", text: t(err instanceof ApiError && err.code === "date_past" ? "billing.plan.datePast" : "billing.err.save") }),
    });
  };
  return (
    <Card as="section" labelledBy="billing-plan-title">
      <h2 id="billing-plan-title" className="app-cardtitle">
        {t("billing.plan.title")}
      </h2>
      {plan ? (
        <>
          <p className="app-muted">{t("billing.plan.liveHint")}</p>
          <PlanList plan={plan} />
          <div className="billing-actions__buttons">
            <Button variant="secondary" onClick={() => setEnding(true)}>
              {t("billing.plan.end")}
            </Button>
          </div>
        </>
      ) : (
        <p className="app-muted">{t("billing.plan.hint", { amount: money.cents(s.balance_cents) })}</p>
      )}
      {s.balance_cents >= 2 && (
        <form className="pform" onSubmit={submit}>
          {plan && <Alert tone="info">{t("billing.plan.replaceHint")}</Alert>}
          <div className="billing-fields">
            <TextField label={t("billing.plan.count")} type="number" inputMode="numeric" min={2} max={24} value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} required />
            <TextField label={t("billing.plan.first")} type="date" value={form.first} min={new Date().toLocaleDateString("en-CA")} onChange={(e) => setForm({ ...form, first: e.target.value })} required />
            <SelectField label={t("billing.plan.every")} value={form.every} onChange={(e) => setForm({ ...form, every: e.target.value as typeof form.every })}>
              <option value="week">{t("billing.plan.every.week")}</option>
              <option value="two_weeks">{t("billing.plan.every.two_weeks")}</option>
              <option value="month">{t("billing.plan.every.month")}</option>
            </SelectField>
          </div>
          <p className="app-muted">
            {preview.map((x) => `${day(x.due_date, false)}: ${amountText(x.amount_cents, 100)}`).join(" · ")}
          </p>
          <div className="pform__actions">
            <Button type="submit" variant="secondary" loading={make.isPending}>
              {t(plan ? "billing.plan.replace" : "billing.plan.make")}
            </Button>
          </div>
        </form>
      )}
      <ConfirmDialog
        open={ending}
        tone="danger"
        title={t("billing.plan.end.title")}
        confirmLabel={t("billing.plan.end")}
        cancelLabel={t("common.cancel")}
        busy={end.isPending}
        onCancel={() => setEnding(false)}
        onConfirm={() => {
          if (!reason.trim()) return;
          end.mutate(reason.trim(), {
            onSuccess: () => {
              setEnding(false);
              setReason("");
              onNotice({ tone: "success", text: t("billing.plan.ended") });
            },
            onError: () => {
              setEnding(false);
              onNotice({ tone: "danger", text: t("billing.err.save") });
            },
          });
        }}
      >
        <p>{t("billing.plan.end.body")}</p>
        <TextField label={t("billing.credit.reason")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required />
      </ConfirmDialog>
    </Card>
  );
}

/**
 * Follow-up on unpaid statements, for the platform admin (billing design document, "Missed payments"): the reminders
 * that are due, the clinics to call and those awaiting a decision, and a clinic's contact log. Clinics never see this.
 */
import { useState, type FormEvent } from "react";
import { useIntl } from "react-intl";
import { Link } from "react-router";
import { Send } from "lucide-react";
import { Button, Card, Chip, SelectField, TextAreaField, TextField } from "@emb/ui";
import { useContacts, useFollowUp, useLogContact, useSendReminders, type ContactChannel, type ContactOutcome, type FollowUpClinic } from "../../api/billing.ts";
import { useT, type MessageId } from "../../i18n/index.tsx";
import { useMoney } from "./billing.tsx";
import { useDay } from "./billing-statements.tsx";
import type { Notice } from "./common.tsx";
import { AccountChip } from "./billing-account.tsx";
import { LogFact, LogWithMore } from "./billing-log.tsx";

const OUTCOMES: ContactOutcome[] = ["no_answer", "promised", "disputes", "plan_requested", "paid", "other"];
const CHANNELS: ContactChannel[] = ["call", "email", "message", "other"];
const today = () => new Date().toLocaleDateString("en-CA");

function ClinicRows({ rows }: { rows: FollowUpClinic[] }) {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  return (
    <ul className="plainlist billing-people">
      {rows.map((c) => (
        <li key={c.clinic_id} className="billing-people__row">
          <span>
            <Link to={`/admin/billing/clinics/${c.clinic_id}`}>
              <bdi>{c.clinic_name}</bdi>
            </Link>
            {c.repeated ? <> <Chip tone="danger">{t("billing.follow.repeated")}</Chip></> : null}
            {c.account_state && c.account_state !== "active" ? <> <AccountChip state={c.account_state} /></> : null}
            {c.contact_phone ? (
              <span className="app-muted">
                {" · "}
                {c.contact_name ? <bdi>{c.contact_name} </bdi> : null}
                <bdi dir="ltr">{c.contact_phone}</bdi>
              </span>
            ) : null}
          </span>
          <span className="emb-tnum">
            {money.cents(c.overdue_cents)} <span className="app-muted">· {t("billing.owed.daysLate", { count: c.days_overdue })}</span>
            {c.last_contact ? (
              <span className="app-muted">
                {" · "}
                {t("billing.follow.last", { outcome: t(`billing.outcome.${c.last_contact.outcome}` as MessageId), date: day(c.last_contact.contacted_on, false) })}
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** On the overview: what needs the platform admin today. Nothing when there is nothing to do. */
export function FollowUpCard({ onNotice }: { onNotice: (n: Notice) => void }) {
  const t = useT();
  const q = useFollowUp();
  const send = useSendReminders();
  const f = q.data;
  const clear = f?.can_reactivate ?? [];
  if (!f || (f.reminders.length === 0 && f.to_call.length === 0 && f.awaiting_decision.length === 0 && clear.length === 0)) return null;
  const kinds = (["reminder", "overdue", "final"] as const).map((k) => [k, f.reminders.filter((r) => r.kind === k).length] as const).filter(([, n]) => n > 0);
  return (
    <Card as="section" labelledBy="billing-follow-title">
      <h2 id="billing-follow-title" className="app-cardtitle">
        {t("billing.follow.title")}
      </h2>
      {f.reminders.length > 0 && (
        <div className="billing-actions">
          <span>
            {t("billing.follow.due", { count: f.reminders.length })}{" "}
            <span className="app-muted">{kinds.map(([k, n]) => t(`billing.follow.kind.${k}` as MessageId, { count: n })).join(" · ")}</span>
          </span>
          <Button
            loading={send.isPending}
            icon={<Send size={18} aria-hidden="true" />}
            onClick={() =>
              send.mutate(undefined, {
                onSuccess: (r) => onNotice({ tone: r.sent === r.due ? "success" : "danger", text: t("billing.follow.sent", { sent: r.sent, due: r.due }) }),
                onError: () => onNotice({ tone: "danger", text: t("billing.err.save") }),
              })
            }
          >
            {t("billing.follow.send", { count: f.reminders.length })}
          </Button>
        </div>
      )}
      {f.awaiting_decision.length > 0 && (
        <>
          <h3 className="app-cardtitle">{t("billing.follow.decision", { count: f.awaiting_decision.length })}</h3>
          <p className="app-muted">{t("billing.follow.decisionHint")}</p>
          <ClinicRows rows={f.awaiting_decision} />
        </>
      )}
      {clear.length > 0 && (
        <>
          <h3 className="app-cardtitle">{t("billing.follow.reactivate", { count: clear.length })}</h3>
          <p className="app-muted">{t("billing.follow.reactivateHint")}</p>
          <ul className="plainlist billing-people">
            {clear.map((c) => (
              <li key={c.clinic_id} className="billing-people__row">
                <Link to={`/admin/billing/clinics/${c.clinic_id}`}>
                  <bdi>{c.clinic_name}</bdi>
                </Link>
                <AccountChip state={c.account_state} />
              </li>
            ))}
          </ul>
        </>
      )}
      {f.to_call.length > 0 && (
        <>
          <h3 className="app-cardtitle">{t("billing.follow.toCall", { count: f.to_call.length })}</h3>
          <ClinicRows rows={f.to_call} />
        </>
      )}
    </Card>
  );
}

/** On the clinic page: the calls and messages about its bill, and a form to log one. */
export function ContactLogCard({ clinic, onNotice }: { clinic: string; onNotice: (n: Notice) => void }) {
  const t = useT();
  const day = useDay();
  const list = useContacts(clinic);
  const log = useLogContact(clinic);
  const intl = useIntl();
  const blank = { contacted_on: today(), channel: "call" as ContactChannel, person: "", outcome: "no_answer" as ContactOutcome, promised_date: "", note: "" };
  const [form, setForm] = useState(blank);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (form.outcome === "promised" && !form.promised_date) return onNotice({ tone: "danger", text: t("billing.contact.needDate") });
    log.mutate(
      {
        contacted_on: form.contacted_on,
        channel: form.channel,
        outcome: form.outcome,
        ...(form.person.trim() ? { person: form.person.trim() } : {}),
        ...(form.outcome === "promised" ? { promised_date: form.promised_date } : {}),
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
      },
      { onSuccess: () => { setForm(blank); onNotice({ tone: "success", text: t("billing.contact.logged") }); }, onError: () => onNotice({ tone: "danger", text: t("billing.err.save") }) },
    );
  };
  return (
    <Card as="section" labelledBy="billing-contact-log">
      <h2 id="billing-contact-log" className="app-cardtitle">
        {t("billing.contact.title")}
      </h2>
      <p className="app-muted">{t("billing.contact.hint")}</p>
      <div className="billing-two">
        <form className="pform" onSubmit={submit}>
          <div className="billing-fields">
            <TextField label={t("billing.contact.date")} type="date" value={form.contacted_on} onChange={(e) => setForm({ ...form, contacted_on: e.target.value })} required />
            <SelectField label={t("billing.contact.channel")} value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as ContactChannel })}>
              {CHANNELS.map((ch) => (
                <option key={ch} value={ch}>
                  {t(`billing.channel.${ch}` as MessageId)}
                </option>
              ))}
            </SelectField>
          </div>
          <TextField label={t("billing.contact.person")} value={form.person} onChange={(e) => setForm({ ...form, person: e.target.value })} maxLength={120} />
          <div className="billing-fields">
            <SelectField label={t("billing.contact.outcome")} value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value as ContactOutcome })}>
              {OUTCOMES.map((o) => (
                <option key={o} value={o}>
                  {t(`billing.outcome.${o}` as MessageId)}
                </option>
              ))}
            </SelectField>
            {form.outcome === "promised" && (
              <TextField label={t("billing.contact.promised")} hint={t("billing.contact.promisedHint")} type="date" value={form.promised_date} min={today()} onChange={(e) => setForm({ ...form, promised_date: e.target.value })} required />
            )}
          </div>
          <TextAreaField label={t("billing.contact.note")} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={1000} rows={3} />
          <div className="pform__actions">
            <Button type="submit" variant="secondary" loading={log.isPending}>
              {t("billing.contact.log")}
            </Button>
          </div>
        </form>
        <div>
          {!list.data || list.data.length === 0 ? (
            <p className="app-muted">{t("billing.contact.none")}</p>
          ) : (
            <LogWithMore
              rows={list.data}
              getKey={(k) => k.id}
              title={t("billing.contact.title")}
              renderRow={(k) => (
                <>
                  <span>
                    <strong>{t(`billing.outcome.${k.outcome}` as MessageId)}</strong>
                    {k.promised_date ? ` ${day(k.promised_date, false)}` : ""} · {t(`billing.channel.${k.channel}` as MessageId)}
                    {k.person ? (
                      <>
                        {" · "}
                        <bdi>{k.person}</bdi>
                      </>
                    ) : null}
                    {k.note ? (
                      <span className="app-muted">
                        {" · "}
                        <bdi>{k.note}</bdi>
                      </span>
                    ) : null}
                  </span>
                  <span className="app-muted">
                    {day(k.contacted_on, false)}
                    {k.created_by ? (
                      <>
                        {" · "}
                        <bdi>{k.created_by}</bdi>
                      </>
                    ) : null}
                  </span>
                </>
              )}
              renderFull={(k) => (
                <>
                  <p className="billing-logdialog__head">
                    <strong>
                      {t(`billing.outcome.${k.outcome}` as MessageId)}
                      {k.promised_date ? ` ${day(k.promised_date)}` : ""}
                    </strong>
                    <span className="app-muted">{day(k.contacted_on)}</span>
                  </p>
                  <dl>
                    <LogFact label={t("billing.contact.channel")}>{t(`billing.channel.${k.channel}` as MessageId)}</LogFact>
                    <LogFact label={t("billing.contact.person")}>{k.person ? <bdi>{k.person}</bdi> : null}</LogFact>
                    <LogFact label={t("billing.contact.note")}>{k.note ? <bdi>{k.note}</bdi> : null}</LogFact>
                    <LogFact label={t("billing.log.by")}>
                      {k.created_by ? <bdi>{k.created_by}</bdi> : null}
                      {k.created_by ? " · " : ""}
                      {intl.formatDate(new Date(k.created_at), { dateStyle: "medium", timeStyle: "short" })}
                    </LogFact>
                  </dl>
                </>
              )}
            />
          )}
        </div>
      </div>
    </Card>
  );
}

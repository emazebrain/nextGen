/**
 * Statements for the platform admin (billing design document, "Monthly cycle"): the month's drafts, one statement
 * with its lines, payments and credits, what is owed, and the billing settings. No patient names reach this screen.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useIntl } from "react-intl";
import { Link, useNavigate, useParams } from "react-router";
import { Trash2, Undo2 } from "lucide-react";
import { Alert, Button, Card, CheckboxField, Chip, ConfirmDialog, DataList, MazeLoader, PageHeader, SelectField, TextAreaField, TextField, type ChipTone, type Column } from "@emb/ui";
import {
  amountText,
  parseAmount,
  useAddCredit,
  useAddLine,
  useExtendDue,
  useBillingSettings,
  useCreateDrafts,
  useDeleteDraft,
  useIssueStatements,
  useRecalculate,
  useReceivables,
  useRecordPayment,
  useRemoveLine,
  useReversePayment,
  useSaveBillingSettings,
  useStatement,
  useStatements,
  useVoidStatement,
  type ClinicMonth,
  type Credit,
  type Payment,
  type PaymentMethod,
  type Statement,
  type StatementStatus,
} from "../../api/billing.ts";
import { ApiError } from "../../api/http.ts";
import { useT, type MessageId } from "../../i18n/index.tsx";
import { useTitle } from "../../lib/title.ts";
import { LoadError } from "../shared.tsx";
import { Lines, routerLink, useMoney } from "./billing.tsx";
import { BackLink, NoticeBar, useFlash } from "./common.tsx";
import { PlanSection } from "./billing-account.tsx";

const STATUS_TONE: Record<StatementStatus, ChipTone> = { draft: "neutral", issued: "brand", partly_paid: "warning", overdue: "danger", paid: "success", void: "neutral" };
export const METHODS: PaymentMethod[] = ["bank_transfer", "card", "cheque", "cash", "other"];

export function StatusChip({ status }: { status: StatementStatus }) {
  const t = useT();
  return <Chip tone={STATUS_TONE[status]}>{t(`billing.status.${status}` as MessageId)}</Chip>;
}

export function useDay() {
  const intl = useIntl();
  return (iso: string | null | undefined, long = true) => (iso ? intl.formatDate(new Date(`${iso.slice(0, 10)}T12:00:00Z`), { day: "numeric", month: long ? "long" : "short", year: "numeric", timeZone: "UTC" }) : "—");
}

/** Payments and credits of a statement (or of a clinic), newest last. `onReverse` shows "Take back" on live payments. */
export function MoneyList({ payments, credits, onReverse, busy }: { payments: Payment[]; credits: Credit[]; onReverse?: (p: Payment) => void; busy?: boolean }) {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  if (payments.length === 0 && credits.length === 0) return <p className="app-muted">{t("billing.pay.none")}</p>;
  return (
    <ul className="plainlist billing-people">
      {payments.map((p) => (
        <li key={p.id} className="billing-people__row">
          <span>
            <strong className="emb-tnum">{money.cents(p.amount_cents)}</strong> · {p.reverses ? t("billing.pay.takenBackEntry") : t(`billing.method.${p.method}` as MessageId)}
            {p.reference ? (
              <>
                {" · "}
                <bdi>{p.reference}</bdi>
              </>
            ) : null}
            {p.number ? (
              <>
                {" · "}
                <bdi>{p.number}</bdi>
              </>
            ) : null}
          </span>
          <span className="app-muted">
            {day(p.paid_on, false)}
            {p.reversed ? ` · ${t("billing.pay.takenBack")}` : ""}
          </span>
          {onReverse && !p.reverses && !p.reversed && (
            <Button variant="ghost" disabled={busy} onClick={() => onReverse(p)} icon={<Undo2 size={16} aria-hidden="true" />}>
              {t("billing.pay.reverse")}
            </Button>
          )}
        </li>
      ))}
      {credits.map((k) => (
        <li key={k.id} className="billing-people__row">
          <span>
            <strong className="emb-tnum">{money.cents(k.amount_cents)}</strong> · {t("billing.credit.label")} · <bdi>{k.reason}</bdi>
            {k.number ? (
              <>
                {" · "}
                <bdi>{k.number}</bdi>
              </>
            ) : null}
          </span>
          <span className="app-muted">{day(k.created_at, false)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Total, paid, credited and what is left. */
export function Balance({ s }: { s: Pick<Statement, "total_cents" | "paid_cents" | "credit_cents" | "balance_cents"> }) {
  const t = useT();
  const money = useMoney();
  return (
    <dl className="billing-lines">
      {s.paid_cents !== 0 && (
        <div className="billing-lines__row">
          <dt>{t("billing.st.paid")}</dt>
          <dd className="emb-tnum">{money.cents(-s.paid_cents)}</dd>
        </div>
      )}
      {s.credit_cents !== 0 && (
        <div className="billing-lines__row">
          <dt>{t("billing.st.credited")}</dt>
          <dd className="emb-tnum">{money.cents(-s.credit_cents)}</dd>
        </div>
      )}
      <div className="billing-lines__row billing-lines__row--total">
        <dt>{t("billing.st.balance")}</dt>
        <dd className="emb-tnum">{money.cents(s.balance_cents)}</dd>
      </div>
    </dl>
  );
}

// ── On the overview: what is owed, and the month's drafts ──────────────
export function ReceivablesCards() {
  const t = useT();
  const money = useMoney();
  const owed = useReceivables();
  if (!owed.data || owed.data.outstanding_cents === 0) return null;
  const b = owed.data.buckets;
  const late: Array<[MessageId, number]> = [
    ["billing.owed.notDue", b.not_due],
    ["billing.owed.d1_30", b.d1_30],
    ["billing.owed.d31_60", b.d31_60],
    ["billing.owed.d61", b.d61],
  ];
  return (
    <Card as="section" labelledBy="billing-owed-title">
      <h2 id="billing-owed-title" className="app-cardtitle">
        {t("billing.owed.title")}
      </h2>
      <div className="billing-days">
        <div className="billing-days__day">
          <span className="app-muted">{t("billing.owed.outstanding")}</span>
          <strong className="emb-tnum">{money.cents(owed.data.outstanding_cents)}</strong>
        </div>
        {late
          .filter(([, cents]) => cents > 0)
          .map(([id, cents]) => (
            <div key={id} className="billing-days__day">
              <span className="app-muted">{t(id)}</span>
              <strong className="emb-tnum">{money.cents(cents)}</strong>
            </div>
          ))}
      </div>
      <ul className="plainlist billing-people">
        {owed.data.clinics.map((c) => (
          <li key={c.clinic_id} className="billing-people__row">
            <Link to={`/admin/billing/clinics/${c.clinic_id}`}>
              <bdi>{c.clinic_name}</bdi>
            </Link>
            <span className="emb-tnum">
              {money.cents(c.balance_cents)}
              {c.days_overdue > 0 ? <span className="app-muted"> · {t("billing.owed.daysLate", { count: c.days_overdue })}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** For a month that is over: make the drafts, recalculate them, and issue them. */
export function DraftsBar({ month, clinics, onNotice }: { month: string; clinics: ClinicMonth[]; onNotice: (n: { tone: "success" | "danger"; text: string }) => void }) {
  const t = useT();
  const money = useMoney();
  const make = useCreateDrafts();
  const issue = useIssueStatements();
  const [confirm, setConfirm] = useState(false);
  const billed = clinics.filter((c) => c.billed);
  const drafts = billed.filter((c) => c.statement?.status === "draft");
  const missing = billed.filter((c) => !c.statement);
  if (billed.length === 0) return null;
  const run = () =>
    make.mutate(
      { month },
      {
        onSuccess: (r) => onNotice({ tone: "success", text: t("billing.drafts.made", { created: r.created, recalculated: r.recalculated }) }),
        onError: () => onNotice({ tone: "danger", text: t("billing.err.save") }),
      },
    );
  return (
    <Card className="billing-actions">
      <span>
        {missing.length > 0
          ? t("billing.drafts.missing", { count: missing.length, month: money.month(month) })
          : drafts.length > 0
            ? t("billing.drafts.ready", { count: drafts.length })
            : t("billing.drafts.allIssued", { month: money.month(month) })}
      </span>
      <span className="billing-actions__buttons">
        {(missing.length > 0 || drafts.length > 0) && (
          <Button variant="secondary" loading={make.isPending} onClick={run}>
            {missing.length > 0 ? t("billing.drafts.create") : t("billing.drafts.recalculate")}
          </Button>
        )}
        {drafts.length > 0 && (
          <Button onClick={() => setConfirm(true)} disabled={make.isPending}>
            {t("billing.drafts.issueAll", { count: drafts.length })}
          </Button>
        )}
      </span>
      <ConfirmDialog
        open={confirm}
        title={t("billing.issue.title", { count: drafts.length })}
        confirmLabel={t("billing.drafts.issueAll", { count: drafts.length })}
        cancelLabel={t("common.cancel")}
        busy={issue.isPending}
        onCancel={() => setConfirm(false)}
        onConfirm={() =>
          issue.mutate(
            drafts.map((c) => c.statement!.id),
            {
              onSuccess: (r) => {
                setConfirm(false);
                onNotice({ tone: "success", text: t("billing.issue.done", { count: r.issued.length, emailed: r.emailed }) });
              },
              onError: () => {
                setConfirm(false);
                onNotice({ tone: "danger", text: t("billing.err.save") });
              },
            },
          )
        }
      >
        {t("billing.issue.body")}
      </ConfirmDialog>
    </Card>
  );
}

/** The last twelve months at a glance, one mark per month by where its statement stands: a pattern of late payment shows. */
function YearStrip({ statements }: { statements: Statement[] }) {
  const t = useT();
  const money = useMoney();
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1)).toISOString().slice(0, 7));
  return (
    <ol className="plainlist billing-year" aria-label={t("billing.st.year")}>
      {months.map((m) => {
        const s = statements.find((x) => x.month === m && x.state !== "void");
        return (
          <li key={m} className={`billing-year__month billing-year__month--${s ? s.status : "none"}`} title={`${money.month(m)}: ${s ? t(`billing.status.${s.status}` as MessageId) : t("billing.st.noStatement")}`}>
            <span aria-hidden="true">{m.slice(5)}</span>
            <span className="emb-vh">{`${money.month(m)}: ${s ? t(`billing.status.${s.status}` as MessageId) : t("billing.st.noStatement")}`}</span>
          </li>
        );
      })}
    </ol>
  );
}

// ── On the clinic page: all of its statements ──────────────────────────
export function StatementsCard({ clinic }: { clinic: string }) {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  const list = useStatements({ clinic });
  const columns: Column<Statement>[] = [
    { id: "month", header: t("billing.st.month"), primary: true, cell: (s) => money.month(s.month) },
    { id: "number", header: t("billing.st.number"), cell: (s) => (s.number ? <bdi>{s.number}</bdi> : "—") },
    { id: "status", header: t("billing.col.state"), cell: (s) => <StatusChip status={s.status} /> },
    { id: "due", header: t("billing.st.due"), cell: (s) => day(s.due_date, false) },
    { id: "total", header: t("billing.total"), numeric: true, cell: (s) => money.cents(s.total_cents) },
    { id: "balance", header: t("billing.st.balance"), numeric: true, cell: (s) => <strong>{s.state === "issued" ? money.cents(s.balance_cents) : "—"}</strong> },
  ];
  return (
    <Card as="section" labelledBy="billing-statements-title" padded={false}>
      <h2 id="billing-statements-title" className="app-cardtitle billing-cardhead">
        {t("billing.st.title")}
      </h2>
      {list.data && list.data.length > 0 && <YearStrip statements={list.data} />}
      {list.isPending ? (
        <MazeLoader label={t("common.loading")} />
      ) : !list.data || list.data.length === 0 ? (
        <p className="app-muted billing-cardhead">{t("billing.st.none")}</p>
      ) : (
        <DataList rows={list.data} columns={columns} getRowKey={(s) => s.id} caption={t("billing.st.title")} getRowHref={(s) => `/admin/billing/statements/${s.id}`} renderLink={routerLink} />
      )}
    </Card>
  );
}

// ── One statement ──────────────────────────────────────────────────────
export function BillingStatementPage() {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const q = useStatement(id);
  const [notice, setNotice] = useFlash();
  const recalc = useRecalculate(id);
  const remove = useDeleteDraft(id);
  const issue = useIssueStatements();
  const voidIt = useVoidStatement(id);
  const addLine = useAddLine(id);
  const removeLine = useRemoveLine(id);
  const pay = useRecordPayment(id);
  const reverse = useReversePayment();
  const credit = useAddCredit(id);
  const extend = useExtendDue(id);
  const [more, setMore] = useState({ due_date: "", reason: "" });
  const [dialog, setDialog] = useState<null | "issue" | "delete" | "void">(null);
  const [reason, setReason] = useState("");
  const [line, setLine] = useState({ kind: "credit" as "credit" | "charge" | "note", description: "", amount: "" });
  const [payment, setPayment] = useState({ paid_on: new Date().toLocaleDateString("en-CA"), amount: "", method: "bank_transfer" as PaymentMethod, reference: "" });
  const [cred, setCred] = useState({ amount: "", reason: "" });
  const s = q.data;
  useTitle(s ? `${s.clinic_name ?? ""} · ${money.month(s.month)}` : t("billing.st.title"));
  // The payment form starts at what is left to pay.
  useEffect(() => {
    if (s && s.state === "issued" && s.balance_cents > 0) setPayment((p) => ({ ...p, amount: amountText(s.balance_cents, 100) }));
  }, [s?.id, s?.balance_cents]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError || !s) {
    return (
      <div className="app-page billing-page">
        <BackLink to="/admin/billing">{t("billing.back")}</BackLink>
        <LoadError error={q.error} retry={() => void q.refetch()} />
      </div>
    );
  }
  const ok = (text: string) => () => setNotice({ tone: "success", text });
  const failed = (err: unknown) => {
    const code = err instanceof ApiError ? err.code : "";
    setNotice({ tone: "danger", text: t(code === "has_payments" ? "billing.err.hasPayments" : code === "invalid" ? "billing.err.amount" : "billing.err.save") });
  };
  const submitLine = (e: FormEvent) => {
    e.preventDefault();
    const cents = line.kind === "note" ? 0 : parseAmount(line.amount, 100);
    if (cents === null || (line.kind !== "note" && cents === 0) || !line.description.trim()) return failed(new ApiError(400, "invalid"));
    addLine.mutate(
      { kind: line.kind, description: line.description.trim(), ...(line.kind === "note" ? {} : { amount_cents: cents }) },
      { onSuccess: () => { setLine({ kind: line.kind, description: "", amount: "" }); ok(t("billing.line.added"))(); }, onError: failed },
    );
  };
  const submitPayment = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseAmount(payment.amount, 100);
    if (!cents) return failed(new ApiError(400, "invalid"));
    pay.mutate(
      { paid_on: payment.paid_on, amount_cents: cents, method: payment.method, ...(payment.reference.trim() ? { reference: payment.reference.trim() } : {}) },
      { onSuccess: () => { setPayment({ ...payment, amount: "", reference: "" }); ok(t("billing.pay.recorded"))(); }, onError: failed },
    );
  };
  const submitCredit = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseAmount(cred.amount, 100);
    if (!cents || !cred.reason.trim()) return failed(new ApiError(400, "invalid"));
    credit.mutate({ amount_cents: cents, reason: cred.reason.trim() }, { onSuccess: () => { setCred({ amount: "", reason: "" }); ok(t("billing.credit.added"))(); }, onError: failed });
  };
  const submitExtend = (e: FormEvent) => {
    e.preventDefault();
    if (!more.due_date || !more.reason.trim()) return failed(new ApiError(400, "invalid"));
    extend.mutate(
      { due_date: more.due_date, reason: more.reason.trim() },
      { onSuccess: () => { setMore({ due_date: "", reason: "" }); ok(t("billing.extend.done"))(); }, onError: (err) => setNotice({ tone: "danger", text: t(err instanceof ApiError && err.code === "not_later" ? "billing.extend.notLater" : "billing.err.save") }) },
    );
  };
  const change = s.previous_total_cents ? Math.round(((s.total_cents - s.previous_total_cents) / s.previous_total_cents) * 100) : null;
  const section = (idAttr: string, title: ReactNode, children: ReactNode) => (
    <Card as="section" labelledBy={idAttr}>
      <h2 id={idAttr} className="app-cardtitle">
        {title}
      </h2>
      {children}
    </Card>
  );

  return (
    <div className="app-page billing-page">
      <BackLink to={`/admin/billing/clinics/${s.clinic_id}?month=${s.month}`}>
        <bdi>{s.clinic_name}</bdi>
      </BackLink>
      <PageHeader
        eyebrow={<bdi>{s.clinic_name}</bdi>}
        title={t("billing.st.heading", { month: money.month(s.month) })}
        description={
          <>
            {s.number ? (
              <>
                <bdi>{s.number}</bdi> ·{" "}
              </>
            ) : null}
            <StatusChip status={s.status} />
            {s.on_plan ? <> <Chip tone="brand">{t("billing.plan.title")}</Chip></> : null}
            {s.due_date ? <> · {t("billing.st.dueOn", { date: day(s.due_date) })}</> : null}
          </>
        }
        actions={
          s.state === "draft" ? (
            <>
              <Button variant="secondary" loading={recalc.isPending} onClick={() => recalc.mutate(undefined, { onSuccess: ok(t("billing.st.recalculated")), onError: failed })}>
                {t("billing.drafts.recalculate")}
              </Button>
              <Button onClick={() => setDialog("issue")}>{t("billing.st.issue")}</Button>
            </>
          ) : s.state === "issued" ? (
            <Button variant="secondary" onClick={() => setDialog("void")}>
              {t("billing.st.void")}
            </Button>
          ) : null
        }
      />
      <NoticeBar notice={notice} />
      {s.state === "draft" && <Alert tone="info">{t("billing.st.draftNotice")}</Alert>}
      {s.state === "void" && <Alert tone="warning">{t("billing.st.voidNotice", { reason: s.void_reason ?? "" })}</Alert>}
      {s.state === "draft" && change !== null && Math.abs(change) > 30 && <Alert tone="warning">{t("billing.st.unusual", { percent: change })}</Alert>}

      <div className="billing-two">
        {section(
          "st-lines",
          t("billing.monthAmount", { month: money.month(s.month) }),
          <>
            <Lines lines={s.lines} total={s.total_cents} />
            {s.state === "issued" && <Balance s={s} />}
            <p className="app-muted">
              {t("billing.onPackage", { name: s.package_name })}
              {s.vat_number ? (
                <>
                  {" · "}
                  {t("billing.vat")}: <bdi>{s.vat_number}</bdi>
                </>
              ) : null}
            </p>
            {s.state === "draft" &&
              s.lines
                .filter((l) => l.kind === "credit" || l.kind === "charge" || l.kind === "note")
                .map((l) => (
                  <Button key={l.id} variant="ghost" disabled={removeLine.isPending} onClick={() => removeLine.mutate(l.id, { onError: failed })} icon={<Trash2 size={16} aria-hidden="true" />}>
                    {t("billing.line.remove", { name: l.description ?? "" })}
                  </Button>
                ))}
          </>,
        )}
        {section(
          "st-therapists",
          t("billing.therapistsCounted", { count: s.therapists.length }),
          s.therapists.length === 0 ? (
            <p className="app-muted">{t("billing.noTherapists")}</p>
          ) : (
            <ul className="plainlist billing-people">
              {s.therapists.map((p) => (
                <li key={p.user_id} className="billing-people__row">
                  <bdi>{p.full_name}</bdi>
                  <span className="app-muted">{t("billing.firstUse", { date: day(p.first_day, false) })}</span>
                </li>
              ))}
            </ul>
          ),
        )}
      </div>

      {s.days.length > 0 &&
        section(
          "st-days",
          t("billing.byDay"),
          <div className="billing-days">
            {s.days.map((d) => (
              <div key={d.day} className="billing-days__day">
                <span className="app-muted">{day(d.day, false)}</span>
                <strong className="emb-tnum">{t("billing.minutesShort", { count: d.minutes })}</strong>
                <span className="app-muted">{t("billing.sessionsShort", { count: d.sessions })}</span>
              </div>
            ))}
          </div>,
        )}

      {s.state === "draft" &&
        section(
          "st-addline",
          t("billing.line.addTitle"),
          <form className="pform" onSubmit={submitLine}>
            <div className="billing-fields">
              <SelectField label={t("billing.line.kind")} value={line.kind} onChange={(e) => setLine({ ...line, kind: e.target.value as typeof line.kind })}>
                <option value="credit">{t("billing.line.kind.credit")}</option>
                <option value="charge">{t("billing.line.kind.charge")}</option>
                <option value="note">{t("billing.line.kind.note")}</option>
              </SelectField>
              {line.kind !== "note" && <TextField label={t("billing.col.amount")} hint={t("billing.usd")} inputMode="decimal" value={line.amount} onChange={(e) => setLine({ ...line, amount: e.target.value })} required />}
            </div>
            <TextField label={t("billing.line.description")} hint={t("billing.line.descriptionHint")} value={line.description} onChange={(e) => setLine({ ...line, description: e.target.value })} maxLength={300} required />
            <div className="pform__actions">
              <Button type="submit" variant="secondary" loading={addLine.isPending}>
                {t("billing.line.add")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setDialog("delete")}>
                {t("billing.st.deleteDraft")}
              </Button>
            </div>
          </form>,
        )}

      {s.state !== "draft" && (
        <div className="billing-two">
          {section(
            "st-money",
            t("billing.pay.title"),
            <>
              <MoneyList payments={s.payments} credits={s.credits} busy={reverse.isPending} {...(s.state === "issued" ? { onReverse: (p: Payment) => reverse.mutate(p.id, { onSuccess: ok(t("billing.pay.reversed")), onError: failed }) } : {})} />
              {(s.extensions ?? []).map((x) => (
                <p key={x.created_at} className="app-muted">
                  {t("billing.extend.row", { date: day(x.due_date, false), reason: x.reason })}
                </p>
              ))}
              {s.notices.map((n) => (
                <p key={n.created_at} className="app-muted">
                  {t(`billing.notice.kind.${n.kind}` as MessageId)}: {t(n.delivered ? "billing.notice.sent" : "billing.notice.failed", { email: n.to_email, date: day(n.created_at, false) })}
                </p>
              ))}
            </>,
          )}
          {s.state === "issued" && (
            <Card as="section" labelledBy="st-record">
              <h2 id="st-record" className="app-cardtitle">
                {t("billing.pay.record")}
              </h2>
              <form className="pform" onSubmit={submitPayment}>
                <div className="billing-fields">
                  <TextField label={t("billing.pay.date")} type="date" value={payment.paid_on} onChange={(e) => setPayment({ ...payment, paid_on: e.target.value })} required />
                  <TextField label={t("billing.col.amount")} hint={t("billing.usd")} inputMode="decimal" value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} required />
                </div>
                <div className="billing-fields">
                  <SelectField label={t("billing.pay.method")} value={payment.method} onChange={(e) => setPayment({ ...payment, method: e.target.value as PaymentMethod })}>
                    {METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(`billing.method.${m}` as MessageId)}
                      </option>
                    ))}
                  </SelectField>
                  <TextField label={t("billing.pay.reference")} value={payment.reference} onChange={(e) => setPayment({ ...payment, reference: e.target.value })} maxLength={120} />
                </div>
                <div className="pform__actions">
                  <Button type="submit" loading={pay.isPending}>
                    {t("billing.pay.record")}
                  </Button>
                </div>
              </form>
              <h3 className="app-cardtitle">{t("billing.credit.title")}</h3>
              <form className="pform" onSubmit={submitCredit}>
                <TextField label={t("billing.col.amount")} hint={t("billing.usd")} inputMode="decimal" value={cred.amount} onChange={(e) => setCred({ ...cred, amount: e.target.value })} required />
                <TextField label={t("billing.credit.reason")} hint={t("billing.line.descriptionHint")} value={cred.reason} onChange={(e) => setCred({ ...cred, reason: e.target.value })} maxLength={500} required />
                <div className="pform__actions">
                  <Button type="submit" variant="secondary" loading={credit.isPending}>
                    {t("billing.credit.add")}
                  </Button>
                </div>
              </form>
              {s.balance_cents > 0 && (
                <>
                  <h3 className="app-cardtitle">{t("billing.extend.title")}</h3>
                  <form className="pform" onSubmit={submitExtend}>
                    <TextField label={t("billing.extend.date")} hint={t("billing.extend.dateHint")} type="date" value={more.due_date} min={s.due_date ?? undefined} onChange={(e) => setMore({ ...more, due_date: e.target.value })} required />
                    <TextField label={t("billing.credit.reason")} hint={t("billing.line.descriptionHint")} value={more.reason} onChange={(e) => setMore({ ...more, reason: e.target.value })} maxLength={500} required />
                    <div className="pform__actions">
                      <Button type="submit" variant="secondary" loading={extend.isPending}>
                        {t("billing.extend.save")}
                      </Button>
                    </div>
                  </form>
                </>
              )}
            </Card>
          )}
        </div>
      )}

      {s.state === "issued" && (s.balance_cents > 0 || s.plan) && <PlanSection s={s} plan={s.plan ?? null} onNotice={setNotice} />}

      <ConfirmDialog
        open={dialog === "issue"}
        title={t("billing.issue.title", { count: 1 })}
        confirmLabel={t("billing.st.issue")}
        cancelLabel={t("common.cancel")}
        busy={issue.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() =>
          issue.mutate([s.id], {
            onSuccess: (r) => {
              setDialog(null);
              setNotice({ tone: "success", text: t("billing.issue.done", { count: r.issued.length, emailed: r.emailed }) });
            },
            onError: (err) => {
              setDialog(null);
              failed(err);
            },
          })
        }
      >
        {t("billing.issue.body")}
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "delete"}
        tone="danger"
        title={t("billing.st.deleteDraft.title")}
        confirmLabel={t("billing.st.deleteDraft")}
        cancelLabel={t("common.cancel")}
        busy={remove.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => remove.mutate(undefined, { onSuccess: () => navigate(`/admin/billing/clinics/${s.clinic_id}?month=${s.month}`), onError: (err) => { setDialog(null); failed(err); } })}
      >
        {t("billing.st.deleteDraft.body")}
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "void"}
        tone="danger"
        title={t("billing.st.void.title")}
        confirmLabel={t("billing.st.void")}
        cancelLabel={t("common.cancel")}
        busy={voidIt.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => {
          if (!reason.trim()) return;
          voidIt.mutate(reason.trim(), { onSuccess: () => { setDialog(null); setReason(""); ok(t("billing.st.voided"))(); }, onError: (err) => { setDialog(null); failed(err); } });
        }}
      >
        <p>{t("billing.st.void.body")}</p>
        <TextField label={t("billing.st.void.reason")} hint={t("billing.line.descriptionHint")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required />
      </ConfirmDialog>
    </div>
  );
}

// ── Settings ───────────────────────────────────────────────────────────
export function BillingSettingsPage() {
  const t = useT();
  const q = useBillingSettings();
  const save = useSaveBillingSettings();
  const intl = useIntl();
  const [notice, setNotice] = useFlash();
  const [form, setForm] = useState({ first_billed_month: "", payment_instructions: "", remind_before_days: 3, overdue_after_days: 1, follow_up_days: 7, final_notice_days: 14, restrict_days: 21, challenge_price_cents: 200, auto_drafts: true, auto_reminders: true });
  // The price as typed; saved in cents.
  const [price, setPrice] = useState("");
  const cents = parseAmount(price, 100);
  useTitle(t("billing.settings"));
  useEffect(() => {
    if (q.data) {
      const { job_last_run_at: _at, job_last_result: _result, ...editable } = q.data;
      setForm(editable);
      setPrice(amountText(editable.challenge_price_cents, 100));
    }
  }, [q.data]);
  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (cents === null) return;
    save.mutate({ ...form, challenge_price_cents: cents }, { onSuccess: () => setNotice({ tone: "success", text: t("billing.settings.saved") }), onError: () => setNotice({ tone: "danger", text: t("billing.err.save") }) });
  };
  return (
    <div className="app-page app-page--narrow billing-page">
      <BackLink to="/admin/billing">{t("billing.back")}</BackLink>
      <PageHeader title={t("billing.settings")} description={t("billing.settings.description")} />
      <NoticeBar notice={notice} />
      {q.isError ? (
        <LoadError error={q.error} retry={() => void q.refetch()} />
      ) : (
        <Card>
          <form className="pform" onSubmit={submit}>
            <TextField label={t("billing.settings.firstMonth")} hint={t("billing.settings.firstMonthHint")} type="month" value={form.first_billed_month} onChange={(e) => setForm({ ...form, first_billed_month: e.target.value })} required />
            <TextAreaField
              label={t("billing.settings.instructions")}
              hint={t("billing.settings.instructionsHint")}
              value={form.payment_instructions}
              onChange={(e) => setForm({ ...form, payment_instructions: e.target.value })}
              maxLength={2000}
              rows={6}
            />
            <fieldset className="billing-steps">
              <legend className="app-cardtitle">{t("billing.settings.challenge")}</legend>
              <TextField label={t("billing.settings.challengePrice")} hint={t("billing.settings.challengeHint")} inputMode="decimal" dir="ltr" value={price} onChange={(e) => setPrice(e.target.value)} {...(cents === null && price !== "" ? { error: t("billing.settings.challengeError") } : {})} required />
            </fieldset>
            <fieldset className="billing-steps">
              <legend className="app-cardtitle">{t("billing.settings.auto")}</legend>
              <CheckboxField label={t("billing.settings.autoDrafts")} hint={t("billing.settings.autoDraftsHint")} checked={form.auto_drafts} onChange={(e) => setForm({ ...form, auto_drafts: e.target.checked })} />
              <CheckboxField label={t("billing.settings.autoReminders")} hint={t("billing.settings.autoRemindersHint")} checked={form.auto_reminders} onChange={(e) => setForm({ ...form, auto_reminders: e.target.checked })} />
              <p className="app-muted">
                {q.data?.job_last_run_at
                  ? t("billing.settings.lastRun", { when: intl.formatDate(new Date(q.data.job_last_run_at), { dateStyle: "medium", timeStyle: "short" }), drafts: q.data.job_last_result?.drafts ?? 0, reminders: q.data.job_last_result?.reminders ?? 0 })
                  : t("billing.settings.neverRan")}
              </p>
            </fieldset>
            <fieldset className="billing-steps">
              <legend className="app-cardtitle">{t("billing.settings.stages")}</legend>
              <p className="app-muted">{t("billing.settings.stagesHint")}</p>
              <div className="billing-fields">
                {(["remind_before_days", "overdue_after_days", "follow_up_days", "final_notice_days", "restrict_days"] as const).map((k) => (
                  <TextField
                    key={k}
                    label={t(`billing.settings.${k}` as MessageId)}
                    type="number"
                    inputMode="numeric"
                    min={k === "remind_before_days" ? 0 : 1}
                    max={180}
                    value={String(form[k])}
                    onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })}
                    required
                  />
                ))}
              </div>
            </fieldset>
            <div className="pform__actions">
              <Button type="submit" loading={save.isPending}>
                {t("billing.settings.save")}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}

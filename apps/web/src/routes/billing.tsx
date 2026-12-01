/**
 * The clinic's own Billing section (billing design document, "What the clinic sees"). For the clinic's managers,
 * and only once the platform admin has switched billing on for the clinic; nobody else is shown anything.
 * The clinic reads its bill down to the session and the patient; the one thing it can change is who gets the emails.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Download, Home, Printer, ReceiptText } from "lucide-react";
import { Alert, Button, Card, DataList, EmptyState, MazeLoader, PageHeader, TextField, type Column } from "@emb/ui";
import { thisMonth, useAccountState, useClinicBilling, useClinicStatement, useHomeAccounts, useHomeNotice, useSaveBillingContact, type ClinicBilling, type ClinicStatementDetail, type HomeAccount, type Statement } from "../api/billing.ts";
import { useT } from "../i18n/index.tsx";
import { useClinic } from "../lib/clinic.tsx";
import { useTitle } from "../lib/title.ts";
import { Lines, MonthSwitch, routerLink, useMoney } from "./admin/billing.tsx";
import { Balance, MoneyList, StatusChip, useDay } from "./admin/billing-statements.tsx";
import { PlanList } from "./admin/billing-account.tsx";
import { BackLink, NoticeBar, useFlash } from "./admin/common.tsx";
import { LoadError, TherapistOf } from "./shared.tsx";

const name = (p: { given_name: string | null; family_name: string | null }) => (p.given_name ? `${p.given_name} ${p.family_name ?? ""}`.trim() : "—");
const open = (s: Statement) => s.status === "issued" || s.status === "partly_paid" || s.status === "overdue";

function NotShown() {
  const t = useT();
  return (
    <div className="app-page billing-page">
      <EmptyState icon={<ReceiptText size={32} aria-hidden="true" />} title={t("cbilling.notShown")}>
        {t("cbilling.notShownHint")}
      </EmptyState>
    </div>
  );
}

/**
 * For managers: a statement is waiting (on the home page), or is late (on every page until it is paid).
 * Nothing where billing is not shown, and nothing to therapists.
 */
export function BillingNotice({ show }: { show: "ready" | "overdue" }) {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  const { clinicId, isManager } = useClinic();
  const q = useClinicBilling(clinicId, isManager);
  if (!q.data?.visible) return null;
  const waiting = q.data.statements.filter(open);
  if (waiting.length === 0) return null;
  const late = waiting.filter((s) => s.status === "overdue");
  if (show === "overdue" ? late.length === 0 : late.length > 0) return null;
  const first = late[0] ?? waiting[0]!;
  return (
    <Alert
      tone={late.length ? "warning" : "info"}
      action={
        <Link to={`/billing/statements/${first.id}`} className="emb-btn emb-btn--secondary">
          {t("cbilling.notice.open")}
        </Link>
      }
    >
      {late.length
        ? t("cbilling.notice.overdue", { month: money.month(first.month), amount: money.cents(first.balance_cents), date: day(first.due_date) })
        : t("cbilling.notice.ready", { month: money.month(first.month), amount: money.cents(first.balance_cents), date: day(first.due_date) })}
    </Alert>
  );
}

/**
 * On every page, for the clinic's staff, while its account is restricted or suspended. Managers are told it is about
 * an unpaid statement, with a link when they are shown billing; therapists are told only what is paused.
 */
export function AccountBanner() {
  const t = useT();
  const { clinicId, isManager } = useClinic();
  const state = useAccountState(clinicId);
  const billing = useClinicBilling(clinicId, isManager);
  if (!state.data || state.data === "active") return null;
  const suspended = state.data === "suspended";
  return (
    <Alert
      tone={suspended ? "danger" : "warning"}
      {...(isManager && billing.data?.visible
        ? {
            action: (
              <Link to="/billing" className="emb-btn emb-btn--secondary">
                {t("cbilling.title")}
              </Link>
            ),
          }
        : {})}
    >
      {t(isManager ? (suspended ? "account.suspended.manager" : "account.restricted.manager") : suspended ? "account.suspended.staff" : "account.restricted.staff")}
    </Alert>
  );
}

/** In the protocol form: one line when home use would add an at-home account to this month's bill. No prices. */
export function HomeAccountNotice({ patientId, setting, before = false }: { patientId: string | null; setting: "clinic" | "home" | "mixed"; before?: boolean }) {
  const t = useT();
  const adds = useHomeNotice(patientId, true);
  if (setting === "clinic" || !adds.data) return null;
  // `before`: shown next to a choice not made yet.
  return <Alert tone="info">{t(before ? "cbilling.homeNotice.before" : "cbilling.homeNotice")}</Alert>;
}

/** Where the month's minutes stand within the current price step. */
function StepBar({ month }: { month: ClinicBilling["month"] }) {
  const t = useT();
  const money = useMoney();
  const step = month.step;
  if (!step || !month.package) return null;
  const steps = month.package.price.steps;
  const from = [...steps].reverse().find((s) => s.from_minute <= Math.max(1, month.usage.minutes))?.from_minute ?? 1;
  const done = step.next_at ? Math.min(100, Math.max(0, ((month.usage.minutes - from + 1) / (step.next_at - from)) * 100)) : 100;
  return (
    <div className="billing-step">
      <div className="billing-step__bar" role="img" aria-label={t("cbilling.step.now", { price: money.perMinute(step.mills_per_minute) })}>
        <span className="billing-step__fill" style={{ inlineSize: `${done}%` }} />
      </div>
      <p className="app-muted">
        {t("cbilling.step.now", { price: money.perMinute(step.mills_per_minute) })}
        {step.minutes_to_next !== null && step.next_mills !== null ? ` ${t("billing.nextStep", { count: step.minutes_to_next, price: money.perMinute(step.next_mills) })}` : ""}
      </p>
    </div>
  );
}

// ── The Billing section ────────────────────────────────────────────────
export function ClinicBillingPage() {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  const { clinicId, isManager } = useClinic();
  const q = useClinicBilling(clinicId, isManager);
  const saveContact = useSaveBillingContact(clinicId);
  const [notice, setNotice] = useFlash();
  const [contact, setContact] = useState({ contact_name: "", contact_email: "", contact_phone: "" });
  useTitle(t("cbilling.title"));
  const b = q.data?.visible ? q.data : null;
  useEffect(() => {
    if (b) setContact({ contact_name: b.contact.name ?? "", contact_email: b.contact.email ?? "", contact_phone: b.contact.phone ?? "" });
  }, [b]);

  if (!isManager) return <NotShown />;
  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError) return <LoadError error={q.error} retry={() => void q.refetch()} />;
  if (!b) return <NotShown />;

  const columns: Column<Statement>[] = [
    { id: "month", header: t("billing.st.month"), primary: true, cell: (s) => money.month(s.month) },
    { id: "number", header: t("billing.st.number"), cell: (s) => (s.number ? <bdi>{s.number}</bdi> : "—") },
    { id: "status", header: t("billing.col.state"), cell: (s) => <StatusChip status={s.status} /> },
    { id: "due", header: t("billing.st.due"), cell: (s) => day(s.due_date, false) },
    { id: "total", header: t("billing.total"), numeric: true, cell: (s) => money.cents(s.total_cents) },
    { id: "balance", header: t("billing.st.balance"), numeric: true, cell: (s) => <strong>{s.state === "issued" ? money.cents(s.balance_cents) : "—"}</strong> },
  ];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    saveContact.mutate(contact, { onSuccess: () => setNotice({ tone: "success", text: t("cbilling.contact.saved") }), onError: () => setNotice({ tone: "danger", text: t("billing.err.save") }) });
  };
  const price = b.month.package?.price;

  return (
    <div className="app-page billing-page">
      <PageHeader
        eyebrow={<bdi>{b.clinic_name}</bdi>}
        title={t("cbilling.title")}
        description={t("cbilling.description")}
        actions={
          <Link to="/billing/home-accounts" className="emb-btn emb-btn--secondary">
            <Home size={18} aria-hidden="true" />
            <span>{t("cbilling.home.title")}</span>
          </Link>
        }
      />
      <NoticeBar notice={notice} />
      {b.not_billed && <Alert tone="info">{t("cbilling.notBilled")}</Alert>}
      {b.upcoming_prices && (
        <Alert tone="info">
          {t("cbilling.upcoming", {
            month: money.month(b.upcoming_prices.month),
            name: b.upcoming_prices.package.name,
            licence: money.cents(b.upcoming_prices.package.price.licence_cents),
            home: money.cents(b.upcoming_prices.package.price.home_cents),
            minute: money.perMinute(b.upcoming_prices.package.price.steps[0]?.mills_per_minute ?? 0),
          })}
        </Alert>
      )}
      <div className="billing-two">
        <Card as="section" labelledBy="cb-month">
          <h2 id="cb-month" className="app-cardtitle">
            {t("cbilling.monthSoFar", { month: money.month(b.month.month) })}
          </h2>
          <Lines lines={b.month.lines} total={b.month.total_cents} />
          <StepBar month={b.month} />
          <p className="app-muted">{t("cbilling.estimate")}</p>
          <p className="app-muted">{t("billing.minutesNote", { sessions: b.month.usage.sessions })}</p>
        </Card>
        <Card as="section" labelledBy="cb-package">
          <h2 id="cb-package" className="app-cardtitle">
            {b.month.package ? t("billing.onPackage", { name: b.month.package.name }) : t("billing.noPackage")}
          </h2>
          {price && (
            <dl className="billing-lines">
              <div className="billing-lines__row">
                <dt>{t("billing.licence")}</dt>
                <dd className="emb-tnum">{money.cents(price.licence_cents)}</dd>
              </div>
              <div className="billing-lines__row">
                <dt>{t("billing.homeFee")}</dt>
                <dd className="emb-tnum">{money.cents(price.home_cents)}</dd>
              </div>
              {price.steps.map((s, i) => {
                const until = price.steps[i + 1] ? money.int(price.steps[i + 1]!.from_minute - 1) : null;
                return (
                  <div key={s.from_minute} className="billing-lines__row">
                    <dt>{until ? t("cbilling.price.step", { from: money.int(s.from_minute), to: until }) : t("cbilling.price.stepLast", { from: money.int(s.from_minute) })}</dt>
                    <dd className="emb-tnum">{money.perMinute(s.mills_per_minute)}</dd>
                  </div>
                );
              })}
            </dl>
          )}
          <p className="app-muted">{t("cbilling.package.readOnly")}</p>
          <p className="app-muted">{t("billing.managersFree")}</p>
        </Card>
      </div>

      <Card as="section" labelledBy="cb-statements" padded={false}>
        <h2 id="cb-statements" className="app-cardtitle billing-cardhead">
          {t("billing.st.title")}
        </h2>
        {b.statements.length === 0 ? (
          <p className="app-muted billing-cardhead">{t("cbilling.statements.none")}</p>
        ) : (
          <DataList rows={b.statements} columns={columns} getRowKey={(s) => s.id} caption={t("billing.st.title")} getRowHref={(s) => `/billing/statements/${s.id}`} renderLink={routerLink} />
        )}
      </Card>

      <div className="billing-two">
        <Card as="section" labelledBy="cb-paid">
          <h2 id="cb-paid" className="app-cardtitle">
            {t("billing.pay.title")}
          </h2>
          <MoneyList payments={b.payments} credits={b.credits} />
          {b.payment_instructions && (
            <>
              <h3 className="app-cardtitle">{t("cbilling.howToPay")}</h3>
              <p className="billing-pre">{b.payment_instructions}</p>
            </>
          )}
          {b.vat_number && (
            <p className="app-muted">
              {t("billing.vat")}: <bdi>{b.vat_number}</bdi>
            </p>
          )}
        </Card>
        <Card as="section" labelledBy="cb-contact">
          <h2 id="cb-contact" className="app-cardtitle">
            {t("billing.contactName")}
          </h2>
          <p className="app-muted">{t("cbilling.contact.hint")}</p>
          <form className="pform" onSubmit={submit}>
            <TextField label={t("cbilling.contact.name")} value={contact.contact_name} onChange={(e) => setContact({ ...contact, contact_name: e.target.value })} maxLength={120} />
            <TextField label={t("billing.contactEmail")} hint={t("billing.contactEmailHint")} type="email" value={contact.contact_email} onChange={(e) => setContact({ ...contact, contact_email: e.target.value })} />
            <TextField label={t("billing.contactPhone")} type="tel" value={contact.contact_phone} onChange={(e) => setContact({ ...contact, contact_phone: e.target.value })} maxLength={40} />
            <div className="pform__actions">
              <Button type="submit" loading={saveContact.isPending}>
                {t("cbilling.contact.save")}
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}

// ── One statement, down to the session ─────────────────────────────────
function HomeTable({ rows, fee }: { rows: HomeAccount[]; fee: number | null }) {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  const columns: Column<HomeAccount>[] = [
    {
      id: "patient",
      header: t("cbilling.col.patient"),
      primary: true,
      cell: (h) => (
        <span className="billing-clinicname">
          <bdi>{name(h)}</bdi>
          <TherapistOf names={h.therapists} />
        </span>
      ),
    },
    { id: "protocol", header: t("cbilling.col.protocol"), cell: (h) => (h.protocol_name ? <bdi>{h.protocol_name}</bdi> : "—") },
    { id: "setting", header: t("cbilling.col.setting"), cell: (h) => (h.setting ? t("builder.settingValue", { s: h.setting }) : "—") },
    { id: "from", header: t("cbilling.col.homeFrom"), cell: (h) => day(h.from_day, false) },
    ...(rows.some((h) => h.active !== undefined) ? [{ id: "active", header: t("cbilling.col.active"), cell: (h: HomeAccount) => t(h.active ? "cbilling.yes" : "cbilling.no") }] : []),
    ...(fee !== null ? [{ id: "fee", header: t("cbilling.col.fee"), numeric: true, cell: () => money.cents(fee) }] : []),
  ];
  return <DataList rows={rows} columns={columns} getRowKey={(h) => `${h.patient_id}-${h.from_day}`} caption={t("cbilling.home.title")} />;
}

export function ClinicStatementPage() {
  const t = useT();
  const money = useMoney();
  const day = useDay();
  const { id = "" } = useParams();
  const q = useClinicStatement(id);
  const s = q.data;
  useTitle(s ? t("billing.st.heading", { month: money.month(s.month) }) : t("cbilling.title"));
  if (q.isPending) return <MazeLoader label={t("common.loading")} />;
  if (q.isError || !s) {
    return (
      <div className="app-page billing-page">
        <BackLink to="/billing">{t("cbilling.title")}</BackLink>
        <LoadError error={q.error} retry={() => void q.refetch()} />
      </div>
    );
  }
  const duration = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const sessionColumns: Column<ClinicStatementDetail["sessions"][number]>[] = [
    { id: "day", header: t("cbilling.col.date"), cell: (x) => day(x.day, false) },
    { id: "patient", header: t("cbilling.col.patient"), primary: true, cell: (x) => <bdi>{name(x)}</bdi> },
    { id: "played", header: t("cbilling.col.played"), numeric: true, cell: (x) => duration(x.play_seconds) },
    { id: "minutes", header: t("cbilling.col.billed"), numeric: true, cell: (x) => money.int(x.minutes) },
  ];
  const homeFee = s.lines.find((l) => l.kind === "home")?.unit ?? null;
  return (
    <div className="app-page billing-page">
      <BackLink to="/billing">{t("cbilling.title")}</BackLink>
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
            {s.due_date && s.state === "issued" ? <> · {t("billing.st.dueOn", { date: day(s.due_date) })}</> : null}
          </>
        }
        actions={
          <Button variant="secondary" onClick={() => window.print()} icon={<Printer size={18} aria-hidden="true" />}>
            {t("cbilling.print")}
          </Button>
        }
      />
      {s.state === "void" && <Alert tone="warning">{t("billing.st.voidNotice", { reason: s.void_reason ?? "" })}</Alert>}
      {(s.extensions ?? []).slice(-1).map((x) => (
        <Alert key={x.created_at} tone="info">
          {t("billing.extend.row", { date: day(x.due_date), reason: x.reason })}
        </Alert>
      ))}
      <div className="billing-two">
        <Card as="section" labelledBy="cs-lines">
          <h2 id="cs-lines" className="app-cardtitle">
            {t("billing.monthAmount", { month: money.month(s.month) })}
          </h2>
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
        </Card>
        <Card as="section" labelledBy="cs-pay">
          <h2 id="cs-pay" className="app-cardtitle">
            {t("billing.pay.title")}
          </h2>
          <MoneyList payments={s.payments} credits={s.credits} />
          {s.plan && (
            <>
              <h3 className="app-cardtitle">{t("billing.plan.title")}</h3>
              <PlanList plan={s.plan} />
            </>
          )}
          {s.payment_instructions && s.state === "issued" && s.balance_cents > 0 && (
            <>
              <h3 className="app-cardtitle">{t("cbilling.howToPay")}</h3>
              <p className="billing-pre">{s.payment_instructions}</p>
            </>
          )}
        </Card>
      </div>
      <Card as="section" labelledBy="cs-therapists">
        <h2 id="cs-therapists" className="app-cardtitle">
          {t("billing.therapistsCounted", { count: s.therapists.length })}
        </h2>
        {s.therapists.length === 0 ? (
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
        )}
        <p className="app-muted">{t("billing.managersFree")}</p>
      </Card>
      <Card as="section" labelledBy="cs-sessions" padded={false}>
        <h2 id="cs-sessions" className="app-cardtitle billing-cardhead">
          {t("cbilling.sessions.title", { count: s.sessions.length })}
        </h2>
        <p className="app-muted billing-cardhead">{t("billing.minutesNote", { sessions: s.sessions.length })}</p>
        {s.sessions.length > 0 && <DataList rows={s.sessions} columns={sessionColumns} getRowKey={(x) => x.id} caption={t("cbilling.sessions.title", { count: s.sessions.length })} />}
      </Card>
      <Card as="section" labelledBy="cs-home" padded={false}>
        <h2 id="cs-home" className="app-cardtitle billing-cardhead">
          {t("cbilling.home.count", { count: s.home.length })}
        </h2>
        {s.home.length > 0 && <HomeTable rows={s.home} fee={homeFee} />}
      </Card>
    </div>
  );
}

// ── At-home accounts: which patients the clinic is charged for ─────────
export function ClinicHomeAccountsPage() {
  const t = useT();
  const money = useMoney();
  const { clinicId, isManager } = useClinic();
  const [params, setParams] = useSearchParams();
  const raw = params.get("month");
  const month = raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : thisMonth();
  const q = useHomeAccounts(isManager ? clinicId : null, month);
  useTitle(t("cbilling.home.title"));
  if (!isManager) return <NotShown />;

  const exportCsv = () => {
    if (!q.data) return;
    const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const head = [t("cbilling.col.patient"), t("today.therapist"), t("cbilling.col.protocol"), t("cbilling.col.setting"), t("cbilling.col.homeFrom"), t("cbilling.col.active"), t("cbilling.col.fee")];
    const rows = q.data.accounts.map((h) => [
      name(h),
      h.therapists.join(", "),
      h.protocol_name ?? "",
      h.setting ? t("builder.settingValue", { s: h.setting }) : "",
      h.from_day,
      t(h.active ? "cbilling.yes" : "cbilling.no"),
      q.data.fee_cents !== null ? (q.data.fee_cents / 100).toFixed(2) : "",
    ]);
    // The BOM lets a spreadsheet read Hebrew names correctly.
    const blob = new Blob(["﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `at-home-accounts-${month}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="app-page billing-page">
      <BackLink to="/billing">{t("cbilling.title")}</BackLink>
      <PageHeader
        eyebrow={money.month(month)}
        title={t("cbilling.home.title")}
        description={t("cbilling.home.description")}
        actions={
          <>
            <MonthSwitch month={month} onChange={(m) => setParams(m === thisMonth() ? {} : { month: m }, { replace: true })} />
            <Button variant="secondary" onClick={() => window.print()} icon={<Printer size={18} aria-hidden="true" />}>
              {t("cbilling.print")}
            </Button>
            <Button variant="secondary" onClick={exportCsv} disabled={!q.data?.accounts.length} icon={<Download size={18} aria-hidden="true" />}>
              {t("cbilling.export")}
            </Button>
          </>
        }
      />
      {q.isPending ? (
        <MazeLoader label={t("common.loading")} />
      ) : q.isError ? (
        <NotShown />
      ) : q.data.accounts.length === 0 ? (
        <EmptyState icon={<Home size={32} aria-hidden="true" />} title={t("cbilling.home.none")}>
          {t("cbilling.home.noneHint")}
        </EmptyState>
      ) : (
        <>
          {month === thisMonth() && <Alert tone="info">{t("cbilling.home.soFar")}</Alert>}
          <Card padded={false}>
            <HomeTable rows={q.data.accounts} fee={q.data.fee_cents} />
          </Card>
          <p className="app-muted">
            {q.data.fee_cents !== null
              ? t("cbilling.home.total", { count: q.data.accounts.length, amount: money.cents(q.data.accounts.length * q.data.fee_cents), month: money.month(month) })
              : null}
            {` ${t("cbilling.home.rule")}`}
          </p>
        </>
      )}
    </div>
  );
}

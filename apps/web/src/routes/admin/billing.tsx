/**
 * Billing for the platform admin (billing design document, phase 1): the month's amount per clinic, one clinic's
 * figures and billing details, and the packages with their prices. Clinics see none of this.
 */
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useIntl } from "react-intl";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ChevronLeft, ChevronRight, Plus, ReceiptText, Settings, Trash2 } from "lucide-react";
import { minuteLines, priceListErrors, statement, type Discount, type PriceList, type StatementLine } from "@emb/billing";
import { Alert, Button, Card, CheckboxField, Chip, DataList, EmptyState, MazeLoader, PageHeader, SelectField, TextField, type Column } from "@emb/ui";
import {
  addMonths,
  amountText,
  discountState,
  parseAmount,
  thisMonth,
  useBillingClinic,
  useBillingClinics,
  useBillingPackages,
  useCreatePackage,
  useUpdateClinicBilling,
  useUpdatePackage,
  type BillingPackage,
  type ClinicMonth,
  type PackageInput,
} from "../../api/billing.ts";
import { ApiError } from "../../api/http.ts";
import { useT, type MessageId } from "../../i18n/index.tsx";
import { useTitle } from "../../lib/title.ts";
import { LoadError } from "../shared.tsx";
import { BackLink, NoticeBar, useFlash } from "./common.tsx";
import { DraftsBar, ReceivablesCards, StatementsCard, StatusChip } from "./billing-statements.tsx";
import { ContactLogCard, FollowUpCard } from "./billing-follow-up.tsx";
import { AccountCard, AccountChip } from "./billing-account.tsx";
import { DiscountChip, DiscountsCard } from "./billing-discounts.tsx";

export const routerLink = ({ href, className, children }: { href: string; className: string; children: React.ReactNode }) => (
  <Link to={href} className={className}>
    {children}
  </Link>
);

export function useMoney() {
  const intl = useIntl();
  return useMemo(
    () => ({
      cents: (c: number) => intl.formatNumber(c / 100, { style: "currency", currency: "USD" }),
      perMinute: (mills: number) => intl.formatNumber(mills / 1000, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 3 }),
      month: (m: string) => intl.formatDate(new Date(`${m}-01T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" }),
      int: (n: number) => intl.formatNumber(n),
    }),
    [intl],
  );
}

/** The month in the address (?month=2026-12), with the buttons that move it. */
export function useMonth(): [string, (m: string) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get("month");
  const month = raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : thisMonth();
  return [month, (m) => setParams(m === thisMonth() ? {} : { month: m }, { replace: true })];
}

export function MonthSwitch({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const t = useT();
  const money = useMoney();
  return (
    <div className="billing-month">
      <Button variant="secondary" aria-label={t("billing.month.previous")} onClick={() => onChange(addMonths(month, -1))} icon={<ChevronLeft size={18} aria-hidden="true" className="emb-flip-rtl" />}>
        <span className="emb-vh">{t("billing.month.previous")}</span>
      </Button>
      <strong className="billing-month__name">{money.month(month)}</strong>
      <Button variant="secondary" aria-label={t("billing.month.next")} onClick={() => onChange(addMonths(month, 1))} icon={<ChevronRight size={18} aria-hidden="true" className="emb-flip-rtl" />}>
        <span className="emb-vh">{t("billing.month.next")}</span>
      </Button>
    </div>
  );
}

/** One statement line in words: "4 therapists × $99.00", "Minutes 601–1,200 · 600 × $0.24". */
export type AnyLine = Pick<StatementLine, "amount_cents"> & { kind: StatementLine["kind"] | "credit" | "charge" | "note"; quantity?: number | null; unit?: number | null | undefined; from_minute?: number | null | undefined; to_minute?: number | null | undefined; description?: string | null; discount?: Discount | null | undefined };

function LineLabel({ line: raw }: { line: AnyLine }) {
  const t = useT();
  const money = useMoney();
  const line = { ...raw, quantity: raw.quantity ?? 0 };
  switch (line.kind) {
    case "credit":
    case "charge":
    case "note":
      return <bdi>{line.description}</bdi>;
    case "licence":
      return <>{t("billing.line.licence", { count: line.quantity, price: money.cents(line.unit ?? 0) })}</>;
    case "minutes":
      return <>{t("billing.line.minutes", { from: money.int(line.from_minute ?? 1), to: money.int(line.to_minute ?? line.quantity), count: line.quantity, price: money.perMinute(line.unit ?? 0) })}</>;
    case "home":
      return <>{t("billing.line.home", { count: line.quantity, price: money.cents(line.unit ?? 0) })}</>;
    case "challenge":
      return <>{t("billing.line.challenge", { count: line.quantity, price: money.cents(line.unit ?? 0) })}</>;
    case "discount":
      // A clinic's own discount carries its name and what it takes off; the package's percentage has neither.
      if (line.discount) return <DiscountLineLabel discount={line.discount} />;
      return <>{t("billing.line.discount", { percent: line.quantity })}</>;
    case "minimum":
      return <>{t("billing.line.minimum")}</>;
  }
}

/** What a discount takes off, in words: "50% off therapist licences", "$50.00 off minutes", "200 free minutes". */
export function useDiscountWords() {
  const t = useT();
  const money = useMoney();
  return (d: Pick<Discount, "applies_to" | "form" | "value">) =>
    d.form === "percent"
      ? t("billing.discount.what.percent", { percent: d.value, target: d.applies_to })
      : d.form === "amount"
        ? t("billing.discount.what.amount", { amount: money.cents(d.value), target: d.applies_to })
        : t("billing.discount.what.free", { count: d.value, target: d.applies_to });
}

function DiscountLineLabel({ discount: d }: { discount: Discount }) {
  const t = useT();
  const words = useDiscountWords();
  return (
    <>
      <bdi>{d.label}</bdi>
      {d.month_index && d.month_count ? <> {t("billing.discount.ofMonths", { index: d.month_index, count: d.month_count })}</> : null}
      <span className="app-muted"> · {words(d)}</span>
    </>
  );
}

export function Lines({ lines, total }: { lines: AnyLine[]; total: number }) {
  const t = useT();
  const money = useMoney();
  if (lines.length === 0) return <p className="app-muted">{t("billing.nothingUsed")}</p>;
  return (
    <dl className="billing-lines">
      {lines.map((l, i) => (
        <div key={i} className={`billing-lines__row${l.kind === "discount" && l.discount && l.discount.applies_to !== "total" ? " billing-lines__row--under" : ""}`}>
          <dt>
            <LineLabel line={l} />
          </dt>
          <dd className="emb-tnum">{money.cents(l.amount_cents)}</dd>
        </div>
      ))}
      <div className="billing-lines__row billing-lines__row--total">
        <dt>{t("billing.total")}</dt>
        <dd className="emb-tnum">{money.cents(total)}</dd>
      </div>
    </dl>
  );
}

function BilledChip({ clinic }: { clinic: Pick<ClinicMonth, "billed" | "not_billed"> }) {
  const t = useT();
  if (clinic.not_billed) return <Chip tone="neutral">{t("billing.state.notBilled")}</Chip>;
  return clinic.billed ? <Chip tone="success">{t("billing.state.billed")}</Chip> : <Chip tone="brand">{t("billing.state.comparison")}</Chip>;
}

// ── Overview: every clinic's month ─────────────────────────────────────
export function BillingOverviewPage() {
  const t = useT();
  const money = useMoney();
  const [month, setMonth] = useMonth();
  const list = useBillingClinics(month);
  const [notice, setNotice] = useFlash();
  useTitle(t("billing.title"));

  const columns: Column<ClinicMonth>[] = [
    {
      id: "clinic",
      header: t("billing.col.clinic"),
      primary: true,
      cell: (c) => (
        <span className="billing-clinicname">
          <bdi>{c.clinic_name}</bdi>
          <span className="app-muted billing-clinicname__org">
            <bdi>{c.organization_name}</bdi>
          </span>
        </span>
      ),
    },
    { id: "package", header: t("billing.col.package"), cell: (c) => (
        <>
          {c.package ? <bdi>{c.package.name}</bdi> : "—"}
          <DiscountChip discounts={c.discounts} month={month} />
        </>
      ),
    },
    { id: "therapists", header: t("billing.col.therapists"), numeric: true, cell: (c) => money.int(c.usage.therapists) },
    { id: "minutes", header: t("billing.col.minutes"), numeric: true, cell: (c) => money.int(c.usage.minutes) },
    { id: "home", header: t("billing.col.home"), numeric: true, cell: (c) => money.int(c.usage.home_accounts) },
    { id: "amount", header: t("billing.col.amount"), numeric: true, cell: (c) => <strong>{money.cents(c.total_cents)}</strong> },
    { id: "state", header: t("billing.col.state"), cell: (c) => (
        <>
          {c.statement ? <StatusChip status={c.statement.status} /> : <BilledChip clinic={c} />}
          {c.account_state && c.account_state !== "active" ? <> <AccountChip state={c.account_state} /></> : null}
        </>
      ),
    },
  ];
  const [onlyDiscounted, setOnlyDiscounted] = useState(false);
  const hasDiscount = (c: ClinicMonth) => (c.discounts ?? []).some((d) => ["running", "upcoming"].includes(discountState(d, month)));
  const anyDiscount = (list.data?.clinics ?? []).some(hasDiscount);
  const shown = (list.data?.clinics ?? []).filter((c) => !onlyDiscounted || !anyDiscount || hasDiscount(c));
  const billedTotal = (list.data?.clinics ?? []).filter((c) => c.billed).reduce((s, c) => s + c.total_cents, 0);
  const allTotal = (list.data?.clinics ?? []).filter((c) => !c.not_billed).reduce((s, c) => s + c.total_cents, 0);
  const comparison = !!list.data && month < list.data.first_billed_month;

  return (
    <div className="app-page billing-page">
      <PageHeader
        eyebrow={money.month(month)}
        title={t("billing.title")}
        description={t("billing.description")}
        actions={
          <>
            <MonthSwitch month={month} onChange={setMonth} />
            <Link to="/admin/billing/packages" className="emb-btn emb-btn--secondary">
              <ReceiptText size={18} aria-hidden="true" />
              <span>{t("billing.packages")}</span>
            </Link>
            <Link to="/admin/billing/settings" className="emb-btn emb-btn--secondary">
              <Settings size={18} aria-hidden="true" />
              <span>{t("billing.settings")}</span>
            </Link>
          </>
        }
      />
      {list.isPending ? (
        <MazeLoader label={t("common.loading")} />
      ) : list.isError ? (
        <LoadError error={list.error} retry={() => void list.refetch()} />
      ) : (
        <>
          {comparison && <Alert tone="info">{t("billing.comparisonNotice", { month: money.month(list.data.first_billed_month) })}</Alert>}
          <NoticeBar notice={notice} />
          {month === thisMonth() && <Alert tone="info">{t("billing.estimateNotice")}</Alert>}
          {list.data.closed && !comparison && <DraftsBar month={month} clinics={list.data.clinics} onNotice={setNotice} />}
          <div className="billing-stats">
            <Card className="billing-stat">
              <span className="app-muted">{comparison ? t("billing.stat.calculated") : t("billing.stat.billed")}</span>
              <strong className="billing-stat__value emb-tnum">{money.cents(comparison ? allTotal : billedTotal)}</strong>
              <span className="app-muted">{t("billing.stat.clinics", { count: list.data.clinics.filter((c) => (comparison ? !c.not_billed : c.billed)).length })}</span>
            </Card>
            <Card className="billing-stat">
              <span className="app-muted">{t("billing.col.therapists")}</span>
              <strong className="billing-stat__value emb-tnum">{money.int(list.data.clinics.reduce((s, c) => s + c.usage.therapists, 0))}</strong>
            </Card>
            <Card className="billing-stat">
              <span className="app-muted">{t("billing.col.minutes")}</span>
              <strong className="billing-stat__value emb-tnum">{money.int(list.data.clinics.reduce((s, c) => s + c.usage.minutes, 0))}</strong>
            </Card>
            <Card className="billing-stat">
              <span className="app-muted">{t("billing.col.home")}</span>
              <strong className="billing-stat__value emb-tnum">{money.int(list.data.clinics.reduce((s, c) => s + c.usage.home_accounts, 0))}</strong>
            </Card>
          </div>
          {list.data.clinics.length === 0 ? (
            <EmptyState icon={<ReceiptText size={32} aria-hidden="true" />} title={t("billing.noClinics")} />
          ) : (
            <Card padded={false}>
              {anyDiscount && (
                <div className="billing-filter">
                  <CheckboxField label={t("billing.discount.filter")} checked={onlyDiscounted} onChange={(e) => setOnlyDiscounted(e.target.checked)} />
                </div>
              )}
              <DataList
                rows={shown}
                columns={columns}
                getRowKey={(c) => c.clinic_id}
                caption={t("billing.caption", { month: money.month(month) })}
                getRowHref={(c) => `/admin/billing/clinics/${c.clinic_id}${month === thisMonth() ? "" : `?month=${month}`}`}
                renderLink={routerLink}
              />
            </Card>
          )}
          <FollowUpCard onNotice={setNotice} />
          <ReceivablesCards />
        </>
      )}
    </div>
  );
}

// ── One clinic ─────────────────────────────────────────────────────────
export function BillingClinicPage() {
  const t = useT();
  const money = useMoney();
  const intl = useIntl();
  const { id = "" } = useParams();
  const [month, setMonth] = useMonth();
  const detail = useBillingClinic(id, month);
  const packages = useBillingPackages();
  const save = useUpdateClinicBilling(id);
  const [notice, setNotice] = useFlash();
  useTitle(detail.data?.clinic_name ?? t("billing.title"));

  const c = detail.data;
  const [pkg, setPkg] = useState("");
  const [from, setFrom] = useState(thisMonth());
  const [form, setForm] = useState({ contact_name: "", contact_email: "", contact_phone: "", vat_number: "", billing_start: "", not_billed: false, visible_to_clinic: false, reminders_paused_until: "", remind_before_days: "", overdue_after_days: "", follow_up_days: "", final_notice_days: "", restrict_days: "" });
  // The fields follow the clinic once it is loaded (and again after a save reads it back).
  useEffect(() => {
    if (!c) return;
    setPkg(c.package?.id ?? "");
    setForm({
      contact_name: c.contact_name ?? "",
      contact_email: c.contact_email ?? "",
      contact_phone: c.contact_phone ?? "",
      vat_number: c.vat_number ?? "",
      billing_start: c.billing_start ?? "",
      not_billed: c.not_billed,
      visible_to_clinic: c.visible_to_clinic,
      reminders_paused_until: c.reminders_paused_until ?? "",
      remind_before_days: c.remind_before_days == null ? "" : String(c.remind_before_days),
      overdue_after_days: c.overdue_after_days == null ? "" : String(c.overdue_after_days),
      follow_up_days: c.follow_up_days == null ? "" : String(c.follow_up_days),
      final_notice_days: c.final_notice_days == null ? "" : String(c.final_notice_days),
      restrict_days: c.restrict_days == null ? "" : String(c.restrict_days),
    });
  }, [c]);

  const back = `/admin/billing${month === thisMonth() ? "" : `?month=${month}`}`;
  if (detail.isPending) return <MazeLoader label={t("common.loading")} />;
  if (detail.isError || !c) {
    return (
      <div className="app-page billing-page">
        <BackLink to={back}>{t("billing.back")}</BackLink>
        <LoadError error={detail.error} retry={() => void detail.refetch()} />
      </div>
    );
  }
  const failed = (err: unknown) => setNotice({ tone: "danger", text: t(err instanceof ApiError && err.status === 400 ? "billing.err.invalid" : "billing.err.save") });
  const savePackage = (e: FormEvent) => {
    e.preventDefault();
    if (!pkg) return;
    save.mutate({ package_id: pkg, effective_month: from }, { onSuccess: () => setNotice({ tone: "success", text: t("billing.saved.package") }), onError: failed });
  };
  const saveDetails = (e: FormEvent) => {
    e.preventDefault();
    if (form.billing_start && !/^\d{4}-(0[1-9]|1[0-2])$/.test(form.billing_start)) return failed(new ApiError(400, "invalid"));
    save.mutate(
      { contact_name: form.contact_name, contact_email: form.contact_email, contact_phone: form.contact_phone, vat_number: form.vat_number, billing_start: form.billing_start || null, not_billed: form.not_billed, visible_to_clinic: form.visible_to_clinic, reminders_paused_until: form.reminders_paused_until || null, remind_before_days: form.remind_before_days === "" ? null : Number(form.remind_before_days), overdue_after_days: form.overdue_after_days === "" ? null : Number(form.overdue_after_days), follow_up_days: form.follow_up_days === "" ? null : Number(form.follow_up_days), final_notice_days: form.final_notice_days === "" ? null : Number(form.final_notice_days), restrict_days: form.restrict_days === "" ? null : Number(form.restrict_days) },
      { onSuccess: () => setNotice({ tone: "success", text: t("billing.saved.details") }), onError: failed },
    );
  };
  const day = (iso: string) => intl.formatDate(new Date(`${iso}T12:00:00Z`), { day: "numeric", month: "short", timeZone: "UTC" });

  return (
    <div className="app-page billing-page">
      <BackLink to={back}>{t("billing.back")}</BackLink>
      <PageHeader
        eyebrow={<bdi>{c.organization_name}</bdi>}
        title={<bdi>{c.clinic_name}</bdi>}
        description={
          <>
            {c.package ? t("billing.onPackage", { name: c.package.name }) : t("billing.noPackage")} · <BilledChip clinic={c} />
          </>
        }
        actions={<MonthSwitch month={month} onChange={setMonth} />}
      />
      <NoticeBar notice={notice} />
      {month < c.first_billed_month && <Alert tone="info">{t("billing.comparisonNotice", { month: money.month(c.first_billed_month) })}</Alert>}
      <div className="billing-two">
        <Card as="section" labelledBy="billing-month-title">
          <h2 id="billing-month-title" className="app-cardtitle">
            {t("billing.monthAmount", { month: money.month(month) })}
          </h2>
          <Lines lines={c.lines} total={c.total_cents} />
          {c.step && c.step.minutes_to_next !== null && c.step.next_mills !== null && (
            <p className="app-muted">{t("billing.nextStep", { count: c.step.minutes_to_next, price: money.perMinute(c.step.next_mills) })}</p>
          )}
          <p className="app-muted">{t("billing.minutesNote", { sessions: c.usage.sessions })}</p>
        </Card>
        <Card as="section" labelledBy="billing-therapists-title">
          <h2 id="billing-therapists-title" className="app-cardtitle">
            {t("billing.therapistsCounted", { count: c.therapists.length })}
          </h2>
          {c.therapists.length === 0 ? (
            <p className="app-muted">{t("billing.noTherapists")}</p>
          ) : (
            <ul className="plainlist billing-people">
              {c.therapists.map((p) => (
                <li key={p.user_id} className="billing-people__row">
                  <bdi>{p.full_name}</bdi>
                  <span className="app-muted">{t("billing.firstUse", { date: day(p.first_day) })}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="app-muted">{t("billing.managersFree")}</p>
        </Card>
      </div>
      <DiscountsCard clinic={c} month={month} onNotice={setNotice} />
      <StatementsCard clinic={id} />
      <AccountCard clinic={id} onNotice={setNotice} />
      <ContactLogCard clinic={id} onNotice={setNotice} />
      {c.days.length > 0 && (
        <Card as="section" labelledBy="billing-days-title">
          <h2 id="billing-days-title" className="app-cardtitle">
            {t("billing.byDay")}
          </h2>
          <div className="billing-days">
            {c.days.map((d) => (
              <div key={d.day} className="billing-days__day">
                <span className="app-muted">{day(d.day)}</span>
                <strong className="emb-tnum">{t("billing.minutesShort", { count: d.minutes })}</strong>
                <span className="app-muted">{t("billing.sessionsShort", { count: d.sessions })}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
      <div className="billing-two">
        <Card as="section" labelledBy="billing-package-title">
          <h2 id="billing-package-title" className="app-cardtitle">
            {t("billing.packageFor")}
          </h2>
          <form className="pform" onSubmit={savePackage}>
            <SelectField label={t("billing.col.package")} value={pkg} onChange={(e) => setPkg(e.target.value)}>
              {(packages.data ?? [])
                .filter((p) => p.state === "active" || p.id === pkg)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </SelectField>
            <TextField label={t("billing.fromMonth")} type="month" value={from} onChange={(e) => setFrom(e.target.value)} hint={t("billing.fromMonthHint")} required />
            <div className="pform__actions">
              <Button type="submit" loading={save.isPending} disabled={!pkg}>
                {t("billing.savePackage")}
              </Button>
            </div>
          </form>
          {c.package_history.length > 0 && (
            <ul className="plainlist billing-history">
              {c.package_history.map((h) => (
                <li key={h.effective_month} className="app-muted">
                  {t("billing.historyRow", { month: money.month(h.effective_month), name: h.package_name })}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card as="section" labelledBy="billing-details-title">
          <h2 id="billing-details-title" className="app-cardtitle">
            {t("billing.details")}
          </h2>
          <form className="pform" onSubmit={saveDetails}>
            <TextField label={t("billing.vat")} value={form.vat_number} onChange={(e) => setForm({ ...form, vat_number: e.target.value })} maxLength={40} />
            <TextField label={t("billing.contactName")} value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} maxLength={120} />
            <TextField label={t("billing.contactEmail")} hint={t("billing.contactEmailHint")} type="email" value={form.contact_email} onChange={(e) => setForm({ ...form, contact_email: e.target.value })} />
            <TextField label={t("billing.contactPhone")} type="tel" value={form.contact_phone} onChange={(e) => setForm({ ...form, contact_phone: e.target.value })} maxLength={40} />
            <TextField label={t("billing.start")} type="month" value={form.billing_start} onChange={(e) => setForm({ ...form, billing_start: e.target.value })} hint={t("billing.startHint")} />
            <CheckboxField label={t("billing.notBilled")} hint={t("billing.notBilledHint")} checked={form.not_billed} onChange={(e) => setForm({ ...form, not_billed: e.target.checked })} />
            <CheckboxField label={t("billing.visible")} hint={t("billing.visibleHint")} checked={form.visible_to_clinic} onChange={(e) => setForm({ ...form, visible_to_clinic: e.target.checked })} />
            <TextField label={t("billing.pause")} hint={t("billing.pauseHint")} type="date" value={form.reminders_paused_until} onChange={(e) => setForm({ ...form, reminders_paused_until: e.target.value })} />
            <fieldset className="billing-steps">
              <legend className="app-cardtitle">{t("billing.ownDays")}</legend>
              <p className="app-muted">{t("billing.ownDaysHint")}</p>
              <div className="billing-fields">
                {(["remind_before_days", "overdue_after_days", "follow_up_days", "final_notice_days", "restrict_days"] as const).map((k) => (
                  <TextField key={k} label={t(`billing.settings.${k}` as MessageId)} type="number" inputMode="numeric" min={k === "remind_before_days" ? 0 : 1} max={180} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                ))}
              </div>
            </fieldset>
            <div className="pform__actions">
              <Button type="submit" loading={save.isPending}>
                {t("billing.saveDetails")}
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}

// ── Packages ───────────────────────────────────────────────────────────
export function BillingPackagesPage() {
  const t = useT();
  const money = useMoney();
  const packages = useBillingPackages();
  const [notice] = useFlash();
  useTitle(t("billing.packages"));
  return (
    <div className="app-page billing-page">
      <BackLink to="/admin/billing">{t("billing.back")}</BackLink>
      <PageHeader
        title={t("billing.packages")}
        description={t("billing.packagesDescription")}
        actions={
          <Link to="/admin/billing/packages/new" className="emb-btn emb-btn--primary">
            <Plus size={18} aria-hidden="true" />
            <span>{t("billing.newPackage")}</span>
          </Link>
        }
      />
      <NoticeBar notice={notice} />
      {packages.isPending ? (
        <MazeLoader label={t("common.loading")} />
      ) : packages.isError ? (
        <LoadError error={packages.error} retry={() => void packages.refetch()} />
      ) : (
        <ul className="plainlist billing-packages">
          {packages.data.map((p) => (
            <li key={p.id}>
              <Card className="billing-package">
                <div className="billing-package__head">
                  <h2 className="app-cardtitle">
                    <Link to={`/admin/billing/packages/${p.id}`} className="app-textlink">
                      <bdi>{p.name}</bdi>
                    </Link>
                  </h2>
                  {p.is_default && <Chip tone="brand">{t("billing.default")}</Chip>}
                  {p.state === "retired" && <Chip tone="neutral">{t("billing.retired")}</Chip>}
                  <span className="app-muted billing-package__clinics">{t("billing.clinicsOn", { count: p.clinics })}</span>
                </div>
                {p.description && <p className="app-muted">{p.description}</p>}
                {p.current && (
                  <dl className="billing-prices">
                    <div>
                      <dt>{t("billing.licence")}</dt>
                      <dd className="emb-tnum">{money.cents(p.current.price.licence_cents)}</dd>
                    </div>
                    <div>
                      <dt>{t("billing.homeFee")}</dt>
                      <dd className="emb-tnum">{money.cents(p.current.price.home_cents)}</dd>
                    </div>
                    <div>
                      <dt>{t("billing.perMinute")}</dt>
                      <dd className="emb-tnum">
                        {money.perMinute(p.current.price.steps[0]?.mills_per_minute ?? 0)}
                        {p.current.price.steps.length > 1 && <> → {money.perMinute(p.current.price.steps.at(-1)!.mills_per_minute)}</>}
                      </dd>
                    </div>
                  </dl>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface StepDraft {
  from: string;
  price: string;
}
interface Draft {
  name: string;
  description: string;
  licence: string;
  home: string;
  terms: string;
  steps: StepDraft[];
  effective: string;
}
const EMPTY: Draft = { name: "", description: "", licence: "99.00", home: "35.00", terms: "14", steps: [{ from: "1", price: "0.25" }], effective: thisMonth() };

function draftOf(p: BillingPackage): Draft {
  const v = p.current;
  return {
    name: p.name,
    description: p.description,
    licence: amountText(v?.price.licence_cents ?? 0, 100),
    home: amountText(v?.price.home_cents ?? 0, 100),
    terms: String(v?.terms_days ?? 14),
    steps: (v?.price.steps ?? [{ from_minute: 1, mills_per_minute: 0 }]).map((s) => ({ from: String(s.from_minute), price: amountText(s.mills_per_minute, 1000) })),
    effective: thisMonth(),
  };
}

/** The draft as prices, or null while a field cannot be read as an amount. */
function priceOf(d: Draft): (PriceList & { terms_days: number }) | null {
  const licence = parseAmount(d.licence, 100);
  const home = parseAmount(d.home, 100);
  const terms = /^\d{1,3}$/.test(d.terms.trim()) ? Number(d.terms) : null;
  const steps = d.steps.map((s) => ({ from_minute: /^\d{1,8}$/.test(s.from.trim()) ? Number(s.from) : NaN, mills_per_minute: parseAmount(s.price, 1000) ?? NaN }));
  if (licence === null || home === null || terms === null || terms > 120 || steps.some((s) => Number.isNaN(s.from_minute) || Number.isNaN(s.mills_per_minute))) return null;
  return { licence_cents: licence, home_cents: home, steps, step_logic: "graduated", terms_days: terms };
}

export function BillingPackageEditorPage() {
  const t = useT();
  const money = useMoney();
  const navigate = useNavigate();
  const { id } = useParams();
  const packages = useBillingPackages();
  const existing = id ? packages.data?.find((p) => p.id === id) : undefined;
  const create = useCreatePackage();
  const update = useUpdatePackage(id ?? "");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calc, setCalc] = useState({ therapists: "4", minutes: "2500", home: "6" });
  useTitle(existing?.name ?? t("billing.newPackage"));
  // An existing package fills the form once.
  useEffect(() => {
    if (existing && !loaded) {
      setDraft(draftOf(existing));
      setLoaded(true);
    }
  }, [existing, loaded]);

  const price = priceOf(draft);
  const problems = price ? priceListErrors(price) : ["unreadable"];
  const example = useMemo(() => {
    if (!price || problems.length) return null;
    const n = (s: string) => (/^\d{1,7}$/.test(s.trim()) ? Number(s) : 0);
    return statement(price, { therapists: n(calc.therapists), minutes: n(calc.minutes), home_accounts: n(calc.home) });
  }, [price, problems.length, calc]);

  if (id && packages.isPending) return <MazeLoader label={t("common.loading")} />;
  if (id && packages.isError) return <LoadError error={packages.error} retry={() => void packages.refetch()} />;
  if (id && packages.data && !existing) {
    return (
      <div className="app-page billing-page">
        <BackLink to="/admin/billing/packages">{t("billing.packages")}</BackLink>
        <EmptyState icon={<ReceiptText size={32} aria-hidden="true" />} title={t("billing.err.notFound")} />
      </div>
    );
  }
  const busy = create.isPending || update.isPending;
  const failed = (err: unknown) => {
    const code = err instanceof ApiError ? err.code : "";
    setError(t(code === "name_taken" ? "billing.err.nameTaken" : code === "in_use" ? "billing.err.inUse" : code === "invalid_price" || code === "invalid" ? "billing.err.invalid" : "billing.err.save"));
  };
  const done = (text: string) => navigate("/admin/billing/packages", { state: { flash: { tone: "success", text } } });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!draft.name.trim()) return setError(t("billing.err.name"));
    if (!price || problems.length) return setError(t("billing.err.invalid"));
    const body: PackageInput = { name: draft.name.trim(), description: draft.description.trim(), price, effective_month: draft.effective };
    if (id) update.mutate(body, { onSuccess: () => done(t("billing.saved.packagePrices")), onError: failed });
    else create.mutate(body, { onSuccess: () => done(t("billing.saved.packageNew")), onError: failed });
  };
  const setStep = (i: number, patch: Partial<StepDraft>) => setDraft({ ...draft, steps: draft.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const addStep = () => {
    const last = draft.steps.at(-1);
    const next = last && /^\d+$/.test(last.from) ? String(Number(last.from) + 600) : "";
    setDraft({ ...draft, steps: [...draft.steps, { from: next, price: last?.price ?? "" }] });
  };
  // "To minute" is worked out: a step runs until the next one starts.
  const until = (i: number) => {
    const next = draft.steps[i + 1];
    return next && /^\d+$/.test(next.from.trim()) ? money.int(Number(next.from) - 1) : t("billing.andAbove");
  };

  return (
    <div className="app-page billing-page">
      <BackLink to="/admin/billing/packages">{t("billing.packages")}</BackLink>
      <PageHeader title={existing ? <bdi>{existing.name}</bdi> : t("billing.newPackage")} description={t("billing.editorDescription")} />
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="billing-two billing-two--editor">
        <Card as="section">
          <form className="pform" onSubmit={submit} noValidate>
            <TextField label={t("billing.packageName")} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={80} required />
            <TextField label={t("billing.packageDescription")} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} maxLength={500} />
            <div className="billing-fields">
              <TextField label={t("billing.licence")} inputMode="decimal" value={draft.licence} onChange={(e) => setDraft({ ...draft, licence: e.target.value })} hint={t("billing.usd")} />
              <TextField label={t("billing.homeFee")} inputMode="decimal" value={draft.home} onChange={(e) => setDraft({ ...draft, home: e.target.value })} hint={t("billing.usd")} />
              <TextField label={t("billing.terms")} inputMode="numeric" value={draft.terms} onChange={(e) => setDraft({ ...draft, terms: e.target.value })} hint={t("billing.termsHint")} />
            </div>
            <fieldset className="billing-steps">
              <legend className="app-cardtitle">{t("billing.steps")}</legend>
              <p className="app-muted">{t("billing.stepsHint")}</p>
              {draft.steps.map((s, i) => (
                <div key={i} className="billing-steps__row">
                  <TextField label={t("billing.step.from")} inputMode="numeric" value={s.from} onChange={(e) => setStep(i, { from: e.target.value })} disabled={i === 0} />
                  <div className="billing-steps__until">
                    <span className="emb-field__label">{t("billing.step.to")}</span>
                    <span className="emb-tnum">{until(i)}</span>
                  </div>
                  <TextField label={t("billing.step.price")} inputMode="decimal" value={s.price} onChange={(e) => setStep(i, { price: e.target.value })} />
                  {i > 0 ? (
                    <Button variant="secondary" aria-label={t("billing.step.remove", { n: i + 1 })} onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, k) => k !== i) })} icon={<Trash2 size={18} aria-hidden="true" />}>
                      <span className="emb-vh">{t("billing.step.remove", { n: i + 1 })}</span>
                    </Button>
                  ) : (
                    <span aria-hidden="true" />
                  )}
                </div>
              ))}
              <Button variant="secondary" onClick={addStep} icon={<Plus size={18} aria-hidden="true" />}>
                {t("billing.step.add")}
              </Button>
              {price && problems.length > 0 && <Alert tone="warning">{t(problems.includes("steps_not_ascending") ? "billing.err.stepsOrder" : "billing.err.invalid")}</Alert>}
            </fieldset>
            <TextField label={t("billing.effective")} type="month" value={draft.effective} onChange={(e) => setDraft({ ...draft, effective: e.target.value })} hint={t("billing.effectiveHint")} required />
            <div className="pform__actions">
              <Button type="submit" loading={busy}>
                {existing ? t("billing.savePrices") : t("billing.createPackage")}
              </Button>
              <Button variant="secondary" onClick={() => navigate("/admin/billing/packages")} disabled={busy}>
                {t("common.cancel")}
              </Button>
              {existing && !existing.is_default && existing.state === "active" && (
                <Button variant="secondary" disabled={busy} onClick={() => update.mutate({ is_default: true }, { onSuccess: () => done(t("billing.saved.default")), onError: failed })}>
                  {t("billing.makeDefault")}
                </Button>
              )}
              {existing && existing.state === "active" && !existing.is_default && (
                <Button variant="secondary" disabled={busy} onClick={() => update.mutate({ state: "retired" }, { onSuccess: () => done(t("billing.saved.retired")), onError: failed })}>
                  {t("billing.retire")}
                </Button>
              )}
              {existing && existing.state === "retired" && (
                <Button variant="secondary" disabled={busy} onClick={() => update.mutate({ state: "active" }, { onSuccess: () => done(t("billing.saved.restored")), onError: failed })}>
                  {t("billing.restore")}
                </Button>
              )}
            </div>
          </form>
        </Card>
        <Card as="section" labelledBy="billing-calc-title">
          <h2 id="billing-calc-title" className="app-cardtitle">
            {t("billing.calc.title")}
          </h2>
          <p className="app-muted">{t("billing.calc.hint")}</p>
          <div className="billing-fields">
            <TextField label={t("billing.col.therapists")} inputMode="numeric" value={calc.therapists} onChange={(e) => setCalc({ ...calc, therapists: e.target.value })} />
            <TextField label={t("billing.col.minutes")} inputMode="numeric" value={calc.minutes} onChange={(e) => setCalc({ ...calc, minutes: e.target.value })} />
            <TextField label={t("billing.col.home")} inputMode="numeric" value={calc.home} onChange={(e) => setCalc({ ...calc, home: e.target.value })} />
          </div>
          {example ? <Lines lines={example.lines} total={example.total_cents} /> : <p className="app-muted">{t("billing.calc.waiting")}</p>}
          {price && problems.length === 0 && minuteLines(price, 1).length > 0 && existing && <p className="app-muted">{t("billing.clinicsOn", { count: existing.clinics })}</p>}
        </Card>
      </div>
    </div>
  );
}

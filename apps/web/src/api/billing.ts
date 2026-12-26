/**
 * Billing for the platform admin (billing design document, phase 1): packages and prices, which package each clinic
 * has, and the month's counts and amount. The amounts come from the server, calculated by @emb/billing; the package
 * editor's calculator uses the same package in the browser.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Discount, PriceList, StatementLine } from "@emb/billing";
import { apiGet, apiSend } from "./http.ts";

export interface PackageVersion {
  id: string;
  /** "YYYY-MM": the month these prices start. */
  effective_month: string;
  terms_days: number;
  price: PriceList;
}
export interface BillingPackage {
  id: string;
  name: string;
  description: string;
  state: "active" | "retired";
  is_default: boolean;
  /** Clinics on this package this month. */
  clinics: number;
  current: PackageVersion | null;
  versions: PackageVersion[];
}
export interface MonthUsage {
  therapists: number;
  sessions: number;
  minutes: number;
  play_seconds: number;
  home_accounts: number;
}
export interface ClinicMonth {
  clinic_id: string;
  clinic_name: string;
  organization_name: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  vat_number: string | null;
  billing_start: string | null;
  not_billed: boolean;
  visible_to_clinic: boolean;
  /** No automatic emails to this clinic until this day has passed. "YYYY-MM-DD" */
  reminders_paused_until?: string | null;
  account_state?: AccountState;
  /** This clinic's own day counts for the stages; null = the platform's. */
  remind_before_days?: number | null;
  overdue_after_days?: number | null;
  follow_up_days?: number | null;
  final_notice_days?: number | null;
  restrict_days?: number | null;
  month: string;
  /** The system bills this clinic for this month (not switched off, and not before the first billed month). */
  billed: boolean;
  package: { id: string; name: string; terms_days: number; price: PriceList } | null;
  usage: MonthUsage;
  lines: StatementLine[];
  total_cents: number;
  step: { mills_per_minute: number; next_at: number | null; minutes_to_next: number | null; next_mills: number | null } | null;
  /** The clinic's discounts: on the list, those that run in the month or start later; on the clinic's page, all of them. */
  discounts?: ClinicDiscount[];
  /** The month's statement, once drafts have been made. */
  statement?: { id: string; status: StatementStatus; number: string | null; total_cents: number; balance_cents: number; due_date: string | null } | null;
}
export interface ClinicMonthDetail extends ClinicMonth {
  first_billed_month: string;
  therapists: Array<{ user_id: string; full_name: string; first_day: string }>;
  days: Array<{ day: string; sessions: number; minutes: number }>;
  package_history: Array<{ effective_month: string; package_id: string; package_name: string }>;
}

/** A discount given to one clinic (clinic discounts design, 2026-12-13). Never edited: stopped or removed. */
export interface ClinicDiscount {
  id: string;
  clinic_id: string;
  applies_to: Discount["applies_to"];
  form: Discount["form"];
  /** A percentage, whole cents, or a number of free units, by `form`. */
  value: number;
  /** "YYYY-MM" */
  first_month: string;
  /** "YYYY-MM"; null = until stopped. */
  last_month: string | null;
  month_count: number | null;
  /** What the clinic reads on its statement. */
  label: string;
  /** Why it was given; for the platform admin only. */
  reason: string;
  created_at: string;
  created_by_name: string | null;
  stopped_at: string | null;
  stopped_by_name: string | null;
  removed_at: string | null;
  removed_by_name: string | null;
  /** What it has taken off issued statements so far, and on how many. */
  saved_cents: number;
  statements: number;
}
export interface DiscountInput {
  applies_to: Discount["applies_to"];
  form: Discount["form"];
  value: number;
  first_month: string;
  /** null = until stopped. */
  months: number | null;
  label: string;
  reason: string;
}
export type DiscountState = "running" | "upcoming" | "ended" | "removed";
/** Where a discount stands in a month ("YYYY-MM"). */
export function discountState(d: Pick<ClinicDiscount, "first_month" | "last_month" | "removed_at">, month: string): DiscountState {
  if (d.removed_at) return "removed";
  if (d.first_month > month) return "upcoming";
  return d.last_month && d.last_month < month ? "ended" : "running";
}
/** Whole months from one "YYYY-MM" to another. */
export function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm);
}

const key = ["admin", "billing"] as const;

export function useBillingPackages() {
  return useQuery({ queryKey: [...key, "packages"], queryFn: ({ signal }) => apiGet<{ packages: BillingPackage[] }>("/v1/admin/billing/packages", { signal }).then((r) => r.packages) });
}
export function useBillingClinics(month: string) {
  return useQuery({
    queryKey: [...key, "clinics", month],
    queryFn: ({ signal }) => apiGet<{ month: string; first_billed_month: string; closed?: boolean; clinics: ClinicMonth[] }>(`/v1/admin/billing/clinics?month=${month}`, { signal }),
  });
}
export function useBillingClinic(id: string, month: string) {
  return useQuery({
    queryKey: [...key, "clinic", id, month],
    queryFn: ({ signal }) => apiGet<{ clinic: ClinicMonthDetail }>(`/v1/admin/billing/clinics/${id}?month=${month}`, { signal }).then((r) => r.clinic),
    enabled: !!id,
  });
}

export interface PackageInput {
  name?: string;
  description?: string;
  state?: "active" | "retired";
  is_default?: true;
  price?: PriceList & { terms_days: number };
  effective_month?: string;
}
export interface ClinicBillingInput {
  package_id?: string;
  effective_month?: string;
  contact_name?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  vat_number?: string | null;
  billing_start?: string | null;
  not_billed?: boolean;
  visible_to_clinic?: boolean;
  reminders_paused_until?: string | null;
  remind_before_days?: number | null;
  overdue_after_days?: number | null;
  follow_up_days?: number | null;
  final_notice_days?: number | null;
  restrict_days?: number | null;
}

/** Any change to billing data: everything under the billing key is read again afterwards. */
function useBillingMutation<In, Out>(fn: (input: In) => Promise<Out>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
}
export const useCreatePackage = () => useBillingMutation((body: PackageInput) => apiSend<{ id: string }>("POST", "/v1/admin/billing/packages", body));
export const useUpdatePackage = (id: string) => useBillingMutation((body: PackageInput) => apiSend<{ ok: true }>("PUT", `/v1/admin/billing/packages/${id}`, body));
export const useUpdateClinicBilling = (id: string) => useBillingMutation((body: ClinicBillingInput) => apiSend<{ ok: true }>("PUT", `/v1/admin/billing/clinics/${id}`, body));

export const useAddDiscount = (clinic: string) => useBillingMutation((body: DiscountInput) => apiSend<{ id: string }>("POST", `/v1/admin/billing/clinics/${clinic}/discounts`, body));
export const useStopDiscount = () => useBillingMutation((x: { id: string; last_month: string }) => apiSend<{ ok: true }>("POST", `/v1/admin/billing/discounts/${x.id}/stop`, { last_month: x.last_month }));
export const useRemoveDiscount = () => useBillingMutation((id: string) => apiSend<{ ok: true }>("DELETE", `/v1/admin/billing/discounts/${id}`));

/** "12.50" → 1250 with scale 100 (cents), "0.25" → 250 with scale 1000 (mills). Null when it is not a plain amount. */
export function parseAmount(text: string, scale: 100 | 1000): number | null {
  const m = /^\s*\$?\s*(\d{1,7})(?:\.(\d{1,3}))?\s*$/.exec(text);
  if (!m) return null;
  const digits = scale === 100 ? 2 : 3;
  const frac = (m[2] ?? "").padEnd(digits, "0");
  if (frac.length > digits) return null;
  return Number(m[1]) * scale + Number(frac);
}
/** 1250 cents → "12.50"; 250 mills → "0.25", 125 mills → "0.125". For an editable field. */
export function amountText(value: number, scale: 100 | 1000): string {
  const fixed = (value / scale).toFixed(scale === 100 ? 2 : 3);
  return scale === 1000 ? fixed.replace(/0$/, "") : fixed;
}
/** "2026-12" plus a number of months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
export const thisMonth = (): string => new Date().toLocaleDateString("en-CA").slice(0, 7);

// ── Statements, payments and credits (phase 2) ─────────────────────────
export type StatementStatus = "draft" | "issued" | "partly_paid" | "overdue" | "paid" | "void";
export type StoredLineKind = StatementLine["kind"] | "credit" | "charge" | "note";
export interface StoredLine {
  id: string;
  kind: StoredLineKind;
  description: string | null;
  quantity: number | null;
  unit: number | null;
  from_minute: number | null;
  to_minute: number | null;
  amount_cents: number;
  /** On a discount line that came from a clinic's discount: a copy of that discount. */
  discount?: Discount | null;
}
export type PaymentMethod = "bank_transfer" | "card" | "cheque" | "cash" | "other";
export interface Payment {
  id: string;
  statement_id: string;
  paid_on: string;
  amount_cents: number;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  /** The payment this entry takes back. */
  reverses: string | null;
  /** Taken back by a later entry. */
  reversed: boolean;
  created_at: string;
  recorded_by?: string | null;
  number?: string | null;
}
export interface Credit {
  id: string;
  statement_id: string;
  amount_cents: number;
  reason: string;
  created_at: string;
  created_by?: string | null;
  number?: string | null;
}
export interface Statement {
  id: string;
  clinic_id: string;
  month: string;
  state: "draft" | "issued" | "void";
  status: StatementStatus;
  number: string | null;
  package_name: string;
  price: PriceList;
  terms_days: number;
  counts: Partial<MonthUsage>;
  total_cents: number;
  paid_cents: number;
  credit_cents: number;
  balance_cents: number;
  days_overdue: number;
  /** A payment plan is live: the due date is its next unpaid instalment. */
  on_plan?: boolean;
  vat_number: string | null;
  calculated_at: string;
  issued_at: string | null;
  /** The due date that counts (moved when more time was given). */
  due_date: string | null;
  first_due_date?: string | null;
  voided_at: string | null;
  void_reason: string | null;
  clinic_name?: string;
  organization_name?: string;
  previous_total_cents?: number | null;
}
export interface StatementDetail extends Statement {
  lines: StoredLine[];
  therapists: Array<{ user_id: string; full_name: string; first_day: string }>;
  payments: Payment[];
  credits: Credit[];
  plan?: PaymentPlan | null;
  /** More time given, oldest first. */
  extensions?: Array<{ due_date: string; reason: string; created_at: string }>;
}
export interface AdminStatementDetail extends StatementDetail {
  days: Array<{ day: string; sessions: number; minutes: number }>;
  notices: Array<{ kind: string; to_email: string; delivered: boolean; created_at: string }>;
}
export interface Receivables {
  clinics: Array<{ clinic_id: string; clinic_name: string; organization_name: string; balance_cents: number; overdue_cents: number; days_overdue: number; statements: number }>;
  buckets: { not_due: number; d1_30: number; d31_60: number; d61: number };
  outstanding_cents: number;
  overdue_cents: number;
}

export interface BillingSettings {
  first_billed_month: string;
  payment_instructions: string;
  remind_before_days: number;
  overdue_after_days: number;
  follow_up_days: number;
  final_notice_days: number;
  restrict_days: number;
  /** What a clinic pays for each game in a finished set of Challenge Games, in cents (ADR 0047). */
  challenge_price_cents: number;
  /** The system creates last month's drafts on its own once the month is over. */
  auto_drafts: boolean;
  /** The system sends the reminders that are due on its own, in office hours. */
  auto_reminders: boolean;
  job_last_run_at?: string | null;
  job_last_result?: { drafts: number; reminders: number } | null;
}
export function useStatements(filter: { month?: string; clinic?: string }) {
  const q = filter.clinic ? `clinic=${filter.clinic}` : `month=${filter.month}`;
  return useQuery({
    queryKey: [...key, "statements", q],
    queryFn: ({ signal }) => apiGet<{ statements: Statement[] }>(`/v1/admin/billing/statements?${q}`, { signal }).then((r) => r.statements),
    enabled: !!(filter.clinic || filter.month),
  });
}
export function useStatement(id: string) {
  return useQuery({
    queryKey: [...key, "statement", id],
    queryFn: ({ signal }) => apiGet<{ statement: AdminStatementDetail }>(`/v1/admin/billing/statements/${id}`, { signal }).then((r) => r.statement),
    enabled: !!id,
  });
}
export function useReceivables() {
  return useQuery({ queryKey: [...key, "receivables"], queryFn: ({ signal }) => apiGet<Receivables>("/v1/admin/billing/receivables", { signal }) });
}
export function useBillingSettings() {
  return useQuery({
    queryKey: [...key, "settings"],
    queryFn: ({ signal }) => apiGet<{ settings: BillingSettings }>("/v1/admin/billing/settings", { signal }).then((r) => r.settings),
  });
}
export const useSaveBillingSettings = () => useBillingMutation((body: Partial<BillingSettings>) => apiSend<{ ok: true }>("PUT", "/v1/admin/billing/settings", body));
export const useCreateDrafts = () => useBillingMutation((body: { month: string; clinic_id?: string }) => apiSend<{ created: number; recalculated: number; skipped: number }>("POST", "/v1/admin/billing/drafts", body));
export const useIssueStatements = () => useBillingMutation((ids: string[]) => apiSend<{ issued: Array<{ id: string; number: string }>; emailed: number }>("POST", "/v1/admin/billing/statements/issue", { ids }));
export const useRecalculate = (id: string) => useBillingMutation(() => apiSend<{ ok: true }>("POST", `/v1/admin/billing/statements/${id}/recalculate`, {}));
export const useDeleteDraft = (id: string) => useBillingMutation(() => apiSend<{ ok: true }>("DELETE", `/v1/admin/billing/statements/${id}`));
export const useVoidStatement = (id: string) => useBillingMutation((reason: string) => apiSend<{ ok: true }>("POST", `/v1/admin/billing/statements/${id}/void`, { reason }));
export const useAddLine = (id: string) =>
  useBillingMutation((body: { kind: "credit" | "charge" | "note"; description: string; amount_cents?: number }) => apiSend<{ id: string }>("POST", `/v1/admin/billing/statements/${id}/lines`, body));
export const useRemoveLine = (id: string) => useBillingMutation((line: string) => apiSend<{ ok: true }>("DELETE", `/v1/admin/billing/statements/${id}/lines/${line}`));
export const useRecordPayment = (id: string) =>
  useBillingMutation((body: { paid_on: string; amount_cents: number; method: PaymentMethod; reference?: string; note?: string }) => apiSend<{ id: string }>("POST", `/v1/admin/billing/statements/${id}/payments`, body));
export const useReversePayment = () => useBillingMutation((payment: string) => apiSend<{ ok: true }>("POST", `/v1/admin/billing/payments/${payment}/reverse`, {}));
export const useAddCredit = (id: string) => useBillingMutation((body: { amount_cents: number; reason: string }) => apiSend<{ id: string }>("POST", `/v1/admin/billing/statements/${id}/credits`, body));

export type AccountState = "active" | "restricted" | "suspended";
export interface PaymentPlan {
  id: string;
  created_at: string;
  instalments: Array<{ due_date: string; amount_cents: number; paid: boolean; late: boolean }>;
}
export function useClinicAccount(clinic: string) {
  return useQuery({
    queryKey: [...key, "account", clinic],
    queryFn: ({ signal }) => apiGet<{ state: AccountState; events: Array<{ id: string; state: AccountState; reason: string; created_at: string; created_by: string | null }> }>(`/v1/admin/billing/clinics/${clinic}/account`, { signal }),
    enabled: !!clinic,
  });
}
export function useSetAccount(clinic: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { state: AccountState; reason: string }) => apiSend<{ ok: true }>("POST", `/v1/admin/billing/clinics/${clinic}/account`, body),
    // The staff-facing state lives under another key.
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: ["billing"] })]),
  });
}
export const useMakePlan = (id: string) => useBillingMutation((instalments: Array<{ due_date: string; amount_cents: number }>) => apiSend<{ id: string }>("POST", `/v1/admin/billing/statements/${id}/plan`, { instalments }));
export const useEndPlan = (id: string) => useBillingMutation((reason: string) => apiSend<{ ok: true }>("POST", `/v1/admin/billing/statements/${id}/plan/end`, { reason }));

// ── Follow-up (phase 3) ────────────────────────────────────────────────
export type ContactOutcome = "no_answer" | "promised" | "disputes" | "plan_requested" | "paid" | "other";
export type ContactChannel = "call" | "email" | "message" | "other";
export interface FollowUpClinic {
  clinic_id: string;
  clinic_name: string;
  organization_name: string;
  contact_name: string | null;
  contact_phone: string | null;
  balance_cents: number;
  overdue_cents: number;
  days_overdue: number;
  /** Two or more statements are late. */
  repeated: boolean;
  account_state?: AccountState;
  last_contact: { contacted_on: string; outcome: ContactOutcome; promised_date: string | null } | null;
}
export interface FollowUp {
  reminders: Array<{ statement_id: string; clinic_id: string; clinic_name: string; kind: "reminder" | "overdue" | "final"; month: string; balance_cents: number; days_overdue: number }>;
  to_call: FollowUpClinic[];
  awaiting_decision: FollowUpClinic[];
  /** Restricted or suspended, with nothing overdue any more. */
  can_reactivate?: Array<{ clinic_id: string; clinic_name: string; account_state: AccountState }>;
}
export interface ContactEntry {
  id: string;
  contacted_on: string;
  channel: ContactChannel;
  person: string | null;
  outcome: ContactOutcome;
  promised_date: string | null;
  note: string | null;
  created_at: string;
  created_by: string | null;
}
export function useFollowUp() {
  return useQuery({ queryKey: [...key, "follow-up"], queryFn: ({ signal }) => apiGet<FollowUp>("/v1/admin/billing/follow-up", { signal }) });
}
export const useSendReminders = () => useBillingMutation(() => apiSend<{ due: number; sent: number }>("POST", "/v1/admin/billing/follow-up/send", {}));
export function useContacts(clinic: string) {
  return useQuery({
    queryKey: [...key, "contacts", clinic],
    queryFn: ({ signal }) => apiGet<{ contacts: ContactEntry[] }>(`/v1/admin/billing/clinics/${clinic}/contacts`, { signal }).then((r) => r.contacts),
    enabled: !!clinic,
  });
}
export const useLogContact = (clinic: string) =>
  useBillingMutation((body: { contacted_on: string; channel: ContactChannel; person?: string; outcome: ContactOutcome; promised_date?: string; note?: string }) =>
    apiSend<{ id: string }>("POST", `/v1/admin/billing/clinics/${clinic}/contacts`, body),
  );
export const useExtendDue = (id: string) => useBillingMutation((body: { due_date: string; reason: string }) => apiSend<{ ok: true }>("POST", `/v1/admin/billing/statements/${id}/extend`, body));

// ── What a clinic's manager sees of its own billing ────────────────────
const clinicKey = ["billing"] as const;
export interface ClinicBilling {
  visible: true;
  clinic_name: string;
  not_billed: boolean;
  vat_number: string | null;
  contact: { name: string | null; email: string | null; phone: string | null };
  month: Pick<ClinicMonth, "month" | "package" | "usage" | "lines" | "total_cents" | "step">;
  statements: Statement[];
  payments: Payment[];
  credits: Credit[];
  payment_instructions: string;
  /** New prices already set for one of the coming months. */
  upcoming_prices?: { month: string; package: NonNullable<ClinicMonth["package"]> } | null;
}
export interface ClinicStatementDetail extends StatementDetail {
  clinic_name: string;
  sessions: Array<{ id: string; patient_id: string | null; given_name: string | null; family_name: string | null; day: string; play_seconds: number; minutes: number }>;
  home: HomeAccount[];
  payment_instructions: string;
}
export interface HomeAccount {
  id?: string;
  patient_id: string | null;
  given_name: string | null;
  family_name: string | null;
  therapists: string[];
  protocol_name: string | null;
  setting: "clinic" | "home" | "mixed" | null;
  from_day: string;
  to_day: string | null;
  active?: boolean;
}
/** Nothing is asked for a clinic the signed-in user does not manage. */
export function useClinicBilling(clinic: string | null, enabled = true) {
  return useQuery({
    queryKey: [...clinicKey, "summary", clinic],
    queryFn: ({ signal }) => apiGet<ClinicBilling | { visible: false }>(`/v1/billing?clinic=${clinic}`, { signal }),
    enabled: !!clinic && enabled,
    staleTime: 60_000,
  });
}
export function useClinicStatement(id: string) {
  return useQuery({
    queryKey: [...clinicKey, "statement", id],
    queryFn: ({ signal }) => apiGet<{ statement: ClinicStatementDetail }>(`/v1/billing/statements/${id}`, { signal }).then((r) => r.statement),
    enabled: !!id,
  });
}
export function useHomeAccounts(clinic: string | null, month: string) {
  return useQuery({
    queryKey: [...clinicKey, "home", clinic, month],
    queryFn: ({ signal }) => apiGet<{ month: string; fee_cents: number | null; accounts: HomeAccount[] }>(`/v1/billing/home-accounts?clinic=${clinic}&month=${month}`, { signal }),
    enabled: !!clinic,
  });
}
export function useSaveBillingContact(clinic: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { contact_name: string; contact_email: string; contact_phone: string }) => apiSend<{ ok: true }>("PUT", `/v1/billing/contact?clinic=${clinic}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: clinicKey }),
  });
}
/** What is paused at the clinic, for its own staff. "active" while unknown. */
export function useAccountState(clinic: string | null) {
  return useQuery({
    queryKey: [...clinicKey, "account", clinic],
    queryFn: ({ signal }) => apiGet<{ state: AccountState }>(`/v1/billing/account?clinic=${clinic}`, { signal }).then((r) => r.state),
    enabled: !!clinic,
    staleTime: 60_000,
  });
}
/** For the protocol form: would home use add an at-home account to this month's bill? Always false where billing is not shown. */
export function useHomeNotice(patient: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [...clinicKey, "home-notice", patient],
    queryFn: ({ signal }) => apiGet<{ adds: boolean }>(`/v1/billing/home-notice?patient=${patient}`, { signal }).then((r) => r.adds),
    enabled: !!patient && enabled,
    staleTime: 60_000,
  });
}

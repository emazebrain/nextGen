/**
 * Clinic discounts for the platform admin (clinic discounts design, 2026-12-13): the card on a clinic's billing page
 * that lists the clinic's discounts with every detail and lets the admin add, stop or remove one, and the chip that
 * marks a clinic with a discount in the list of clinics. Clinics see none of this: only the lines on their statement.
 */
import { useState, type FormEvent } from "react";
import { useIntl } from "react-intl";
import { Plus } from "lucide-react";
import { discountErrors, discountTotal, statement, type Discount } from "@emb/billing";
import { Alert, Button, Card, Chip, ConfirmDialog, SelectField, TextField, type ChipTone } from "@emb/ui";
import {
  addMonths,
  discountState,
  monthsBetween,
  parseAmount,
  thisMonth,
  useAddDiscount,
  useRemoveDiscount,
  useStopDiscount,
  type ClinicDiscount,
  type ClinicMonth,
  type DiscountState,
} from "../../api/billing.ts";
import { ApiError } from "../../api/http.ts";
import { useT, type MessageId } from "../../i18n/index.tsx";
import { useDiscountWords, useMoney } from "./billing.tsx";

type Notice = { tone: "success" | "danger"; text: string };
const TARGETS = ["licence", "minutes", "home", "total"] as const;
const TONE: Record<DiscountState, ChipTone> = { running: "success", upcoming: "brand", ended: "neutral", removed: "neutral" };

/** The months a discount covers, in words: "March 2027 only", "March–May 2027", "From March 2027, until stopped". */
function usePeriod() {
  const t = useT();
  const money = useMoney();
  return (d: Pick<ClinicDiscount, "first_month" | "last_month">) =>
    d.last_month === null
      ? t("billing.discount.period.open", { from: money.month(d.first_month) })
      : d.last_month === d.first_month
        ? t("billing.discount.period.one", { month: money.month(d.first_month) })
        : t("billing.discount.period.range", { from: money.month(d.first_month), to: money.month(d.last_month) });
}

/**
 * In the list of clinics: says that the clinic has a discount in the month shown (or one that starts later), with
 * the details for a pointer and for a screen reader. Nothing when it has none.
 */
export function DiscountChip({ discounts, month }: { discounts: ClinicDiscount[] | undefined; month: string }) {
  const t = useT();
  const money = useMoney();
  const words = useDiscountWords();
  const period = usePeriod();
  const live = (discounts ?? []).filter((d) => discountState(d, month) === "running" || discountState(d, month) === "upcoming");
  if (live.length === 0) return null;
  const running = live.filter((d) => discountState(d, month) === "running");
  const details = live.map((d) => `${d.label}: ${words(d)}, ${period(d)}`).join("; ");
  const next = live.map((d) => d.first_month).sort()[0]!;
  return (
    <span className="billing-discountchip" title={details}>
      <Chip tone={running.length ? "success" : "brand"}>{running.length ? t("billing.discount.chip", { count: running.length }) : t("billing.discount.chip.from", { month: money.month(next) })}</Chip>
      <span className="emb-vh">{details}</span>
    </span>
  );
}

const EMPTY = { applies_to: "licence" as Discount["applies_to"], form: "percent" as Discount["form"], value: "", first_month: thisMonth(), months: "", label: "", reason: "" };

export function DiscountsCard({ clinic, month, onNotice }: { clinic: ClinicMonth; month: string; onNotice: (n: Notice) => void }) {
  const t = useT();
  const intl = useIntl();
  const money = useMoney();
  const words = useDiscountWords();
  const period = usePeriod();
  const add = useAddDiscount(clinic.clinic_id);
  const stop = useStopDiscount();
  const remove = useRemoveDiscount();
  const now = thisMonth();
  const all = clinic.discounts ?? [];
  const current = all.filter((d) => ["running", "upcoming"].includes(discountState(d, now)));
  const past = all.filter((d) => !current.includes(d));

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [stopping, setStopping] = useState<ClinicDiscount | null>(null);
  const [lastMonth, setLastMonth] = useState(now);
  const [removing, setRemoving] = useState<ClinicDiscount | null>(null);

  // The value as the calculation takes it: a percentage, whole cents, or a whole number of units.
  const value = form.form === "percent" ? (/^\d{1,3}(\.\d{1,2})?$/.test(form.value.trim()) ? Number(form.value) : null) : form.form === "amount" ? parseAmount(form.value, 100) : /^\d{1,7}$/.test(form.value.trim()) ? Number(form.value) : null;
  const months = form.months.trim() === "" ? null : /^\d{1,3}$/.test(form.months.trim()) ? Number(form.months) : NaN;
  const candidate: Discount | null = value !== null && discountErrors({ applies_to: form.applies_to, form: form.form, value }).length === 0 ? { applies_to: form.applies_to, form: form.form, value, label: form.label.trim() || t("billing.discount.title") } : null;

  // What it would do to the month on screen: that month's counts and prices, with the discounts already running in it.
  const preview = (() => {
    if (!candidate || !clinic.package) return null;
    const others = all.filter((d) => discountState(d, month) === "running" && d.applies_to !== candidate.applies_to).map((d) => ({ applies_to: d.applies_to, form: d.form, value: d.value, label: d.label }));
    const counts = { therapists: clinic.usage.therapists, minutes: clinic.usage.minutes, home_accounts: clinic.usage.home_accounts };
    const without = statement(clinic.package.price, counts, others);
    const withIt = statement(clinic.package.price, counts, [...others, candidate]);
    return { without: without.total_cents, withIt: withIt.total_cents, off: discountTotal(withIt.lines) - discountTotal(without.lines) };
  })();

  const failed = (err: unknown) => {
    const code = err instanceof ApiError ? err.code : "";
    const id: MessageId = code === "overlap" ? "billing.discount.err.overlap" : code === "month_issued" ? "billing.discount.err.monthIssued" : code === "used" ? "billing.discount.err.used" : code === "not_earlier" || code === "before_start" ? "billing.discount.err.notEarlier" : code === "invalid" || code === "invalid_discount" ? "billing.discount.err.value" : "billing.err.save";
    onNotice({ tone: "danger", text: t(id) });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value === null || !candidate || Number.isNaN(months) || months === 0 || !form.label.trim() || !/^\d{4}-(0[1-9]|1[0-2])$/.test(form.first_month)) return onNotice({ tone: "danger", text: t("billing.discount.err.value") });
    add.mutate(
      { applies_to: form.applies_to, form: form.form, value, first_month: form.first_month, months, label: form.label.trim(), reason: form.reason.trim() },
      {
        onSuccess: () => {
          onNotice({ tone: "success", text: t("billing.discount.added") });
          setForm(EMPTY);
          setOpen(false);
        },
        onError: failed,
      },
    );
  };
  const date = (iso: string) => intl.formatDate(new Date(iso), { dateStyle: "medium" });
  const by = (id: MessageId, name: string | null, at: string) => t(id, { name: name ?? "—", date: date(at) });

  const row = (d: ClinicDiscount) => {
    const state = discountState(d, now);
    const index = state === "running" && d.month_count ? monthsBetween(d.first_month, now) + 1 : null;
    return (
      <li key={d.id} className={`billing-discount${state === "ended" || state === "removed" ? " billing-discount--off" : ""}`}>
        <div className="billing-discount__head">
          <strong>
            <bdi>{d.label}</bdi>
          </strong>
          <Chip tone={TONE[state]}>{state === "upcoming" ? t("billing.discount.state.upcoming", { month: money.month(d.first_month) }) : t(`billing.discount.state.${state}` as MessageId)}</Chip>
          {state === "running" && d.last_month === now && <Chip tone="warning">{t("billing.discount.endsNow")}</Chip>}
          {(state === "running" || state === "upcoming") && (
            <div className="billing-actions__buttons">
              {(d.last_month === null || d.last_month > d.first_month) && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setStopping(d);
                    setLastMonth(state === "upcoming" ? d.first_month : now);
                  }}
                >
                  {t("billing.discount.stop")}
                </Button>
              )}
              {d.statements === 0 && (
                <Button variant="secondary" onClick={() => setRemoving(d)}>
                  {t("billing.discount.remove")}
                </Button>
              )}
            </div>
          )}
        </div>
        <dl className="billing-discount__facts">
          <div>
            <dt>{t("billing.discount.fact.what")}</dt>
            <dd>{words(d)}</dd>
          </div>
          <div>
            <dt>{t("billing.discount.fact.period")}</dt>
            <dd>
              {period(d)}
              {index && d.month_count ? <> · {t("billing.discount.monthOf", { index, count: d.month_count, left: d.month_count - index })}</> : null}
            </dd>
          </div>
          <div>
            <dt>{t("billing.discount.fact.saved")}</dt>
            <dd className="emb-tnum">{d.statements === 0 ? t("billing.discount.notUsedYet") : t("billing.discount.saved", { amount: money.cents(d.saved_cents), count: d.statements })}</dd>
          </div>
          <div>
            <dt>{t("billing.discount.reason")}</dt>
            <dd>{d.reason ? <bdi>{d.reason}</bdi> : "—"}</dd>
          </div>
          <div>
            <dt>{t("billing.discount.fact.record")}</dt>
            <dd>
              {by("billing.discount.addedBy", d.created_by_name, d.created_at)}
              {d.stopped_at ? (
                <>
                  <br />
                  {by("billing.discount.stoppedBy", d.stopped_by_name, d.stopped_at)}
                </>
              ) : null}
              {d.removed_at ? (
                <>
                  <br />
                  {by("billing.discount.removedBy", d.removed_by_name, d.removed_at)}
                </>
              ) : null}
            </dd>
          </div>
        </dl>
      </li>
    );
  };

  return (
    <Card as="section" labelledBy="billing-discounts-title">
      <h2 id="billing-discounts-title" className="app-cardtitle">
        {t("billing.discount.title")}
      </h2>
      {current.length === 0 ? <p className="app-muted">{t("billing.discount.none")}</p> : <ul className="plainlist billing-discounts">{current.map(row)}</ul>}
      {!open ? (
        <div className="billing-actions__buttons">
          <Button variant="secondary" icon={<Plus size={18} aria-hidden="true" />} onClick={() => setOpen(true)}>
            {t("billing.discount.add")}
          </Button>
        </div>
      ) : (
        <form className="pform" onSubmit={submit} aria-label={t("billing.discount.add")}>
          <div className="billing-fields">
            <SelectField
              label={t("billing.discount.target")}
              value={form.applies_to}
              onChange={(e) => {
                const applies_to = e.target.value as Discount["applies_to"];
                setForm({ ...form, applies_to, form: applies_to === "total" && form.form === "free_units" ? "percent" : form.form });
              }}
            >
              {TARGETS.map((x) => (
                <option key={x} value={x}>
                  {t(`billing.discount.target.${x}` as MessageId)}
                </option>
              ))}
            </SelectField>
            <SelectField label={t("billing.discount.form")} value={form.form} onChange={(e) => setForm({ ...form, form: e.target.value as Discount["form"], value: "" })}>
              <option value="percent">{t("billing.discount.form.percent")}</option>
              <option value="amount">{t("billing.discount.form.amount")}</option>
              {form.applies_to !== "total" && <option value="free_units">{t(`billing.discount.form.free.${form.applies_to}` as MessageId)}</option>}
            </SelectField>
            <TextField
              label={t(form.form === "percent" ? "billing.discount.value.percent" : form.form === "amount" ? "billing.discount.value.amount" : "billing.discount.value.free")}
              hint={form.form === "amount" ? t("billing.usd") : undefined}
              inputMode={form.form === "free_units" ? "numeric" : "decimal"}
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value })}
              required
            />
          </div>
          <div className="billing-fields">
            <TextField label={t("billing.discount.first")} type="month" value={form.first_month} onChange={(e) => setForm({ ...form, first_month: e.target.value })} required />
            <TextField label={t("billing.discount.months")} hint={t("billing.discount.monthsHint")} type="number" inputMode="numeric" min={1} max={120} value={form.months} onChange={(e) => setForm({ ...form, months: e.target.value })} />
          </div>
          <TextField label={t("billing.discount.label")} hint={t("billing.line.descriptionHint")} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} maxLength={80} required />
          <TextField label={t("billing.discount.reason")} hint={t("billing.discount.reasonHint")} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} maxLength={500} />
          {preview && (
            <div className="billing-discount__preview" aria-live="polite">
              <strong>{t("billing.discount.preview", { month: money.month(month) })}</strong>
              <span className="emb-tnum">{t("billing.discount.preview.figures", { without: money.cents(preview.without), with: money.cents(preview.withIt), off: money.cents(preview.off) })}</span>
              {months !== null && !Number.isNaN(months) && months > 0 && /^\d{4}-\d{2}$/.test(form.first_month) && (
                <span className="app-muted">{t("billing.discount.preview.ends", { month: money.month(addMonths(form.first_month, months - 1)) })}</span>
              )}
            </div>
          )}
          {clinic.package?.price.minimum_cents ? <Alert tone="warning">{t("billing.discount.minimumWarning", { amount: money.cents(clinic.package.price.minimum_cents) })}</Alert> : null}
          <div className="pform__actions">
            <Button type="submit" loading={add.isPending}>
              {t("billing.discount.add")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false);
                setForm(EMPTY);
              }}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </form>
      )}
      {past.length > 0 && (
        <details>
          <summary>{t("billing.discount.past", { count: past.length })}</summary>
          <ul className="plainlist billing-discounts">{past.map(row)}</ul>
        </details>
      )}
      <ConfirmDialog
        open={stopping !== null}
        title={stopping ? t("billing.discount.stop.title", { label: stopping.label }) : ""}
        confirmLabel={t("billing.discount.stop.confirm")}
        cancelLabel={t("common.cancel")}
        busy={stop.isPending}
        onCancel={() => setStopping(null)}
        onConfirm={() => {
          if (!stopping || !/^\d{4}-(0[1-9]|1[0-2])$/.test(lastMonth)) return;
          stop.mutate(
            { id: stopping.id, last_month: lastMonth },
            {
              onSuccess: () => {
                onNotice({ tone: "success", text: t("billing.discount.stopped", { month: money.month(lastMonth) }) });
                setStopping(null);
              },
              onError: (err) => {
                failed(err);
                setStopping(null);
              },
            },
          );
        }}
      >
        <p>{t("billing.discount.stop.body")}</p>
        <TextField label={t("billing.discount.stop.last")} type="month" min={stopping?.first_month} value={lastMonth} onChange={(e) => setLastMonth(e.target.value)} required />
      </ConfirmDialog>
      <ConfirmDialog
        open={removing !== null}
        tone="danger"
        title={removing ? t("billing.discount.remove.title", { label: removing.label }) : ""}
        confirmLabel={t("billing.discount.remove")}
        cancelLabel={t("common.cancel")}
        busy={remove.isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (!removing) return;
          remove.mutate(removing.id, {
            onSuccess: () => {
              onNotice({ tone: "success", text: t("billing.discount.removed") });
              setRemoving(null);
            },
            onError: (err) => {
              failed(err);
              setRemoving(null);
            },
          });
        }}
      >
        <p>{t("billing.discount.remove.body")}</p>
      </ConfirmDialog>
    </Card>
  );
}

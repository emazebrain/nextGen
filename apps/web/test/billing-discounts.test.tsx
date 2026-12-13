/** Clinic discounts on the platform admin's billing screens (clinic discounts design, 2026-12-13). Synthetic data. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BASIC, statement } from "@emb/billing";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { addMonths, thisMonth, type ClinicDiscount, type ClinicMonth } from "../src/api/billing.ts";
import { Lines } from "../src/routes/admin/billing.tsx";
import { DiscountChip, DiscountsCard } from "../src/routes/admin/billing-discounts.tsx";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const now = thisMonth();
const discount = (over: Partial<ClinicDiscount>): ClinicDiscount => ({
  id: "d1", clinic_id: "c1", applies_to: "licence", form: "percent", value: 50, first_month: addMonths(now, -1), last_month: addMonths(now, 1), month_count: 3, label: "Launch offer", reason: "Agreed by phone",
  created_at: "2026-12-01T09:00:00Z", created_by_name: "Ada Admin", stopped_at: null, stopped_by_name: null, removed_at: null, removed_by_name: null, saved_cents: 14850, statements: 1, ...over,
});
const counts = { therapists: 3, minutes: 800, home_accounts: 4 };
const clinic = (discounts: ClinicDiscount[]): ClinicMonth => ({
  clinic_id: "c1", clinic_name: "Synthetic Clinic", organization_name: "Synthetic Group", contact_name: null, contact_email: null, contact_phone: null, vat_number: null, billing_start: null,
  not_billed: false, visible_to_clinic: true, month: now, billed: true, package: { id: "pk", name: "Basic", terms_days: 14, price: BASIC },
  usage: { ...counts, sessions: 40, play_seconds: 45000 }, lines: [], total_cents: 0, step: null, discounts,
});
const wrap = (ui: React.ReactNode, locale: "en" | "he" = "en") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PrefsProvider initialLocale={locale}>
        <MemoryRouter>{ui}</MemoryRouter>
      </PrefsProvider>
    </QueryClientProvider>,
  );

describe("clinic discounts", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows every detail of a running discount, and keeps ended and removed ones under past discounts", () => {
    wrap(<DiscountsCard clinic={clinic([discount({}), discount({ id: "d2", label: "Old gesture", applies_to: "total", form: "amount", value: 5000, first_month: addMonths(now, -6), last_month: addMonths(now, -6), month_count: 1 }), discount({ id: "d3", label: "Mistake", applies_to: "home", removed_at: "2026-12-02T09:00:00Z", removed_by_name: "Ada Admin", statements: 0, saved_cents: 0 })])} month={now} onNotice={() => {}} />);
    const row = screen.getByText("Launch offer").closest("li")!;
    expect(within(row).getByText("Running")).toBeTruthy();
    expect(within(row).getByText("50% off therapist licences")).toBeTruthy();
    expect(within(row).getByText(/month 2 of 3, 1 left/)).toBeTruthy();
    expect(within(row).getByText("$148.50 on 1 statement")).toBeTruthy();
    expect(within(row).getByText("Agreed by phone")).toBeTruthy();
    expect(within(row).getByText(/Added by Ada Admin/)).toBeTruthy();
    // On an issued statement: it can be stopped, not removed.
    expect(within(row).getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(within(row).queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.getByText("Past discounts (2)")).toBeTruthy();
    const old = screen.getByText("Old gesture").closest("li")!;
    expect(within(old).getByText("Ended")).toBeTruthy();
    expect(within(old).getByText("$50.00 off the whole statement each month")).toBeTruthy();
    expect(within(screen.getByText("Mistake").closest("li")!).getByText(/Removed by Ada Admin/)).toBeTruthy();
  });

  it("previews the month with and without a new discount, and sends it as the calculation takes it", async () => {
    const calls: { method: string; url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? "GET", url: String(url), body: init?.body ? JSON.parse(init.body as string) : null });
      return json({ id: "d9" }, 201);
    }));
    const notices: string[] = [];
    wrap(<DiscountsCard clinic={clinic([])} month={now} onNotice={(n) => notices.push(n.text)} />);
    expect(screen.getByText("This clinic has no discount.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add discount" }));
    fireEvent.change(screen.getByLabelText("Applies to"), { target: { value: "minutes" } });
    fireEvent.change(screen.getByLabelText("Kind of discount"), { target: { value: "free_units" } });
    fireEvent.change(screen.getByLabelText(/How many each month/), { target: { value: "200" } });
    // $635.00 as it is; the first 200 minutes at $0.25 come off.
    expect(screen.getByText("$635.00 without it · $585.00 with it · takes off $50.00")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Number of months/), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText(/Name on the statement/), { target: { value: "Welcome minutes" } });
    fireEvent.click(screen.getByRole("button", { name: "Add discount" }));
    await waitFor(() => expect(notices).toEqual(["The discount was added."]));
    expect(calls[0]).toMatchObject({ method: "POST", body: { applies_to: "minutes", form: "free_units", value: 200, first_month: now, months: 3, label: "Welcome minutes", reason: "" } });
    expect(calls[0]!.url).toContain("/v1/admin/billing/clinics/c1/discounts");
  });

  it("an amount is sent in cents, and a value that makes no sense is not sent", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      calls.push(init?.body ? JSON.parse(init.body as string) : null);
      return json({ error: "overlap" }, 409);
    }));
    const notices: string[] = [];
    wrap(<DiscountsCard clinic={clinic([])} month={now} onNotice={(n) => notices.push(n.text)} />);
    fireEvent.click(screen.getByRole("button", { name: "Add discount" }));
    fireEvent.change(screen.getByLabelText(/Name on the statement/), { target: { value: "Offer" } });
    fireEvent.change(screen.getByLabelText(/Percent/), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Add discount" }));
    expect(notices[0]).toMatch(/Check the discount/);
    expect(calls).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Kind of discount"), { target: { value: "amount" } });
    fireEvent.change(screen.getByLabelText(/Amount each month/), { target: { value: "49.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Add discount" }));
    await waitFor(() => expect(notices[1]).toMatch(/already has a discount on this charge/));
    expect(calls[0]).toMatchObject({ form: "amount", value: 4950, months: null });
  });

  it("marks a clinic with a discount in the list, with the details, and says when one only starts later", () => {
    const { unmount } = wrap(<DiscountChip discounts={[discount({})]} month={now} />);
    expect(screen.getByText("Discount")).toBeTruthy();
    expect(screen.getByText(/Launch offer: 50% off therapist licences/)).toBeTruthy();
    unmount();
    const later = wrap(<DiscountChip discounts={[discount({ first_month: addMonths(now, 2), last_month: null, month_count: null })]} month={now} />);
    expect(screen.getByText(/^Discount from /)).toBeTruthy();
    later.unmount();
    const none = wrap(<DiscountChip discounts={[discount({ removed_at: "2026-12-02T09:00:00Z" }), discount({ first_month: addMonths(now, -5), last_month: addMonths(now, -3) })]} month={now} />);
    expect(none.container.textContent).toBe("");
  });

  it("a statement shows the clinic's discount under its charge, by name, in English and in Hebrew", () => {
    const s = statement(BASIC, counts, [{ applies_to: "licence", form: "percent", value: 50, label: "Launch offer", month_index: 2, month_count: 3 }, { applies_to: "minutes", form: "free_units", value: 200, label: "Welcome minutes" }]);
    const en = wrap(<Lines lines={s.lines} total={s.total_cents} />);
    expect(screen.getByText("Launch offer").closest("dt")!.textContent).toBe("Launch offer (2 of 3) · 50% off therapist licences");
    expect(screen.getByText("Welcome minutes").closest("dt")!.textContent).toBe("Welcome minutes · 200 free minutes each month");
    expect(screen.getByText("-$148.50")).toBeTruthy();
    expect(screen.getByText("$436.50")).toBeTruthy();
    en.unmount();
    wrap(<Lines lines={s.lines} total={s.total_cents} />, "he");
    expect(screen.getByText("Launch offer").closest("dt")!.textContent).toContain("50% הנחה על רישיונות המטפלים");
  });
});

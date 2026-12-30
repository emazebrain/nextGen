/** Today answers "what next": who needs a look, how each patient is doing, and a reminder to set the kid-mode PIN. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router";
import { makeQueryClient, routes } from "../src/App.tsx";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { collapseRepeats } from "../src/lib/steps.ts";

const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const patient = (id: string, given_name: string, family_name: string) => ({ id, given_name, family_name, date_of_birth: "2019-03-02", status: "active", can_play: true });
const AMIT = { patient_id: "p2", given_name: "Amit", family_name: "Lavi", scores: [100, 80, 70], summary: "declining", week: { done: 1, planned: 4 }, difficulty: 3, last_change: "down", last_session_at: day(1), reasons: [{ kind: "missed_clinic", count: 2 }, { kind: "declining" }] };
const DANA = { patient_id: "p1", given_name: "Dana", family_name: "Katz", scores: [100, 120, 130], summary: "improving", week: { done: 2, planned: 3 }, difficulty: 4, last_change: "up", last_session_at: day(0), reasons: [] };

const asked: string[] = [];
function mockApi(over: { caseload?: unknown[] | "fail"; role?: string; therapists?: unknown[]; today?: unknown } = {}) {
  asked.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    const p = url.pathname;
    asked.push(p + url.search);
    if (p === "/v1/me") return ok({ user: { id: "u", email: "y@synthetic.test", name: "Yael Bar" }, memberships: [{ clinic_id: "c1", organization_id: "o", role: over.role ?? "therapist", clinic_name: "Clinic" }] });
    if (p === "/v1/calendar/therapists") return ok({ therapists: over.therapists ?? [] });
    if (p === "/v1/reports/staff-attention") return ok({ therapists: over.role === "clinic_manager" ? [{ user_id: "t1", full_name: "Noam Peri", days: 12, patients: 3 }] : [] });
    // One therapist's list: only Amit is on Noam's care team.
    if (p === "/v1/patients" && url.searchParams.get("therapist")) return ok({ patients: [patient("p2", "Amit", "Lavi")] });
    if (p === "/v1/patients") return ok({ patients: [patient("p1", "Dana", "Katz"), patient("p2", "Amit", "Lavi"), patient("p3", "Eli", "Baron")] });
    if (p === "/v1/today") return ok(over.today ?? { items: [], appointments: [], review_count: 0 });
    if (p === "/v1/reports/caseload") return over.caseload === "fail" ? new Response("{}", { status: 500 }) : ok({ patients: over.caseload ?? [AMIT, DANA] });
    return ok({});
  });
}

function show() {
  const router = createMemoryRouter(routes, { initialEntries: ["/today"] });
  render(
    <PrefsProvider initialLocale="en">
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </PrefsProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Today", () => {
  it("lists who needs attention, with the reasons, each row opening the patient's progress", async () => {
    mockApi();
    show();
    const card = within(await screen.findByRole("region", { name: /Needs attention/ }));
    expect(await card.findByText("2 clinic sessions missed")).toBeInTheDocument();
    expect(card.getByText("Below own earlier sessions")).toBeInTheDocument();
    expect(card.getByRole("link", { name: "Amit Lavi" })).toHaveAttribute("href", "/patients/p2/progress");
    expect(card.queryByText("Dana Katz")).toBeNull(); // no reason to look
  });

  it("says all caught up only when nobody needs a look", async () => {
    mockApi({ caseload: [DANA] });
    show();
    const card = within(await screen.findByRole("region", { name: /Needs attention/ }));
    expect(await card.findByText("You're all caught up.")).toBeInTheDocument();
  });

  it("does not claim all is well when the caseload could not be loaded", async () => {
    mockApi({ caseload: "fail" });
    show();
    const card = within(await screen.findByRole("region", { name: /Needs attention/ }));
    expect(await card.findByText("Not available right now.", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(card.queryByText("You're all caught up.")).toBeNull();
  }, 12_000);

  it("shows how each patient is doing, most in need first", async () => {
    mockApi();
    show();
    const list = within(await screen.findByRole("region", { name: "Your patients" }));
    await list.findByText(/Improving · 2 of 3 this week/);
    const names = list.getAllByRole("link").map((a) => a.textContent).filter((n) => n !== "All patients");
    expect(names).toEqual(["Amit Lavi", "Dana Katz", "Eli Baron"]);
    expect(list.getByText(/Below earlier sessions · 1 of 4 this week · Last played yesterday/)).toBeInTheDocument();
    expect(list.getByText(/Improving · 2 of 3 this week · Last played today/)).toBeInTheDocument();
  });

  it("reminds the therapist to set the kid-mode PIN before the first session", async () => {
    mockApi();
    show();
    expect(await screen.findByRole("link", { name: "Set the PIN" })).toHaveAttribute("href", "/settings");
  });

  const TEAM = [{ id: "t1", full_name: "Noam Peri" }, { id: "t2", full_name: "Yael Bar" }];

  it("lets a clinic manager switch between the clinic's therapists; everyone is shown first", async () => {
    sessionStorage.clear();
    mockApi({ role: "clinic_manager", therapists: TEAM });
    show();
    const pick = await screen.findByRole("combobox", { name: "Therapist" });
    expect(pick).toHaveValue("");
    await waitFor(() => expect(asked.some((u) => u.startsWith("/v1/today") && u.includes("therapist=all"))).toBe(true));
    fireEvent.change(pick, { target: { value: "t1" } });
    await waitFor(() => expect(asked.some((u) => u.startsWith("/v1/today") && u.includes("therapist=t1"))).toBe(true));
    await waitFor(() => expect(asked.some((u) => u.startsWith("/v1/patients") && u.includes("therapist=t1"))).toBe(true));
    await waitFor(() => expect(screen.queryByText("Eli Baron")).toBeNull());
    expect(screen.getAllByText("Amit Lavi").length).toBeGreaterThan(0);
  });

  it("lists the day in calendar order and flags a time that passed without the session being started", async () => {
    const day = new Date().toLocaleDateString("en-CA");
    const item = (id: string, given: string, time: string) => ({
      planned_session_id: id, planned_date: day, planned_time: time, seq: 1, week: 1, total: 12, games: [], items: [],
      patient: { id, given_name: given, family_name: "Katz", date_of_birth: "2018-03-01", alert: null, can_play: true, therapists: [] },
      assignment: { id: "a", name: "Plan", weeks: 6 },
    });
    // 00:00 has always passed and 23:59 has not (but for one minute a day).
    mockApi({ today: { items: [item("s2", "Later", "23:59"), item("s1", "Earlier", "00:00")], appointments: [], review_count: 0 } });
    show();
    const rows = await waitFor(() => {
      const found = [...document.querySelectorAll<HTMLElement>(".nextup__item")];
      expect(found).toHaveLength(2);
      return found;
    });
    expect(rows[0]).toHaveTextContent("Earlier Katz");
    expect(rows[0]).toHaveClass("nextup__item--late");
    expect(rows[0]).toHaveTextContent(/not started yet/);
    expect(rows[1]).toHaveTextContent("Later Katz");
    expect(rows[1]).not.toHaveClass("nextup__item--late");
  });

  it("lists every office protocol due for a patient, by name, so the therapist can choose (ADR 0065)", async () => {
    const day = new Date().toLocaleDateString("en-CA");
    const item = (id: string, protocol: string) => ({
      planned_session_id: id, planned_date: day, planned_time: null, seq: 1, week: 1, total: 12, games: [], items: [],
      patient: { id: "p1", given_name: "Dana", family_name: "Katz", date_of_birth: "2018-03-01", alert: null, can_play: true, therapists: [] },
      assignment: { id: `a-${id}`, name: protocol, weeks: 6 },
    });
    mockApi({ today: { items: [item("s1", "Attention"), item("s2", "Balance")], appointments: [], review_count: 0 } });
    show();
    const next = within(await screen.findByRole("region", { name: "Next up" }));
    expect((await next.findByRole("link", { name: /Dana Katz.*: .?Balance/ })).getAttribute("href")).toBe("/session/s2");
    expect(next.getByText("Attention")).toBeInTheDocument();
  });

  it("shows a manager the therapists who are not using the system, under Needs attention", async () => {
    sessionStorage.clear();
    mockApi({ role: "clinic_manager", therapists: TEAM });
    show();
    const card = await screen.findByRole("region", { name: /Needs attention/ });
    const staff = await within(card).findByRole("region", { name: "Therapists not using the system" });
    expect(within(staff).getByText("Noam Peri")).toBeInTheDocument();
    expect(within(staff).getByText("No activity for 12 days")).toBeInTheDocument();
    expect(within(staff).getByText("3 patients in a protocol")).toBeInTheDocument();
  });

  it("offers no switcher to a therapist, or in a clinic with one therapist", async () => {
    sessionStorage.clear();
    mockApi({ therapists: TEAM });
    show();
    await screen.findByRole("region", { name: /Needs attention/ });
    expect(screen.queryByRole("combobox", { name: "Therapist" })).toBeNull();
    expect(asked.some((u) => u.includes("therapist="))).toBe(false);
    cleanup();
    mockApi({ role: "clinic_manager", therapists: TEAM.slice(0, 1) });
    show();
    await screen.findByRole("region", { name: /Needs attention/ });
    await waitFor(() => expect(asked.some((u) => u.startsWith("/v1/today") && u.includes("therapist=all"))).toBe(true));
    expect(screen.queryByRole("combobox", { name: "Therapist" })).toBeNull();
  });

});

describe("collapseRepeats", () => {
  it("shows a step played twice in a row once, with a count", () => {
    expect(collapseRepeats(["A", "A", "B", "A"])).toEqual(["A ×2", "B", "A"]);
    expect(collapseRepeats([])).toEqual([]);
  });
});

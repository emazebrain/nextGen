/** Adult patients who answer for themselves (ADR 0043): the tick box and the patient's own email address. Synthetic data. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router";
import { isAdult } from "@emb/contracts";
import { makeQueryClient, routes } from "../src/App.tsx";
import { PrefsProvider } from "../src/i18n/index.tsx";

interface Call {
  method: string;
  path: string;
  body: any;
}
const CLINIC = "11111111-1111-4111-8111-111111111111";
const PID = "22222222-2222-4222-8222-222222222222";
const years = (n: number) => `${new Date().getFullYear() - n}-01-15`;
const patient = (over: Record<string, unknown> = {}) => ({
  id: PID, clinic_id: CLINIC, given_name: "Tal", family_name: "Grown", date_of_birth: years(30), preferred_locale: "en", status: "pending_consent", sex: null, handedness: null, alert: null,
  colour_vision_deficiency: false, archived: false, can_play: false, consent_all_guardians: false, needs_guardian: false, is_adult: true, email: "tal@synthetic.test", work_side: null,
  care_team: [], consents: [], consent_requests: [],
  guardians: [
    { id: "g-own", full_name: "Tal Grown", relationship: "self", is_legal_guardian: true, email: "tal@synthetic.test", phone: null, address: null, preferred_locale: "en", has_portal_account: false, consented: false },
    { id: "g-mum", full_name: "Rina Grown", relationship: "mother", is_legal_guardian: true, email: "rina@synthetic.test", phone: "+972500000001", address: null, preferred_locale: "en", has_portal_account: false, consented: false },
  ],
  ...over,
});

function mockServer(p = patient(), respond?: (call: Call) => { status: number; body: unknown } | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const call: Call = { method, path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : null };
    calls.push(call);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const custom = respond?.(call);
    if (custom) return json(custom.status, custom.body);
    if (url.pathname === "/v1/me")
      return json(200, { user: { id: "u1", email: "yael@synthetic.test", name: "Yael Bar" }, memberships: [{ clinic_id: CLINIC, organization_id: "o1", role: "therapist", clinic_name: "Synthetic Clinic" }], is_platform_admin: false, user_status: "active" });
    if (url.pathname === "/v1/patients" && method === "POST") return json(201, { id: PID });
    if (url.pathname === `/v1/patients/${PID}`) return json(200, { patient: p });
    if (url.pathname === `/v1/patients/${PID}/consent-requests` && method === "POST") return json(201, { consent_requests: [] });
    return json(200, {});
  });
  return calls;
}
function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <PrefsProvider initialLocale="en">
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </PrefsProvider>,
  );
  return router;
}
const fill = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => vi.unstubAllGlobals());

describe("adult patients", () => {
  it("knows who is 18: the birthday itself counts", () => {
    expect(isAdult("2008-12-13", "2026-12-13")).toBe(true);
    expect(isAdult("2008-12-14", "2026-12-13")).toBe(false);
    expect(isAdult("", "2026-12-13")).toBe(false);
  });

  it("a child's form has no tick box and sends nothing about guardians", async () => {
    const calls = mockServer();
    renderAt("/patients/new");
    await screen.findByLabelText("First name");
    fill("First name", "Noa");
    fill("Last name", "Small");
    fill("Date of birth", years(8));
    expect(screen.queryByLabelText(/Needs guardian approval/)).toBeNull();
    expect(screen.queryByLabelText(/Patient's email address/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add patient" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/patients")).toBe(true));
    const body = calls.find((c) => c.method === "POST" && c.path === "/v1/patients")!.body;
    expect(body.needs_guardian).toBeUndefined();
    expect(body.email).toBeUndefined();
  });

  it("an adult's box is unticked by default, and then the patient's own email address is required", async () => {
    const calls = mockServer();
    renderAt("/patients/new");
    await screen.findByLabelText("First name");
    fill("First name", "Tal");
    fill("Last name", "Grown");
    fill("Date of birth", years(30));
    const box = screen.getByLabelText(/Needs guardian approval/) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByLabelText(/Patient's email address/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add patient" }));
    expect(await screen.findByText(/Enter an email address like/)).toBeTruthy();
    expect(calls.some((c) => c.method === "POST" && c.path === "/v1/patients")).toBe(false);
    fill(/Patient's email address/, "tal@synthetic.test");
    fireEvent.click(screen.getByRole("button", { name: "Add patient" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/patients")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path === "/v1/patients")!.body).toMatchObject({ needs_guardian: false, email: "tal@synthetic.test" });
  });

  it("ticking the box brings back the guardian process: no email address is asked for or sent", async () => {
    const calls = mockServer();
    renderAt("/patients/new");
    await screen.findByLabelText("First name");
    fill("First name", "Dan");
    fill("Last name", "Guarded");
    fill("Date of birth", years(25));
    fireEvent.click(screen.getByLabelText(/Needs guardian approval/));
    expect(screen.queryByLabelText(/Patient's email address/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add patient" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/patients")).toBe(true));
    const body = calls.find((c) => c.method === "POST" && c.path === "/v1/patients")!.body;
    expect(body.needs_guardian).toBe(true);
    expect(body.email).toBeUndefined();
  });

  it("the family tab shows the patient as the one who signs, and emails the form to the patient in one step", async () => {
    const calls = mockServer();
    renderAt(`/patients/${PID}/family`);
    expect(await screen.findByText(/approves for themself/)).toBeTruthy();
    const own = screen.getAllByText("Tal Grown").map((n) => n.closest("li")).find(Boolean)!;
    expect(within(own).getByText("Patient")).toBeTruthy();
    expect(within(own).getByText("Not signed yet")).toBeTruthy();
    // The patient's own record is not unlinked like a guardian; the mother stays as a contact, without a say.
    expect(within(own).queryByRole("button", { name: "Unlink" })).toBeNull();
    const mum = screen.getByText("Rina Grown").closest("li")!;
    expect(within(mum).queryByText("Legal guardian")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Email the consent form to the patient" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/consent-requests"))).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.path.endsWith("/consent-requests"))!.body).toEqual({ guardians: [], to_patient: true });
  });

  it("while a guardian is needed, the patient's own record is set aside", async () => {
    mockServer(patient({ needs_guardian: true }));
    renderAt(`/patients/${PID}/family`);
    const mum = (await screen.findByText("Rina Grown")).closest("li")!;
    expect(within(mum).getByText("Legal guardian")).toBeTruthy();
    expect(screen.queryByText("Patient")).toBeNull();
    expect(screen.queryByText(/approves for themself/)).toBeNull();
    expect(screen.getByRole("button", { name: /consent/i })).toBeTruthy();
  });
});

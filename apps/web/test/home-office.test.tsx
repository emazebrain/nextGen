/** A patient's office and home protocols (ADR 0065): two sections, no Start for home, assigning. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router";
import { makeQueryClient, routes } from "../src/App.tsx";
import { PrefsProvider } from "../src/i18n/index.tsx";

const PID = "0192f3a0-0000-7000-8000-000000000001";
const day = new Date().toLocaleDateString("en-CA");
const patient = { id: PID, clinic_id: "c1", given_name: "Noa", family_name: "Synthetic", date_of_birth: "2018-03-01", preferred_locale: "en", status: "active", sex: null, handedness: null, alert: null, colour_vision_deficiency: false, archived: false, can_play: true, work_side: "left", difficulty_level: null, opk_speed_hz: null, opk_fixation: false, care_team: [], guardians: [], consents: [] };
const game = { step_type: "game", game_id: "catch-me-if-you-can", session_mode: "timed", duration_s: 180, lives: null, difficulty_start: 2, hemisphere: "left", timer_position: "right", practice: "auto", trial_window_ms: null, game_params: {}, progression: null, monochrome: false };
const running = (id: string, name: string, setting: string) => ({
  id, patient_id: PID, name, template_id: null, start_date: day, weeks: 1, sessions_per_week: 2, setting, status: "active", assigned_by_name: "Yael Bar",
  steps: [{ ...game, id: `${id}-s`, ordinal: 1, current_difficulty: 2, sessions_completed: 0 }],
  sessions: [{ id: `${id}-1`, seq: 1, week: 1, planned_date: day, status: "planned" }, { id: `${id}-2`, seq: 2, week: 1, planned_date: day, status: "planned" }],
});
const template = { id: "t1", name: "Attention", description: null, weeks: 4, sessions_per_week: 2, setting: "clinic", visibility: "clinic", version: 1, owner_name: "Yael Bar", can_edit: true, clinic_id: "c1", organization_id: "o1", games: ["catch-me-if-you-can"], items: [{ kind: "game", game_id: "catch-me-if-you-can" }], steps: [{ ...game, id: "x", ordinal: 1 }] };

let sent: { path: string; body: Record<string, unknown> }[] = [];
function mockApi(list: ReturnType<typeof running>[], refuse?: string) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
    const p = url.pathname;
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (init?.method && init.method !== "GET") {
      sent.push({ path: p, body: JSON.parse(String(init.body ?? "{}")) });
      if (refuse) return ok({ error: refuse }, 409);
      return ok({ assignment: list[0] ?? running("new", "New", "home"), assignments: list }, 201);
    }
    if (p === "/v1/me") return ok({ user: { id: "u1", email: "yael@synthetic.test", name: "Yael Bar" }, memberships: [{ clinic_id: "c1", organization_id: "o1", role: "therapist", clinic_name: "Synthetic Clinic" }], is_platform_admin: false });
    if (p === `/v1/patients/${PID}`) return ok({ patient });
    if (p === `/v1/patients/${PID}/assignment`) return ok({ assignment: list[0] ?? null, assignments: list });
    if (p === "/v1/templates") return ok({ templates: [template] });
    if (p === "/v1/templates/t1") return ok({ template });
    return ok({ error: "not_found" }, 404);
  });
}
function show(path: string) {
  render(
    <PrefsProvider initialLocale="en">
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
      </QueryClientProvider>
    </PrefsProvider>,
  );
}

describe("home and office protocols", () => {
  beforeEach(() => { sent = []; });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("shows office and home apart; only office sessions can be started here", async () => {
    mockApi([running("a", "Attention", "clinic"), running("b", "Balance", "clinic"), running("c", "Home practice", "home")]);
    show(`/patients/${PID}`);
    const office = within(await screen.findByRole("region", { name: "Office protocols" }));
    const home = within(screen.getByRole("region", { name: "Home protocols" }));
    expect(office.getAllByRole("link", { name: /Start session/ }).map((l) => l.getAttribute("href"))).toEqual(["/session/a-1", "/session/b-1"]);
    expect(home.getByRole("region", { name: "Home practice" })).toBeInTheDocument();
    expect(home.queryByRole("link", { name: /Start session/ })).toBeNull();
    expect(home.getByText(/can't be run in the office/)).toBeInTheDocument();
    expect(home.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    // "Both" is not a place a running protocol can be moved to.
    expect(within(home.getByRole("combobox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["In the office", "At home"]);
    expect(screen.queryByRole("region", { name: "Office and home, shared" })).toBeNull();
  });

  it("keeps a shared protocol from before in its own section, and it can be moved to one place", async () => {
    mockApi([running("m", "Older", "mixed")]);
    show(`/patients/${PID}`);
    const shared = within(await screen.findByRole("region", { name: "Office and home, shared" }));
    expect(shared.getByRole("link", { name: /Start session/ })).toBeInTheDocument();
    await userEvent.selectOptions(shared.getByRole("combobox"), "At home");
    expect(sent).toEqual([{ path: "/v1/assignments/m", body: { setting: "home" } }]);
    expect(screen.getByText("No office protocol yet.")).toBeInTheDocument();
  });

  it("assigning from the Home section starts with At home chosen, and reminds from the third on", async () => {
    mockApi([running("c", "One", "home"), running("d", "Two", "home")]);
    show(`/patients/${PID}`);
    await userEvent.click(await screen.findByRole("link", { name: "Assign for home" }));
    await userEvent.click(await screen.findByRole("button", { name: "Use this template: Attention" }));
    expect(await screen.findByRole("radio", { name: "At home" })).toBeChecked();
    expect(screen.getByText(/already has 2 protocols running at home/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "In the office" }));
    expect(screen.queryByText(/already has 2 protocols/)).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Both" }));
    await userEvent.click(screen.getByRole("button", { name: /^Assign to/ }));
    expect(sent.at(-1)).toMatchObject({ path: `/v1/patients/${PID}/assignment`, body: { template_id: "t1", setting: "mixed" } });
  });

  it("says so when the same template already runs there", async () => {
    mockApi([], "already_assigned");
    show(`/patients/${PID}/assign?place=home&template=t1`);
    await userEvent.click(await screen.findByRole("button", { name: /^Assign to/ }));
    expect(await screen.findByText(/already has this template running there/)).toBeInTheDocument();
  });
});

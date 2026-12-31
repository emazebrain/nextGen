/** Editing a protocol patients already have: the warning lists them, and saves only what it showed (ADR 0066). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router";
import { makeQueryClient, routes } from "../src/App.tsx";
import { PrefsProvider } from "../src/i18n/index.tsx";

const game = { step_type: "game", game_id: "catch-me-if-you-can", session_mode: "timed", duration_s: 180, lives: null, difficulty_start: 2, hemisphere: "left", timer_position: "right", practice: "auto", trial_window_ms: null, game_params: {}, progression: null, monochrome: false };
const template = { id: "t1", name: "Attention", description: null, weeks: 4, sessions_per_week: 2, setting: "clinic", visibility: "clinic", version: 1, owner_name: "Yael Bar", can_edit: true, clinic_id: "c1", organization_id: "o1", games: ["catch-me-if-you-can"], items: [{ kind: "game", game_id: "catch-me-if-you-can" }], steps: [{ ...game, id: "x", ordinal: 1 }] };
const has = (id: string, patient: string, name: string, extra = {}) => ({ assignment_id: id, patient_id: patient, given_name: name, family_name: "Synthetic", setting: "clinic", status: "active", session_open: false, differs: false, therapists: [], ...extra });

let puts: Record<string, unknown>[] = [];
let reaches: unknown[] = [];
let answers: Array<[number, unknown]> = [];
function mockApi() {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const p = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost").pathname;
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (init?.method === "PUT") {
      puts.push(JSON.parse(String(init.body)));
      const [status, body] = answers.shift() ?? [200, { template }];
      return ok(body, status);
    }
    if (p === "/v1/me") return ok({ user: { id: "u1", email: "yael@synthetic.test", name: "Yael Bar" }, memberships: [{ clinic_id: "c1", organization_id: "o1", role: "therapist", clinic_name: "Synthetic Clinic" }], is_platform_admin: false });
    if (p === "/v1/templates/t1/reach") return ok({ reach: reaches.length > 1 ? reaches.shift() : reaches[0] });
    if (p === "/v1/templates/t1") return ok({ template });
    if (p === "/v1/templates") return ok({ templates: [template] });
    return ok({ error: "not_found" }, 404);
  });
}
function open(at = "/protocols/t1/edit") {
  const router = createMemoryRouter(routes, { initialEntries: [at] });
  render(
    <PrefsProvider initialLocale="en">
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </PrefsProvider>,
  );
  return router;
}
async function save(at?: string) {
  const router = open(at);
  await userEvent.click(await screen.findByRole("button", { name: "Save template" }));
  return router;
}

describe("editing a protocol patients already have", () => {
  beforeEach(() => { puts = []; answers = []; mockApi(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("lists every patient, saves nothing on cancel, and saves for all of them", async () => {
    reaches = [{ protocols: [has("a1", "p1", "Noa"), has("a2", "p1", "Noa", { setting: "home" }), has("a3", "p2", "Adam", { differs: true, session_open: true })], others: 2 }];
    await save();
    const dialog = within(await screen.findByRole("dialog", { name: "This edit changes the protocol of 2 patients" }));
    const rows = within(dialog.getByRole("list", { name: "Patients whose protocol will change" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["Noa SyntheticOffice", "Noa SyntheticHome", "Adam SyntheticOfficeAdjusted for this patient, or an earlier version. It will be replaced.A session is under way. It finishes on the current version."]);
    expect(dialog.getByText("2 protocols of patients you don't treat stay as they are.")).toBeInTheDocument();
    expect(dialog.queryByRole("checkbox")).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(puts).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Save template" }));
    await userEvent.click(await screen.findByRole("button", { name: "Save for all 2 patients" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.reach).toEqual(["a1", "a2", "a3"]);
  });

  it("shows the list again when it changed before saving", async () => {
    reaches = [{ protocols: [has("a1", "p1", "Noa")], others: 0 }, { protocols: [has("a1", "p1", "Noa"), has("a4", "p3", "Lia")], others: 0 }];
    answers = [[409, { error: "reach_changed" }]];
    await save();
    await userEvent.click(await screen.findByRole("button", { name: "Save for 1 patient" }));
    expect(await screen.findByText(/The list of patients changed/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save for all 2 patients" }));
    await waitFor(() => expect(puts.map((p) => p.reach)).toEqual([["a1"], ["a1", "a4"]]));
  });

  it("saves at once when no patient has it", async () => {
    reaches = [{ protocols: [], others: 0 }];
    await save();
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.reach).toEqual([]);
  });

  it("opened from a patient, saving goes back to that patient", async () => {
    reaches = [{ protocols: [has("a1", "p1", "Noa")], others: 0 }];
    const router = await save("/protocols/t1/edit?patient=p1");
    await userEvent.click(await screen.findByRole("button", { name: "Save for 1 patient" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/patients/p1"));
    expect(puts).toHaveLength(1);
  });

  it("opened from a patient, cancelling goes back to that patient and saves nothing", async () => {
    const router = open("/protocols/t1/edit?patient=p1");
    await userEvent.click(await screen.findByRole("link", { name: "Cancel" }));
    expect(router.state.location.pathname).toBe("/patients/p1");
    expect(puts).toEqual([]);
  });

  it("opened from Protocols, both go back to Protocols", async () => {
    reaches = [{ protocols: [], others: 0 }];
    const saved = await save();
    await waitFor(() => expect(saved.state.location.pathname).toBe("/protocols"));
    cleanup();
    const router = open();
    await userEvent.click(await screen.findByRole("link", { name: "Cancel" }));
    expect(router.state.location.pathname).toBe("/protocols");
  });
});

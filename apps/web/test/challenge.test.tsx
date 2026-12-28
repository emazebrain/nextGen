/** Challenge Games screens (ADR 0047), on the demo's in-memory answers: platform admins only, synthetic data only. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router";
import { STARTING_RULES } from "@emb/challenge";
import type { RideRecord } from "@emb/game-rider-on-a-storm/report";
import { makeQueryClient, routes } from "../src/App.tsx";
import type { ChallengeSet, ClinicalRules, SubjectRules } from "../src/api/challenge.ts";
import type { EyeSummary } from "../src/challenge/eye/analysis.ts";
import { PrefsProvider } from "../src/i18n/index.tsx";

const RIDER = "rider-on-a-storm";
const body = (s: keyof typeof STARTING_RULES) => STARTING_RULES[s] as unknown as Record<string, unknown>;
const subject = (s: SubjectRules["subject"], over: Partial<SubjectRules> = {}): SubjectRules => ({ subject: s, current: { body: body(s), version: null }, draft: null, ...over });
const rules = (over: Partial<ClinicalRules> = {}, rider: Partial<SubjectRules> = {}): ClinicalRules => ({
  subjects: [subject("set"), subject("results"), subject(RIDER, rider)], lead: null, can_approve: false,
  admins: [{ id: "u1", name: "Ada Admin", me: true }, { id: "u2", name: "Omri Lead", me: false }], price_cents: 200, ...over,
});
const obstacle = (part: "left" | "right" | "straight", outcome: "avoided" | "hit", sprint: number): RideRecord["obstacles"][number] => ({ type: "meteor", side: "left", part, sprint, outcome, reaction_ms: 500, in_the_way: true, kph: 20, at_s: 10 });
const ride = (over: Partial<RideRecord> = {}): RideRecord => ({
  v: 1, tokens: [{ part: "left", side: "left", sprint: 0, in_reach: 40, collected: 30 }], helpers: [], speed: [], packs: { collected: 1, used: 1, stolen: 0 }, narrow: [], tokens_total: 87, top_kph: 45, calm: false, input: "touch", interruptions: 0, line: { x: [0, 1.28], line: [1.28, 1.28] },
  obstacles: [obstacle("left", "avoided", 0), obstacle("left", "hit", 1), obstacle("right", "avoided", 1), obstacle("straight", "avoided", 2)],
  sprints: [{ n: 1, object: "rocket.red", distractors: ["satellite.gold"], objects: [5, 1, 2, 1], decoys: [2, 2, 1, 2], correct: 9, options: [8, 9, 10, 15], answer: 9, answer_ms: 4200 }, { n: 2, object: "satellite.gold", distractors: ["satellite.purple"], objects: [2, 5, 2, 1], decoys: [1, 1, 2, 2], correct: 10, options: [9, 10, 11, 4], answer: null, answer_ms: null }],
  ...over,
});
const looks = (looked: number) => ({ shown: 32, not_measured: 4, looked, by_chance: 5, time_ms: 420 });
const eyes: EyeSummary = { v: 1, status: "measured", reason: null, pictures_per_s: 14.2, face: 0.97, facing: 0.93, dot_error: 0.04, left: looks(20), right: looks(17), parts: null };
const set = (id: string, at: string, over: Partial<ChallengeSet> & { ride?: RideRecord; eye?: EyeSummary | null } = {}): ChallengeSet => {
  const { ride: r, eye, ...rest } = over;
  return {
    id, demo_patient: 1, mine: true, started_by_name: "Ada Admin", started_at: at, finished_at: at, games: [RIDER], rules: { [RIDER]: { version: 1, body: body(RIDER) } }, is_draft: false, price_cents: 200,
    results: [{ id: `r-${id}`, game_id: RIDER, game_version: "1.0.0", status: "completed", recorded_at: at, metrics: { ride: r ?? ride() }, eye: eye ?? null }], ...rest,
  };
};

const calls: Array<{ method: string; path: string; body: any }> = [];
function serve(answers: Record<string, unknown>, admin = true) {
  calls.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input instanceof Request ? input.url : input), "http://localhost").pathname, method = init?.method ?? "GET";
    calls.push({ method, path, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (path === "/v1/me") return json({ user: { id: "u1", email: "ada@synthetic.test", name: "Ada Admin" }, memberships: [{ clinic_id: null, organization_id: "o", role: admin ? "platform_admin" : "therapist", clinic_name: null }], is_platform_admin: admin, user_status: "active" });
    const a = answers[`${method} ${path.replace("/v1/admin/challenge", "")}`];
    return a === undefined ? json(method === "GET" ? { error: "not_found" } : { ok: true }, method === "GET" ? 404 : 200) : json(a);
  });
}
function at(path: string) {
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
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("who sees Challenge Games", () => {
  it("a therapist finds no menu item, and the pages refuse", async () => {
    serve({}, false);
    at("/admin/challenge");
    expect(await screen.findByRole("heading", { name: "Platform admins only" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Challenge Games" })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith("/v1/admin/"))).toBe(false);
  });
});

describe("starting a ride", () => {
  it("is off the camera unless someone turns it on, says the settings aren't approved, and starts a set", async () => {
    serve({ "GET /rules": rules(), "GET /sets": { sets: [] } });
    const router = at("/admin/challenge");
    expect(await screen.findByText("Not approved yet")).toBeInTheDocument();
    expect(screen.getByText("4:45 minutes")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Measure eye movement/ })).not.toBeChecked();
    // No draft was saved, so there is nothing to try.
    expect(screen.queryByRole("checkbox", { name: /draft/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Invented patient" }), "3");
    await userEvent.click(screen.getByRole("button", { name: "Start the ride" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/admin\/challenge\/play\//));
    expect(router.state.location.search).toBe("");
    const sent = calls.find((c) => c.method === "POST")!;
    expect(sent.body).toEqual({ id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7/), demo_patient: 3, use_draft: false });
  });
});

describe("clinical rules", () => {
  it("nobody can choose themselves as the approver", async () => {
    serve({ "GET /rules": rules(), "GET /rules/history": { versions: [] } });
    at("/admin/challenge/rules");
    const who = await screen.findByRole("combobox", { name: "System admin" });
    expect(within(who).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a person", "Omri Lead"]);
    await userEvent.selectOptions(who, "u2");
    await userEvent.click(screen.getByRole("button", { name: "Make approver" }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith("/approver"))?.body).toEqual({ user_id: "u2" }));
  });

  const lead = { user_id: "u2", name: "Omri Lead", appointed_at: "2026-12-26T10:00:00Z" };
  it("the approver can be replaced by someone else", async () => {
    serve({ "GET /rules": rules({ lead, admins: [...rules().admins, { id: "u3", name: "Dana Third", me: false }] }), "GET /rules/history": { versions: [] } });
    at("/admin/challenge/rules");
    const who = await screen.findByRole("combobox", { name: "New approver" });
    expect(within(who).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a person", "Dana Third"]);
  });
  it("with nobody else to choose, the page says how to add someone", async () => {
    serve({ "GET /rules": rules({ lead }), "GET /rules/history": { versions: [] } });
    at("/admin/challenge/rules");
    expect(await screen.findByText(/There is nobody else yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New user" })).toHaveAttribute("href", "/admin/users/new");
  });

  it("shows right away that the sprints no longer fit, and won't save that", async () => {
    serve({ "GET /rules": rules() });
    at("/admin/challenge/rules/rider-on-a-storm");
    expect(await screen.findByText("Everything fits")).toBeInTheDocument();
    const free = screen.getByRole("spinbutton", { name: /Ride without counting/ });
    await userEvent.clear(free);
    expect(screen.getByText("Enter a number from 0 to 600.")).toBeInTheDocument();
    await userEvent.type(free, "60");
    expect(screen.getByText(/Only 3 full sprints fit/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    // 0 is allowed, with a word on what it costs.
    await userEvent.clear(free);
    await userEvent.type(free, "0");
    expect(screen.getByText(/There is room for 44/)).toBeInTheDocument();
    const obstacles = screen.getByRole("spinbutton", { name: /Obstacles in the ride/ });
    await userEvent.clear(obstacles);
    await userEvent.type(obstacles, "44");
    expect(screen.getByText(/the two can't be compared/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body.body.free_ride_s).toBe(0));
  });

  it("fills in what an older draft lacks, and shows what no longer fits", async () => {
    const { line_s: _l, line_cross_s: _c, obstacles_n: _o, warn_s: _w, ...old } = body(RIDER);
    serve({ "GET /rules": rules({}, { draft: { body: { ...old, game_s: 240 }, updated_at: "2026-12-26 12:00:00.123456+00", updated_by: "Ada Admin" } }) });
    at("/admin/challenge/rules/rider-on-a-storm");
    expect(await screen.findByRole("spinbutton", { name: /Obstacles in the ride/ })).toHaveValue(48);
    expect(screen.getByText(/Only 3 full sprints fit/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("only the approver gets the Approve button, and has to say why", async () => {
    const draft = { body: { ...body(RIDER), speed_max: 50 }, updated_at: "2026-12-26 12:00:00.123456+00", updated_by: "Ada Admin" };
    const lead = { user_id: "u2", name: "Omri Lead", appointed_at: "2026-12-26T10:00:00Z" };
    serve({ "GET /rules": rules({ lead }, { draft }) });
    at("/admin/challenge/rules/rider-on-a-storm");
    expect(await screen.findByText(/waits for Omri Lead to approve/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();

    serve({ "GET /rules": rules({ lead, can_approve: true }, { draft }), [`POST /rules/${RIDER}/approve`]: { version: 1 } });
    cleanup();
    at("/admin/challenge/rules/rider-on-a-storm");
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(within(dialog).getByText("Write a short reason.")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByRole("textbox"), "Slower top speed");
    await userEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith("/approve"))?.body).toEqual({ why: "Slower top speed", draft_updated_at: draft.updated_at }));
  });
});

describe("results", () => {
  const cell = (row: RegExp | string) => within(screen.getByRole("row", { name: row })).getAllByRole("cell").map((c) => c.textContent);
  const show = (now: ChallengeSet, all: ChallengeSet[]) => {
    serve({ [`GET /sets/${now.id}`]: { set: now, current_results_rules: STARTING_RULES.results }, "GET /sets": { sets: [now, ...all] } });
    at(`/admin/challenge/sets/${now.id}`);
  };

  it("shows this ride beside the one before it with the same settings", async () => {
    const other = { [RIDER]: { version: 2, body: { ...body(RIDER), speed_max: 50 } } };
    show(set("now", "2026-12-26T10:00:00Z"), [
      set("old", "2026-09-01T10:00:00Z", { ride: ride({ tokens_total: 60 }) }),
      set("newer-other-settings", "2026-12-01T10:00:00Z", { rules: other, ride: ride({ tokens_total: 1 }) }),
      set("other-patient", "2026-12-02T10:00:00Z", { demo_patient: 2, ride: ride({ tokens_total: 2 }) }),
      set("mouse", "2026-12-04T10:00:00Z", { ride: ride({ input: "mouse", tokens_total: 4 }) }),
      set("calm", "2026-12-03T10:00:00Z", { ride: ride({ calm: true, tokens_total: 3 }) }),
    ]);
    expect(await screen.findByText(/Compared with the ride before it/)).toBeInTheDocument();
    expect(cell(/^Tokens collected/)).toEqual(["87", "60"]);
    expect(cell(/^Avoided in left turns/)[0]).toBe("50% · 1 of 2");
    expect(screen.getByText("Steered by finger")).toBeInTheDocument();
    expect(cell(/^Average distance from the line/)).toEqual(["5%", "5%"]);
    expect(cell(/^Typical time to steer away/)[0]).toBe("500 ms");
    // Four reactions say nothing about how much they vary.
    expect(cell(/^Clear reactions/)[0]).toBe("4 of 4");
    expect(cell(/^How much the time varied/)[0]).toBe("Too few to tell");
    expect(cell(/^Correct counts/)[0]).toBe("1 of 2");
    expect(screen.getByRole("row", { name: /gold satellites 10 No answer/ })).toBeInTheDocument();
    // The camera was off: not a word about eyes.
    expect(screen.queryByText("Eye movement")).not.toBeInTheDocument();
  });

  it("shows eye movement as experimental, with what is chance", async () => {
    show(set("now", "2026-12-26T10:00:00Z", { eye: eyes }), []);
    expect(await screen.findByText("Experimental")).toBeInTheDocument();
    expect(cell(/^Eyes went towards the object, left side/)).toEqual(["20 of 28"]);
    expect(cell(/^Eyes went the other way, object on the left side/)).toEqual(["5 of 28"]);
    expect(cell(/^Objects that could not be measured, right side/)).toEqual(["4"]);
    expect(screen.getByText(/Do not use these numbers for decisions/)).toBeInTheDocument();
  });

  it("says 'could not measure' when the camera lost the face, never that the patient did not look", async () => {
    show(set("now", "2026-12-26T10:00:00Z", { eye: { ...eyes, status: "not_measured", reason: "face_lost", facing: null, left: null, right: null, face: 0.1 } }), []);
    expect(await screen.findByText("The camera did not see the face for most of the ride.")).toBeInTheDocument();
    expect(cell(/^Time facing the screen/)).toEqual(["Could not measure"]);
    expect(screen.queryByText(/Eyes went towards/)).not.toBeInTheDocument();
  });
});

/** Challenge Games screens (ADR 0047), on the demo's in-memory answers: platform admins only, synthetic data only. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router";
import { CHALLENGE_GAMES, STARTING_RULES, withAllGames, type SetRules } from "@emb/challenge";
import { gameOrder } from "@emb/game-rock-or-rocket/order";
import type { CrowdedRecord } from "@emb/game-crowded-sky/report";
import { fits, gamePlan as gamePlanCrowded, placesOf, sharesShape, THINGS } from "@emb/game-crowded-sky/sky";
import { gamePlan as gamePlanOnTime } from "@emb/game-right-on-time/course";
import type { OnTimeRecord } from "@emb/game-right-on-time/report";
import { gamePlan as gamePlanStar, placesOf as placesOfStar } from "@emb/game-star-route/charts";
import type { StarRecord } from "@emb/game-star-route/report";
import { gamePlan } from "@emb/game-switch-station/order";
import type { SwitchRecord } from "@emb/game-switch-station/report";
import type { SignalRecord } from "@emb/game-signal-keeper/report";
import type { ObjectRecord, RockRecord } from "@emb/game-rock-or-rocket/report";
import { DEFAULT_SETTINGS } from "@emb/game-rock-or-rocket/settings";
import type { RideRecord } from "@emb/game-rider-on-a-storm/report";
import { LIMITS as RIDER_LIMITS } from "@emb/game-rider-on-a-storm/settings";
import { LIMITS as ROCK_LIMITS } from "@emb/game-rock-or-rocket/settings";
import { LIMITS as SIGNAL_LIMITS } from "@emb/game-signal-keeper/settings";
import { LIMITS as SWITCH_LIMITS } from "@emb/game-switch-station/settings";
import { LIMITS as CROWDED_LIMITS } from "@emb/game-crowded-sky/settings";
import { LIMITS as ONTIME_LIMITS } from "@emb/game-right-on-time/settings";
import { LIMITS as STAR_LIMITS } from "@emb/game-star-route/settings";
import { makeQueryClient, routes } from "../src/App.tsx";
import type { ChallengeSet, ClinicalRules, SubjectRules } from "../src/api/challenge.ts";
import { deviceKind, type About } from "../src/challenge/about.ts";
import type { EyeSummary } from "../src/challenge/eye/analysis.ts";
import { traceOf, type Trace } from "../src/challenge/eye/trace.ts";
import { PrefsProvider } from "../src/i18n/index.tsx";

const RIDER = "rider-on-a-storm", ROCK = "rock-or-rocket", SIGNAL = "signal-keeper", SWITCH = "switch-station", CROWDED = "crowded-sky", ONTIME = "right-on-time", STAR = "star-route";
const body = (s: keyof typeof STARTING_RULES) => STARTING_RULES[s] as unknown as Record<string, unknown>;
const subject = (s: SubjectRules["subject"], over: Partial<SubjectRules> = {}): SubjectRules => ({ subject: s, current: { body: body(s), version: null }, draft: null, ...over });
const rules = (over: Partial<ClinicalRules> = {}, rider: Partial<SubjectRules> = {}): ClinicalRules => ({
  subjects: [subject("set"), subject("results"), subject(RIDER, rider), subject(ROCK), subject(SIGNAL), subject(SWITCH), subject(CROWDED), subject(ONTIME), subject(STAR)], lead: null, can_approve: false,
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
    // Once in the set, and once among the games that can be tried alone.
    expect(screen.getAllByText("4:45 minutes")).toHaveLength(2);
    expect(screen.getByRole("checkbox", { name: /Measure eye movement/ })).not.toBeChecked();
    // No draft was saved, so there is nothing to try.
    expect(screen.queryByRole("checkbox", { name: /draft/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Invented patient" }), "3");
    await userEvent.click(screen.getByRole("button", { name: "Start playing" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/admin\/challenge\/play\//));
    expect(router.state.location.search).toBe("");
    const sent = calls.find((c) => c.method === "POST")!;
    expect(sent.body).toEqual({ id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7/), demo_patient: 3, use_draft: false });
  });

  it("tries any game alone, with no draft, and asks for the hand and the experience only when that game needs them", async () => {
    serve({ "GET /rules": rules(), "GET /sets": { sets: [] } });
    const router = at("/admin/challenge");
    expect(await screen.findAllByRole("button", { name: /^Try this game: / })).toHaveLength(CHALLENGE_GAMES.length);
    await userEvent.click(screen.getByRole("checkbox", { name: /Measure eye movement/ }));
    // Rock or Rocket and Switch Station: all that matters is near the middle.
    expect(screen.getAllByText("Camera: only facing the screen")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Try this game: Star Route" }));
    expect(screen.getAllByText("Choose one before the start.")).toHaveLength(2);
    expect(screen.getByRole("combobox", { name: /Hand used/ })).toHaveFocus();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Hand used/ }), "left");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Video game experience/ }), "never");
    await userEvent.click(screen.getByRole("button", { name: "Try this game: Star Route" }));
    await waitFor(() => expect(router.state.location.search).toBe("?eyes=1&hand=left&games=never"));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ id: expect.any(String), demo_patient: 1, use_draft: false, only_game: STAR });
  });
  it("starts Rider on a Storm alone without asking about the player", async () => {
    serve({ "GET /rules": rules(), "GET /sets": { sets: [] } });
    const router = at("/admin/challenge");
    await userEvent.click(await screen.findByRole("button", { name: "Try this game: Rider on a Storm" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/play\//));
    expect(calls.find((c) => c.method === "POST")!.body.only_game).toBe(RIDER);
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
  }, 20_000); // The biggest form, typed into key by key: slow on a busy machine.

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
    expect(await screen.findByText("The camera did not see the face for most of the game.")).toBeInTheDocument();
    expect(cell(/^Time facing the screen/)).toEqual(["Could not measure"]);
    expect(screen.queryByText(/Eyes went towards/)).not.toBeInTheDocument();
  });
});

describe("Rock or Rocket", () => {
  /** A made-up game: every rock pressed after `ms`, the first `rockets` rockets pressed, the first `missed` rocks not. */
  const rock = (ms: number, rockets: number, missed: number, over: Partial<RockRecord> = {}): RockRecord => {
    let k = 0, m = 0;
    const objects = gameOrder(DEFAULT_SETTINGS).map((o): ObjectRecord => {
      const press = o.block === 0 ? true : o.kind === "rocket" ? k++ < rockets : m++ >= missed;
      return { kind: o.kind, place: o.place, block: o.block, due: o.due, drawn: o.due + 8, hidden: o.due + 900, presses: press ? [ms] : [] };
    });
    return { v: 1, objects, practice: { tries: 2, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 1000, slow: 20, longest_ms: 40 }, ...over };
  };
  const about: About = { hand: "right", experience: "often", device: "ipad" };
  const game = (id: string, at: string, r: RockRecord, over: { about?: About; games?: string[]; rules?: Record<string, unknown> } = {}): ChallengeSet => {
    const base = set(id, at);
    return {
      ...base, games: over.games ?? [ROCK], rules: { ...base.rules, [ROCK]: { version: null, body: { ...body(ROCK), ...over.rules } } },
      results: [...(over.games?.includes(RIDER) ? base.results : []), { id: `k-${id}`, game_id: ROCK, game_version: "1.0.0", status: "completed", recorded_at: at, metrics: { rock: r, about: over.about ?? about }, eye: null }],
    };
  };
  const cell = (row: RegExp) => within(screen.getByRole("row", { name: row })).getAllByRole("cell").map((c) => c.textContent);
  const show = (now: ChallengeSet, all: ChallengeSet[] = []) => {
    serve({ [`GET /sets/${now.id}`]: { set: now, current_results_rules: STARTING_RULES.results }, "GET /sets": { sets: [now, ...all] } });
    at(`/admin/challenge/sets/${now.id}`);
  };

  it("is outside the set until someone adds it, also when the list was approved before it existed", async () => {
    const older = { games: [{ id: RIDER, included: true }], repeat_warning_months: 3 };
    const r = rules();
    r.subjects[0] = subject("set", { current: { body: older, version: 1 } });
    serve({ "GET /rules": r, "GET /rules/history": { versions: [] } });
    at("/admin/challenge/rules");
    expect(await screen.findByRole("checkbox", { name: "Rider on a Storm" })).toBeChecked();
    const box = screen.getByRole("checkbox", { name: "Rock or Rocket" });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/1 game × \$2.00 = \$2.00/)).toBeInTheDocument();
    await userEvent.click(box);
    expect(screen.getByText(/2 games × \$2.00 = \$4.00/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Save draft" })[0]!);
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body.body.games).toEqual([{ id: RIDER, included: true }, { id: ROCK, included: true }, { id: SIGNAL, included: false }, { id: SWITCH, included: false }, { id: CROWDED, included: false }, { id: ONTIME, included: false }, { id: STAR, included: false }]));
    expect(withAllGames(older as SetRules).games).toHaveLength(CHALLENGE_GAMES.length);
  });

  it("asks for the hand and the experience before the start", async () => {
    const r = rules();
    r.subjects[0] = subject("set", { current: { body: { games: [{ id: ROCK, included: true }], repeat_warning_months: 3 }, version: 1 } });
    serve({ "GET /rules": r, "GET /sets": { sets: [] } });
    const router = at("/admin/challenge");
    await userEvent.click(await screen.findByRole("checkbox", { name: /Measure eye movement/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start playing" }));
    expect(screen.getAllByText("Choose one before the start.")).toHaveLength(2);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Hand used/ }), "left");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Video game experience/ }), "never");
    await userEvent.click(screen.getByRole("button", { name: "Start playing" }));
    await waitFor(() => expect(router.state.location.search).toBe("?eyes=1&hand=left&games=never"));
  });

  it("shows how much of the time the player faced the screen, and says that nothing else is measured", async () => {
    const now = game("now", "2026-12-28T10:00:00Z", rock(420, 11, 6));
    now.results[0]!.eye = { ...eyes, left: null, right: null };
    show(now);
    expect(await screen.findByRole("heading", { name: /Eye movement/ })).toBeInTheDocument();
    expect(cell(/^Time facing the screen/)).toEqual(["93%"]);
    expect(screen.getByText(/only how much of the time the player faced the screen, not where the eyes went/)).toBeInTheDocument();
    expect(screen.queryByText(/Eyes went towards/)).not.toBeInTheDocument();
    expect(screen.getByText(/Do not use these numbers for decisions/)).toBeInTheDocument();
  });

  it("shows how long the game gets while typing, and refuses more than 4 minutes or too few rockets", async () => {
    serve({ "GET /rules": rules() });
    at("/admin/challenge/rules/rock-or-rocket");
    expect(await screen.findByText("3:52 minutes in all")).toBeInTheDocument();
    expect(screen.getByText("144 rocks and 32 rockets count. 18% are rockets.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /mix B/ }));
    expect(screen.getByText("128 rocks and 48 rockets count. 27% are rockets.")).toBeInTheDocument();
    expect(screen.getByText("1 to 6 rocks between two rockets.")).toBeInTheDocument();
    const row = screen.getByRole("spinbutton", { name: /Most rockets in a row/ });
    await userEvent.clear(row);
    await userEvent.type(row, "3");
    expect(screen.getByText("Rockets come alone or up to 3 in a row, with 2 to 8 rocks before the next ones.")).toBeInTheDocument();
    const every = screen.getByRole("spinbutton", { name: /Average time between objects/ });
    await userEvent.clear(every);
    await userEvent.type(every, "1.5");
    expect(screen.getByText(/seconds past 4 minutes/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    await userEvent.clear(every);
    await userEvent.type(every, "1.25");
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body.body).toEqual({ ...DEFAULT_SETTINGS, rocks_q: 8, rockets_q: 3, rockets_row: 3 }));
  });

  it("shows the counts beside an earlier game played the same way, and what chance alone can do", async () => {
    show(game("now", "2026-12-28T10:00:00Z", rock(420, 11, 6)), [game("old", "2026-09-01T10:00:00Z", rock(450, 9, 9))]);
    expect(await screen.findByText(/Compared with the game before it/)).toBeInTheDocument();
    expect(cell(/^Rockets pressed 11/)).toEqual(["11 of 32", "9 of 32"]);
    expect(cell(/^Rocks missed 6/)).toEqual(["6 of 144", "9 of 144"]);
    expect(cell(/^Typical press time 420/)).toEqual(["420 ms", "450 ms"]);
    expect(cell(/^Practice/)[0]).toBe("Passed after 2 tries");
    expect(screen.getByText(/a difference of up to 7 rockets/)).toBeInTheDocument();
    expect(screen.getByText("Right hand")).toBeInTheDocument();
    // One game: nothing to put side by side.
    expect(screen.queryByText("Measured in more than one game")).not.toBeInTheDocument();
  });

  it("says why two games can't be compared", async () => {
    show(game("now", "2026-12-28T10:00:00Z", rock(420, 11, 6, { interruptions: 1 })), [game("old", "2026-09-01T10:00:00Z", rock(450, 9, 9, { input: "keyboard" }), { about: { ...about, device: "windows", hand: "left" }, rules: { rocks_q: 8, rockets_q: 3 } })]);
    expect(await screen.findByText(/Not comparable with the game before it/)).toBeInTheDocument();
    for (const why of [/settings were different/, /different kind of device/, /way of pressing/, /different hand/, /interrupted by a pause/]) expect(screen.getByText(why)).toBeInTheDocument();
    expect(cell(/^Rockets pressed 11/)).toEqual(["11 of 32"]);
  });

  it("says when there is no room to improve", async () => {
    show(game("now", "2026-12-28T10:00:00Z", rock(420, 2, 0)));
    expect(await screen.findByText(/leaves no room to show improvement/)).toBeInTheDocument();
  });

  it("puts what both games measure side by side, and never adds it up", async () => {
    show(game("now", "2026-12-28T10:00:00Z", rock(420, 11, 6), { games: [RIDER, ROCK] }));
    const table = await screen.findByRole("table", { name: "Measured in more than one game" });
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent(/Typical reaction time.*500 ms.*420 ms/);
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent(/Too few to tell/);
    expect(screen.getByText(/never added into one score/)).toBeInTheDocument();
  });

  it("tells kinds of devices apart, and an iPad from a Mac", () => {
    expect(deviceKind({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 })).toBe("ipad");
    expect(deviceKind({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 })).toBe("mac");
    expect(deviceKind({ userAgent: "Mozilla/5.0 (Linux; Android 14; SM-X710)", maxTouchPoints: 5 })).toBe("android_tablet");
  });
});

describe("Signal Keeper", () => {
  /** A made-up game from a line such as "3+ 4+ 5- 5-": the length of each route and whether it was right. */
  const signal = (line: string, over: Partial<SignalRecord> = {}): SignalRecord => ({
    v: 1,
    tries: line.split(" ").map((x) => ({ route: Array.from({ length: Number(x[0]) }, (_, i) => i), lit: [], asked: 0, taps: [], strays: 0, answer: x[1] === "+" ? "right" : x[1] === "*" ? "wrong_star" : "wrong_order" })),
    practice: { tries: 1, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 1000, slow: 0, longest_ms: 17 }, ...over,
  });
  const game = (id: string, at: string, r: SignalRecord): ChallengeSet => {
    const base = set(id, at);
    return { ...base, games: [SIGNAL], rules: { ...base.rules, [SIGNAL]: { version: 1, body: { ...STARTING_RULES[SIGNAL] } } }, results: [{ id: `k-${id}`, game_id: SIGNAL, game_version: "1.0.0", status: "completed", recorded_at: at, metrics: { signal: r, about: { hand: "right", experience: "often", device: "ipad" } }, eye: null }] };
  };
  const show = (now: ChallengeSet, all: ChallengeSet[] = []) => {
    serve({ [`GET /sets/${now.id}`]: { set: now, current_results_rules: STARTING_RULES.results }, "GET /sets": { sets: [now, ...all] } });
    at(`/admin/challenge/sets/${now.id}`);
  };
  const cell = (row: RegExp) => within(screen.getByRole("row", { name: row })).getAllByRole("cell").map((c) => c.textContent);
  const LAST = "3+ 4+ 5+ 6- 6- 5- 5+ 6- 6* 5+ 6- 6- 5- 5+";

  it("shows the length that is right half of the time beside the earlier game, with every length played", async () => {
    show(game("now", "2026-12-28T10:00:00Z", signal(LAST)), [game("old", "2026-09-01T10:00:00Z", signal("3+ 4+ 5- 5- 4+ 5- 5- 4+ 5- 5* 4+ 5- 5- 4+"))]);
    expect(await screen.findByText(/A change of 1 star between visits can be normal/)).toBeInTheDocument();
    expect(cell(/^Length right half of the time/)).toEqual(["5.2 stars", "4.5 stars"]);
    expect(cell(/^Longest route right/)).toEqual(["5 stars", "4 stars"]);
    expect(cell(/^Tries right/)).toEqual(["6 of 14", "6 of 14"]);
    expect(cell(/^A star that was not/)).toEqual(["1", "1"]);
    expect(cell(/^6 stars/)).toEqual(["0 of 6", "–"]);
  });
  it("shows no length with too few tries", async () => {
    show(game("now", "2026-12-28T10:00:00Z", signal("3+ 4+ 5-")));
    expect(await screen.findByText(/Only 3 tries were finished/)).toBeInTheDocument();
    expect(cell(/^Length right half/)).toEqual(["Too few to tell"]);
  });
  it("says how many tries fit, and refuses more than fit", async () => {
    serve({ "GET /rules": rules() });
    at("/admin/challenge/rules/signal-keeper");
    expect(await screen.findByText("14 tries, at most 4:00 minutes")).toBeInTheDocument();
    const lit = screen.getByRole("spinbutton", { name: /Each star is lit/ });
    await userEvent.clear(lit);
    await userEvent.type(lit, "1.5");
    expect(screen.getByText(/With 6 stars in a route only 12 tries fit in 4 minutes/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  });
});

describe("Switch Station", () => {
  /** A made-up game: the first `wrong` mixed boxes in the wrong bin, the next `none` without an answer. */
  const boxes = (ms: number, wrong: number, none: number): SwitchRecord => {
    let k = 0;
    return {
      v: 1,
      boxes: gamePlan(STARTING_RULES[SWITCH]).boxes.map((b) => {
        const at = b.part === 3 ? k++ : 99, answer = at < wrong ? (b.side === "left" ? "right" : "left") : at < wrong + none ? null : b.side;
        return { part: b.part, rule: b.rule, changed: b.changed, side: b.side, drawn: b.due, answer, ms: answer && ms, extra: 0 };
      }),
      practice: { tries: 1, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 1000, slow: 0, longest_ms: 17 },
    };
  };
  const show = (r: SwitchRecord) => {
    const base = set("now", "2026-12-28T10:00:00Z");
    const now: ChallengeSet = { ...base, games: [SWITCH], rules: { ...base.rules, [SWITCH]: { version: 1, body: { ...STARTING_RULES[SWITCH] } } }, results: [{ id: "k", game_id: SWITCH, game_version: "1.0.0", status: "completed", recorded_at: base.started_at, metrics: { switch: r, about: { hand: "right", experience: "often", device: "ipad" } }, eye: null }] };
    serve({ "GET /sets/now": { set: now, current_results_rules: STARTING_RULES.results }, "GET /sets": { sets: [now] } });
    at("/admin/challenge/sets/now");
  };
  const cell = (row: RegExp) => within(screen.getByRole("row", { name: row })).getAllByRole("cell").map((c) => c.textContent);

  it("shows right answers first, with their time", async () => {
    show(boxes(980, 6, 3));
    expect(await screen.findByRole("row", { name: /^Sorted right, mixed rules 51 of 60/ })).toBeInTheDocument();
    expect([cell(/^Typical time, mixed rules/), cell(/^Sorted right, one rule/), cell(/^Wrong bin/), cell(/^No answer in time/)]).toEqual([["980 ms"], ["24 of 24"], ["6"], ["3"]]);
  });
  it("shows no time when fewer than 80% are right", async () => {
    show(boxes(500, 20, 0));
    expect(await screen.findByText(/Quick guessing is not quick switching/)).toBeInTheDocument();
    expect([cell(/^Typical time, mixed rules/), cell(/^Typical time, left bin/), cell(/^Typical time, one rule/)]).toEqual([["Not shown"], ["Not shown"], ["500 ms"]]);
  });
  it("shows the length of the game, and asks for numbers that can be shared out", async () => {
    serve({ "GET /rules": rules() });
    at("/admin/challenge/rules/switch-station");
    expect(await screen.findByText("3:45 minutes in all")).toBeInTheDocument();
    expect(screen.getByText(/The rule changes 30 times/)).toBeInTheDocument();
    const mixed = screen.getByRole("spinbutton", { name: /Boxes with mixed rules/ });
    await userEvent.clear(mixed);
    await userEvent.type(mixed, "58");
    expect(screen.getByText(/divided by 4, so that both rules/)).toBeInTheDocument();
  });
});

describe("Crowded Sky", () => {
  const shown = { practice: { tries: 1, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 1000, slow: 0, longest_ms: 17 } } as const;
  /** A made-up game: `left` and `right` targets found in every sky, one wrong tap in each, and `good` right rounds. */
  const sky = (left: number, right: number, good: number): CrowdedRecord => {
    const p = gamePlanCrowded(STARTING_RULES[CROWDED]), counts = { left, right };
    return {
      v: 1,
      skies: p.skies.map((l) => {
        const items = placesOf(l, true), seen = { left: 0, right: 0 }; // physical-ok: counts of places on each side, not CSS
        const taps = items.flatMap(([kind, x], i) => (kind === l.target && seen[x < 500 ? "left" : "right"]++ < counts[x < 500 ? "left" : "right"] ? [i] : []));
        return { target: l.target, items, drawn: 1, taps: [...taps, items.findIndex((i) => sharesShape(i[0], l.target))].map((i, k): [number, number] => [500 * k + 500, i]) };
      }),
      rounds: p.rounds.map((r, i) => {
        const items = placesOf(r, true);
        return { rule: r.rule, changed: r.changed, ...(r.shape && { shape: r.shape }), side: r.side, items, drawn: 1, answer: items.findIndex(([k]) => (i < good ? fits(k, r.rule) : THINGS[k]!.pattern === "blank" && !fits(k, r.shape!))), ms: 1400, extra: 0 };
      }),
      ...shown,
    };
  };
  const show = (metrics: Record<string, object>) => {
    const base = set("now", "2026-12-28T10:00:00Z"), ids = Object.keys(metrics) as Array<typeof CROWDED | typeof SWITCH>;
    const now: ChallengeSet = { ...base, games: ids, rules: { ...base.rules, ...Object.fromEntries(ids.map((id) => [id, { version: 1, body: { ...STARTING_RULES[id] } }])) }, results: ids.map((id) => ({ id, game_id: id, game_version: "1.0.0", status: "completed", recorded_at: base.started_at, metrics: { ...metrics[id], about: { hand: "right", experience: "often", device: "ipad" } }, eye: null })) };
    serve({ "GET /sets/now": { set: now, current_results_rules: STARTING_RULES.results }, "GET /sets": { sets: [now] } });
    at("/admin/challenge/sets/now");
  };

  it("shows found targets beside wrong taps, and both sides", async () => {
    show({ [CROWDED]: { crowded: sky(6, 4, 27) } });
    expect(await screen.findByRole("row", { name: "Targets found 60 of 96" })).toBeInTheDocument();
    for (const name of ["Wrong taps 6", "Targets found, left side 36 of 48", "Targets found, right side 24 of 48", "Right, changing sign 27 of 30", /^Typical time, changing sign 1,?400.ms/, "Tapped a plain satellite 3"]) expect(screen.getByRole("row", { name })).toBeInTheDocument();
  });
  it("stands beside Switch Station where both measure changing rules", async () => {
    const boxes = gamePlan(STARTING_RULES[SWITCH]).boxes.map((b) => ({ part: b.part, rule: b.rule, changed: b.changed, side: b.side, drawn: 1, answer: b.side, ms: 900, extra: 0 }));
    show({ [CROWDED]: { crowded: sky(8, 8, 25) }, [SWITCH]: { switch: { v: 1, boxes, ...shown } } });
    expect(await screen.findByRole("row", { name: "Right when the rule keeps changing 25 of 30 60 of 60" })).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /^Typical reaction time/ })).not.toBeInTheDocument();
  });
  it("shows the length of the game, and refuses more targets than half", async () => {
    serve({ "GET /rules": rules() });
    at("/admin/challenge/rules/crowded-sky");
    expect(await screen.findByText("3:20 minutes in all")).toBeInTheDocument();
    expect(screen.getByText(/96 targets, 48 on each side/)).toBeInTheDocument();
    for (const [name, v] of [[/Satellites in a sky/, "32"], [/Targets in a sky/, "20"]] as const) {
      const box = screen.getByRole("spinbutton", { name });
      await userEvent.clear(box);
      await userEvent.type(box, v);
    }
    expect(screen.getByText("At most half of the satellites can be targets.")).toBeInTheDocument();
  });
});

describe("Right on Time", () => {
  const shown = { practice: { tries: 1, passed: true }, input: "keyboard", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 1000, slow: 0, longest_ms: 17 } } as const;
  /** A made-up game: the ship 40 thousandths beside the line, the first `pressed` closed gates pressed, and every open one `late` ms late. */
  const flight = (pressed: number, late: number, steer: "touch" | "mouse" = "touch"): OnTimeRecord => {
    let k = 0;
    return {
      v: 1, steer, line: { ship: Array(420).fill(540), line: Array(420).fill(500) },
      gates: gamePlanOnTime(STARTING_RULES[ONTIME]).gates.map((g, i) => ({ ...g, drawn: g.tell, presses: g.closed ? (k++ < pressed ? [-200] : []) : [late + (i % 3)] })),
      ...shown,
    };
  };
  const one = (id: string, at: string, r: OnTimeRecord): ChallengeSet => {
    const base = set(id, at);
    return { ...base, games: [ONTIME], rules: { ...base.rules, [ONTIME]: { version: 1, body: { ...STARTING_RULES[ONTIME] } } }, results: [{ id: `k-${id}`, game_id: ONTIME, game_version: "1.0.0", status: "completed", recorded_at: at, metrics: { ontime: r, about: { hand: "right", experience: "often", device: "ipad" } }, eye: null }] };
  };
  const show = (now: ChallengeSet, ...before: ChallengeSet[]) => {
    serve({ "GET /sets/now": { set: now, current_results_rules: STARTING_RULES.results }, "GET /sets": { sets: [now, ...before] } });
    at("/admin/challenge/sets/now");
  };

  it("shows the line, the gates and both halves, beside the game before", async () => {
    show(one("now", "2026-12-28T10:00:00Z", flight(16, 40)), one("before", "2026-09-28T10:00:00Z", flight(4, -30)));
    expect(await screen.findByRole("row", { name: "Closed gates pressed 16 of 30 4 of 30" })).toBeInTheDocument();
    for (const name of ["Distance from the line 4% 4%", "Open gates missed 0 of 90 0 of 90", /^Presses at open gates 41 ms late 29 ms early$/, "Closed gates pressed, second half 1 of 15 0 of 15"]) expect(screen.getByRole("row", { name })).toBeInTheDocument();
    expect(screen.getByText(/a difference of up to \d+ closed gates pressed/)).toBeInTheDocument();
  });
  it("does not compare games that were steered in different ways", async () => {
    show(one("now", "2026-12-28T10:00:00Z", flight(5, 40)), one("before", "2026-09-28T10:00:00Z", flight(4, 40, "mouse")));
    expect(await screen.findByText("The way of steering was not the same.")).toBeInTheDocument();
  });
  it("shows the length of the game, and refuses gates that change too soon after each other", async () => {
    serve({ "GET /rules": rules() });
    at("/admin/challenge/rules/right-on-time");
    expect(await screen.findByText("3:55 minutes in all")).toBeInTheDocument();
    expect(screen.getByText(/90 open gates and 30 closed ones/)).toBeInTheDocument();
    for (const [name, v] of [[/Time from one gate/, "1.3"], [/The gate changes this long/, "1"]] as const) {
      const box = screen.getByRole("spinbutton", { name });
      await userEvent.clear(box);
      await userEvent.type(box, v);
    }
    expect(screen.getByText(/less than 0.4 seconds after one gate/)).toBeInTheDocument();
  });
});

describe("Star Route", () => {
  const shown = { practice: { tries: 1, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 1000, slow: 0, longest_ms: 17 } } as const;
  /** A made-up game: `found` fuel signs on every chart and one wrong mark, `back` returns in the last round, and `done` finished rounds. */
  const route = (found: number, back: number, done = 4): StarRecord => {
    const p = gamePlanStar(STARTING_RULES[STAR]);
    return {
      v: 1,
      charts: p.charts.map((signs) => ({ signs, drawn: 1, taps: [...signs.flatMap(([k], i) => (k === 0 ? [i] : [])).slice(0, found), signs.findIndex((x) => x[0] === 2)].map((i, k): [number, number] => [500 * k + 400, i]) })),
      rounds: p.rounds.map((r, i) => {
        // Each return is in a search of its own, for the star that gave fuel first.
        const opened = i < done ? r.hidden.flatMap((star, k) => (i === 3 && k > 0 && k <= back ? [r.hidden[0]!, star] : [star])) : [];
        return { stars: placesOfStar(r, true), hidden: r.hidden, drawn: 1, opened: opened.map((s, k): [number, number] => [1000 * k, s]), strays: 0 };
      }),
      ...shown,
    };
  };
  const show = (metrics: Record<string, object>, eye: EyeSummary | null = null) => {
    const base = set("now", "2026-12-28T10:00:00Z"), ids = Object.keys(metrics) as Array<typeof STAR | typeof SIGNAL>;
    const now: ChallengeSet = { ...base, games: ids, rules: { ...base.rules, ...Object.fromEntries(ids.map((id) => [id, { version: 1, body: { ...STARTING_RULES[id] } }])) }, results: ids.map((id) => ({ id, game_id: id, game_version: "1.0.0", status: "completed", recorded_at: base.started_at, metrics: { ...metrics[id], about: { hand: "right", experience: "often", device: "ipad" } }, eye })) };
    serve({ "GET /sets/now": { set: now, current_results_rules: STARTING_RULES.results }, "GET /sets": { sets: [now] } });
    at("/admin/challenge/sets/now");
  };

  it("shows marked signs beside wrong ones, and the returns of each round", async () => {
    show({ [STAR]: { star: route(9, 3) } });
    expect(await screen.findByRole("row", { name: "Fuel signs marked 45 of 50" })).toBeInTheDocument();
    for (const name of ["Wrong signs marked 5", "Went back to used stars 3 times", "Opened twice in one search 0 times", "Rounds finished 4 of 4", "Round 1, 4 stars 0 times", "Round 4, 8 stars 3 times"]) expect(screen.getByRole("row", { name })).toBeInTheDocument();
  });
  it("shows which third of the screen the eyes were on, in a box of its own", async () => {
    const { left: _l, right: _r, parts: _p, ...seen } = eyes;
    show({ [STAR]: { star: route(9, 3) } }, { ...seen, left: null, right: null, parts: null, search: { left: 0.41, middle: 0.35, right: 0.24, pictures: 900 } }); // physical-ok: shares of looks on each side, not CSS
    expect(await screen.findByRole("row", { name: "This game 41% 35% 24%" })).toBeInTheDocument();
    expect(screen.getByText("Experimental")).toBeInTheDocument();
    expect(screen.queryByText(/Eyes went towards|Eyes moved with the line/)).not.toBeInTheDocument();
    cleanup();
    show({ [STAR]: { star: route(9, 3) } }, { ...seen, status: "partly", reason: "rough_dots", left: null, right: null, parts: null, search: null });
    expect(await screen.findByText(/The dot check missed by too much/)).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "This game Could not measure Could not measure Could not measure" })).toBeInTheDocument();
  });
  it("draws the eye movement, reads it out by keyboard, and has it all as tables", async () => {
    // 40 seconds: the eyes left of the middle, then on the right; a blink at 5 s; turned away at 38 s.
    const trace: Trace = { v: 1, step_ms: 100, eyes: Array.from({ length: 400 }, (_, i) => (i >= 50 && i < 60 ? null : i < 200 ? 20 : 80)), facing: Array.from({ length: 40 }, (_, i) => (i < 38 ? 2 : 1)), items: [[2000, 4000, 20]], searches: [], line: [], line_from: 0, cuts: [20_000] };
    show({ [STAR]: { star: route(9, 3) } }, { ...eyes, left: null, right: null, trace }); // physical-ok: sides of the screen
    const chart = await screen.findByRole("group", { name: /^Eye position over time, 0:00 to 0:30 of 0:40/ });
    const user = userEvent.setup();
    chart.focus();
    await user.keyboard("{ArrowRight}");
    expect(within(chart).getByRole("status")).toHaveTextContent("30% left of the middle");
    await user.keyboard("{End}");
    expect(within(chart).getByRole("status")).toHaveTextContent("30% right of the middle");
    expect(screen.getByRole("row", { name: "0:02 30% left of the middle Object: 30% left of the middle", hidden: true })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "0:05 Could not be read None", hidden: true })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.getByRole("group", { name: /0:30 to 0:40 of 0:40/ })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Strip 17 of 21, counted from the left 51% 0%", hidden: true })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "0:38 to 0:40 Facing away", hidden: true })).toBeInTheDocument();
    cleanup();
    show({ [STAR]: { star: route(9, 3) } }, { ...eyes, trace: { ...trace, eyes: null, items: [] } });
    expect(await screen.findByText(/There are no left and right charts here/)).toBeInTheDocument();
    expect(screen.queryByText("Eye position over time")).not.toBeInTheDocument();
    cleanup();
    show({ [STAR]: { star: route(9, 3) } }, eyes);
    expect(await screen.findByText(/recorded before they were added/)).toBeInTheDocument();
  });
  it("shows each eye alone or both at once, with the places where they should have been", async () => {
    // Twenty seconds of searching: the left eye goes to 20, the right one stays at 50, and is shut in the last second.
    const trace = traceOf([{ from: 0, to: 20_000 }], Array.from({ length: 400 }, (_, i) => ({ t: i * 50, x: 0.35, left: 0.2, right: i < 380 ? 0.5 : null, facing: true })), { // physical-ok: a person's eyes
      items: [], line: [], searches: [{ from: 0, to: 20_000 }], things: [{ from: 0, to: 9000, x: 0.2, wanted: true }, { from: 0, to: 20_000, x: 0.7, wanted: false }], taps: [1, 2, 3, 4, 9].map((s) => [s * 1000, 0.2] as const),
    }, true);
    show({ [STAR]: { star: route(9, 3) } }, { ...eyes, left: null, right: null, dot_errors: { left: 0.04, right: null }, trace }); // physical-ok: a person's eyes
    expect(await screen.findByRole("row", { name: "0:08 30% left of the middle In the middle Searching, Still to find: 30% left of the middle", hidden: true })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "0:19 30% left of the middle Could not be read Searching", hidden: true })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Each tapped thing, just before the tap 15% 0% 30% 30%" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "The same for the right eye alone Could not measure" })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("radio", { name: "Right eye" }));
    expect(screen.getByRole("row", { name: "0:08 In the middle Searching, Still to find: 30% left of the middle", hidden: true })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Heat map: where across the screen the eyes were, Right eye. Use the left and right arrow keys to read the values." })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /, Left eye\./ })).not.toBeInTheDocument();
  });
  it("shows no memory result with fewer than three finished rounds, and says over how many it is with three", async () => {
    show({ [STAR]: { star: route(9, 0, 2) } });
    expect(await screen.findByText(/Fewer than 3 rounds were finished/)).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Went back to used stars Too few to tell" })).toBeInTheDocument();
    cleanup();
    show({ [STAR]: { star: route(9, 0, 3) } });
    expect(await screen.findByRole("row", { name: "Went back to used stars 0 times in 3 rounds" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Round 4, 8 stars Not finished" })).toBeInTheDocument();
  });
  it("stands beside Signal Keeper as the second memory game", async () => {
    const tries = [3, 3, 4, 4, 5, 5, 4, 5, 4, 5, 4, 5, 4, 5].map((n, i) => ({ route: [2, 5, 8, 0, 6].slice(0, n), lit: [], asked: 1, taps: [], strays: 0, answer: i % 2 ? "wrong_order" : "right" }));
    show({ [SIGNAL]: { signal: { v: 1, tries, ...shown } }, [STAR]: { star: route(9, 1) } });
    expect(await screen.findByRole("row", { name: /^Memory for places [\d.]+ stars in order went back 1 time$/ })).toBeInTheDocument();
  });
  it("shows the time for the stars, and refuses more than fit", async () => {
    serve({ "GET /rules": rules() });
    at("/admin/challenge/rules/star-route");
    expect(await screen.findByText("At most 3:55 minutes")).toBeInTheDocument();
    const last = screen.getByRole("spinbutton", { name: /Stars in round 4/ });
    await userEvent.clear(last);
    await userEvent.type(last, "10");
    expect(screen.getByText(/The stars need about 3 more seconds/)).toBeInTheDocument();
  });
});

describe("explanations", () => {
  const about = () => screen.getAllByRole("button", { name: /^About: / });
  const PAGES: Array<[string, Array<string>]> = [
    [RIDER, Object.keys(RIDER_LIMITS)], [ROCK, Object.keys(ROCK_LIMITS)], [SIGNAL, Object.keys(SIGNAL_LIMITS)], [SWITCH, Object.keys(SWITCH_LIMITS)],
    [CROWDED, Object.keys(CROWDED_LIMITS)], [ONTIME, Object.keys(ONTIME_LIMITS)], [STAR, Object.keys(STAR_LIMITS)],
  ];

  it.each(PAGES)("every section and every field of %s says why it is there, what can go in it and what it does", async (id, settings) => {
    serve({ "GET /rules": rules() });
    at(`/admin/challenge/rules/${id}`);
    const user = userEvent.setup();
    await screen.findByText("Everything fits", undefined, { timeout: 5000 });
    for (const box of [...screen.queryAllByRole("combobox"), ...screen.getAllByRole("heading", { level: 2 }), ...screen.getAllByRole("spinbutton").filter((x) => !x.hasAttribute("aria-label"))])
      expect(within(box.closest<HTMLElement>(".chal-title, .emb-field")!).getAllByRole("button", { name: /^About: / }).length, box.outerHTML).toBeGreaterThan(0);
    expect(screen.getAllByRole("spinbutton").filter((x) => !x.hasAttribute("aria-label"))).toHaveLength(settings.length);
    // Each kind once: the sprints of the ride repeat the same ones.
    for (const b of new Map(about().map((x) => [x.getAttribute("aria-label"), x])).values()) {
      await user.click(b);
      const tip = screen.getByRole("tooltip");
      expect(tip).toHaveTextContent("Why it is here");
      expect(tip).toHaveTextContent("Effect on the game");
      expect(tip.textContent).not.toMatch(/\.tip\.|undefined|NaN/);
    }
  }, 30_000);

  it("the range comes from the limits, and an explanation closes with Escape or a press elsewhere", async () => {
    serve({ "GET /rules": rules() });
    at(`/admin/challenge/rules/${RIDER}`);
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "About: Game length, in seconds" });
    await user.click(button);
    expect(screen.getByRole("tooltip")).toHaveTextContent("A whole number from 30 to 1,200. The starting value is 285.");
    expect(button).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    await user.click(button);
    await user.click(screen.getByRole("heading", { level: 1 }));
    expect(screen.queryByRole("tooltip")).toBeNull();
    // It is not part of the field's name.
    expect(screen.getByRole("spinbutton", { name: "Game length, in seconds" })).toBeInTheDocument();
  });

  it("the main page explains every section, game and measure", async () => {
    serve({ "GET /rules": rules(), "GET /rules/history": { versions: [] } });
    at("/admin/challenge/rules");
    await screen.findByRole("button", { name: "About: History" });
    for (const name of ["Who approves", "Game settings", "Rider on a Storm", "Star Route", "The set", "Results screen", "Shown first", "Counting", "Eye movement", "Price for a clinic"])
      expect(screen.queryAllByRole("button", { name: `About: ${name}` }).length, name).toBeGreaterThan(0);
  });
});

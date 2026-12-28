/**
 * Challenge Games (ADR 0047): the rules are drafted, approved by one person and kept as versions; platform admins
 * run sets with invented patients; the price sits in the billing settings and reaches a clinic's statement once a
 * clinic has finished sets. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { STARTING_RULES } from "@emb/challenge";
import { ADMIN_URL, addMember, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

const v7 = () => {
  const h = randomUUID();
  return `${Date.now().toString(16).padStart(12, "0").replace(/^(.{8})(.{4})$/, "$1-$2")}-7${h.slice(15)}`;
};
const RIDER = "rider-on-a-storm", ROCK = "rock-or-rocket";

describe.skipIf(!ADMIN_URL)("challenge games API", () => {
  let env: TestEnv;
  let baker: Api, doctor: Api, manager: Api;
  let doctorId: string, bakerId: string;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const at = "/v1/admin/challenge";
  const settings = (over: Record<string, unknown> = {}) => ({ ...STARTING_RULES[RIDER], ...over });
  const save = (api: Api, subject: string, body: unknown) => api(`${at}/rules/${subject}`, { method: "PUT", body: { body } });
  const start = (api: Api, over: Record<string, unknown> = {}) => api(`${at}/sets`, { method: "POST", body: { id: v7(), demo_patient: 1, ...over } });
  const send = (api: Api, set: string, over: Record<string, unknown> = {}) => api(`${at}/results`, { method: "POST", body: { session_id: v7(), set_id: set, game_id: RIDER, game_version: "1.0.0", status: "completed", metrics: { ride: { v: 1 }, screen: { items: [] } }, ...over } });
  const rule = async (api: Api, subject: string) => (await api(`${at}/rules`)).body.subjects.find((s: { subject: string }) => s.subject === subject);

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    const a = await staffClient(env, "ada@synthetic.test", "Ada Admin");
    const d = await staffClient(env, "omri@synthetic.test", "Omri Lead");
    const m = await staffClient(env, "mira@synthetic.test", "Mira Tal");
    [baker, doctor, manager] = [a.api, d.api, m.api];
    [bakerId, doctorId] = [a.userId, d.userId];
    for (const id of [a.userId, d.userId]) await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [id, ids.org]);
    await addMember(env.db, m.userId, ids.org, ids.clinic, "clinic_manager");
  });
  afterAll(async () => env?.close());

  it("answers platform admins only", async () => {
    for (const path of ["/rules", "/rules/history", "/sets"]) expect((await manager(`${at}${path}`)).status).toBe(403);
    expect((await start(manager)).status).toBe(403);
  });

  it("starts from the plan's values, marked as not approved, at $2 a game", async () => {
    const { body } = await baker(`${at}/rules`);
    expect(body.price_cents).toBe(200);
    expect(body.lead).toBeNull();
    expect(body.can_approve).toBe(false);
    expect((await rule(baker, RIDER)).current).toEqual({ body: STARTING_RULES[RIDER], version: null });
  });

  it("refuses a draft whose parts do not fit, and says how many sprints would", async () => {
    const res = await save(baker, RIDER, settings({ free_ride_s: 60 }));
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_rules", problems: [{ code: "sprints_dont_fit", field: "sprints", n: 3 }] });
  });

  it("lets only the named approver approve, and exactly the draft they were looking at", async () => {
    const draft = await save(baker, RIDER, settings({ speed_max: 50 }));
    expect(draft.status).toBe(200);
    const approve = (api: Api, token: string) => api(`${at}/rules/${RIDER}/approve`, { method: "POST", body: { why: "Slower top speed", draft_updated_at: token } });
    expect((await approve(baker, draft.body.updated_at)).body.error).toBe("not_the_approver");
    expect((await baker(`${at}/approver`, { method: "PUT", body: { user_id: bakerId } })).body.error).toBe("cannot_appoint_self");
    // The automatic billing user is a platform admin in the database, but not a person: never offered, never accepted.
    const robot = v7();
    await env.db.query(`INSERT INTO app.app_user (id, email, full_name, kind, status) VALUES ($1, 'robot@system.invalid', 'Billing (automatic)', 'system', 'active')`, [robot]);
    await env.db.query(`INSERT INTO app.membership (user_id, organization_id, role, status) VALUES ($1, $2, 'platform_admin', 'active')`, [robot, ids.org]);
    expect((await baker(`${at}/rules`)).body.admins.map((a: { name: string }) => a.name)).toEqual(["Ada Admin", "Omri Lead"]);
    expect((await baker(`${at}/approver`, { method: "PUT", body: { user_id: robot } })).body.error).toBe("not_a_platform_admin");
    expect((await baker(`${at}/approver`, { method: "PUT", body: { user_id: doctorId } })).status).toBe(200);
    expect((await approve(baker, draft.body.updated_at)).status).toBe(403);
    const newer = await save(baker, RIDER, settings({ speed_max: 45 }));
    expect((await approve(doctor, draft.body.updated_at)).body.error).toBe("draft_changed");
    expect((await approve(doctor, newer.body.updated_at)).body).toEqual({ version: 1 });
    const now = await rule(doctor, RIDER);
    expect(now.draft).toBeNull();
    expect(now.current).toMatchObject({ version: 1, why: "Slower top speed", approved_by: "Omri Lead", body: { speed_max: 45 } });
    expect((await doctor(`${at}/rules/history`)).body.versions).toHaveLength(1);
  });

  it("plays two games in one set when a draft includes both, and finishes it with the last one", async () => {
    // A list approved before the second game existed still holds: that game is not in the set.
    const older = await save(doctor, "set", { games: [{ id: RIDER, included: true }], repeat_warning_months: 6 });
    expect(older.status).toBe(200);
    expect((await doctor(`${at}/rules/set/approve`, { method: "POST", body: { why: "First list", draft_updated_at: older.body.updated_at } })).status).toBe(201);
    expect((await rule(baker, "set")).current).toMatchObject({ version: 1, body: { repeat_warning_months: 6 } });
    expect((await start(baker)).body.set.games).toEqual([RIDER]);

    expect((await save(baker, ROCK, { ...STARTING_RULES[ROCK], blocks: 2 })).body.problems).toEqual([{ code: "too_few_rockets", field: "rockets_q", n: 16 }]);
    expect((await save(baker, ROCK, { ...STARTING_RULES[ROCK], rocks_q: 8, rockets_q: 3 })).status).toBe(200);
    expect((await save(baker, "set", { games: [{ id: ROCK, included: true }, { id: RIDER, included: true }], repeat_warning_months: 6 })).status).toBe(200);
    const set = (await start(baker, { use_draft: true })).body.set;
    expect(set).toMatchObject({ games: [ROCK, RIDER], is_draft: true, price_cents: 400 });
    expect(set.rules[ROCK]).toEqual({ version: null, body: { ...STARTING_RULES[ROCK], rocks_q: 8, rockets_q: 3 } });
    const about = { hand: "left", experience: "never", device: "ipad" };
    expect((await send(baker, set.id, { game_id: ROCK, metrics: { rock: { v: 1 }, about } })).body).toEqual({ duplicate: false, set_finished: false });
    expect((await send(baker, set.id)).body).toEqual({ duplicate: false, set_finished: true });
    const saved = (await baker(`${at}/sets/${set.id}`)).body.set;
    expect(saved.results.map((x: { game_id: string }) => x.game_id)).toEqual([ROCK, RIDER]);
    expect(saved.results[0].metrics.about).toEqual(about);
    for (const s of ["set", ROCK]) await baker(`${at}/rules/${s}`, { method: "DELETE" });
  });

  it("plays a set with the approved rules, fixed at the start, and stores a result once", async () => {
    const set = (await start(baker)).body.set;
    expect(set).toMatchObject({ games: [RIDER], is_draft: false, finished_at: null, price_cents: 200, demo_patient: 1 });
    expect(set.rules[RIDER]).toMatchObject({ version: 1, body: { speed_max: 45 } });
    // A new version approved meanwhile does not reach it.
    const draft = await save(doctor, RIDER, settings({ speed_max: 40 }));
    await doctor(`${at}/rules/${RIDER}/approve`, { method: "POST", body: { why: "Second", draft_updated_at: draft.body.updated_at } });
    expect((await baker(`${at}/sets/${set.id}`)).body.set.rules[RIDER].body.speed_max).toBe(45);

    expect((await send(doctor, set.id)).status).toBe(404); // someone else's run
    const session_id = v7();
    const eye = { v: 1, facing: 0.9 };
    expect((await send(baker, set.id, { session_id, eye })).body).toEqual({ duplicate: false, set_finished: true });
    expect((await send(baker, set.id, { session_id, eye })).body).toEqual({ duplicate: true, set_finished: true });
    expect((await send(baker, set.id)).status).toBe(409);
    const kept = (await baker(`${at}/sets/${set.id}`)).body.set;
    expect(kept.finished_at).not.toBeNull();
    expect(kept.results).toHaveLength(1);
    expect(kept.results[0]).toMatchObject({ eye, metrics: { ride: { v: 1 } } });
    expect(kept.results[0].metrics.screen).toBeUndefined();
  });

  it("a stopped game leaves the set unfinished", async () => {
    const set = (await start(baker)).body.set;
    expect((await send(baker, set.id, { status: "aborted" })).body.set_finished).toBe(false);
    expect((await baker(`${at}/sets/${set.id}`)).body.set.finished_at).toBeNull();
  });

  it("a draft can be tried out, and is marked as a draft", async () => {
    await save(baker, RIDER, settings({ speed_max: 30 }));
    const tried = (await start(baker, { use_draft: true })).body.set;
    expect(tried.is_draft).toBe(true);
    expect(tried.rules[RIDER]).toMatchObject({ version: null, body: { speed_max: 30 } });
    expect((await start(baker)).body.set.rules[RIDER].body.speed_max).toBe(40);
    await baker(`${at}/rules/${RIDER}`, { method: "DELETE" });
    expect((await rule(baker, RIDER)).draft).toBeNull();
    expect((await start(baker, { use_draft: true })).body.set.is_draft).toBe(false); // nothing left to try
  });

  it("one game can be tried alone, in the set or not, and is kept as a trial", async () => {
    expect((await start(baker)).body.set.games).toEqual([RIDER]);
    const tried = (await start(baker, { only_game: ROCK })).body.set;
    expect(tried).toMatchObject({ games: [ROCK], is_draft: true, price_cents: 200 });
    expect(tried.rules.set.version).toBeNull();
    expect(tried.rules[ROCK].body).toEqual(STARTING_RULES[ROCK]);
    expect((await send(baker, tried.id, { game_id: ROCK, metrics: { rock: { v: 1 } } })).body).toEqual({ duplicate: false, set_finished: true });
    // The approved set is as it was, and no draft was left behind.
    expect((await start(baker)).body.set).toMatchObject({ games: [RIDER], is_draft: false });
    expect((await rule(baker, "set")).draft).toBeNull();
    expect((await start(baker, { only_game: "tunnel-rush" })).status).toBe(400);
  });

  it("refuses eye results that could hold a picture, a made-up patient number and an unknown game", async () => {
    const set = (await start(baker)).body.set;
    expect((await send(baker, set.id, { eye: { frame: "x".repeat(500) } })).status).toBe(400);
    expect((await send(baker, set.id, { game_id: "tunnel-rush" })).status).toBe(400);
    expect((await start(baker, { demo_patient: 7 })).status).toBe(400);
  });

  it("keeps the price in the billing settings, and bills a clinic's finished sets on their own line", async () => {
    const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 2, 1)).toISOString().slice(0, 7);
    const add = async (finished: boolean) => {
      const id = randomUUID();
      await env.db.query(`INSERT INTO app.challenge_set (id, clinic_id, started_by, games, rules, started_at) VALUES ($1, $2, $3, '{rider-on-a-storm}', '{}', $4::date + 9)`, [id, ids.clinic, bakerId, `${month}-01`]);
      if (finished) await env.db.query(`UPDATE app.challenge_set SET finished_at = started_at + interval '20 minutes' WHERE id = $1`, [id]);
    };
    await add(true);
    await add(true);
    await add(false);
    expect((await baker("/v1/admin/billing/settings", { method: "PUT", body: { challenge_price_cents: -1 } })).status).toBe(400);
    expect((await baker("/v1/admin/billing/settings", { method: "PUT", body: { first_billed_month: "2020-01", challenge_price_cents: 350 } })).status).toBe(200);
    expect((await baker("/v1/admin/billing/settings")).body.settings.challenge_price_cents).toBe(350);
    await add(true);
    const line = [{ kind: "challenge", quantity: 2, unit: 200, amount_cents: 400 }, { kind: "challenge", quantity: 1, unit: 350, amount_cents: 350 }];
    const clinic = (await baker(`/v1/admin/billing/clinics?month=${month}`)).body.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic);
    expect(clinic.lines).toEqual(line);
    expect(clinic.usage.challenge_sets).toBe(3);
    // The draft statement gets the same lines. The admins' own runs above are nowhere in it.
    await baker("/v1/admin/billing/drafts", { method: "POST", body: { month } });
    const draft = (await baker(`/v1/admin/billing/statements?month=${month}`)).body.statements.find((s: { clinic_id: string }) => s.clinic_id === ids.clinic);
    const statement = (await baker(`/v1/admin/billing/statements/${draft.id}`)).body.statement;
    expect(statement.lines).toMatchObject(line);
    expect(statement.total_cents).toBe(750);
  });
});

/**
 * Separate protocols for the office and for home (ADR 0065): several run side by side, "both" makes two, staff can
 * never start a home session, parents see only what is for home, and the home fee stays one per patient. All people
 * here are synthetic.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { envelope } from "./offline-fixture.ts";
import { ADMIN_URL, addMember, guardianClient, platformAdmin, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

type Session = { id: string; seq: number; status: string };
type Running = { id: string; name: string; setting: string; status: string; sessions: Session[]; steps: { id: string; current_difficulty: number; sessions_completed: number }[] };

describe.skipIf(!ADMIN_URL)("home and office protocols", () => {
  let env: TestEnv;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  let yael: { api: Api; userId: string };
  let manager: { api: Api; userId: string };
  let miri: { api: Api; userId: string };
  let guardian: string;
  let template: string;
  let child: string;
  const day = new Date().toISOString().slice(0, 10);
  const step = {
    game_id: "catch-me-if-you-can", session_mode: "timed_lives", duration_s: 300, lives: 3, difficulty_start: 2,
    hemisphere: "left", timer_position: "left", practice: "auto", trial_window_ms: null, game_params: {},
    progression: { metric: "accuracy", up_at: 0.8, up_after: 1, down_below: 0.5, down_after: 1 },
  };
  const plan = (setting: string, over: Record<string, unknown> = {}) => ({ template_id: null, name: "Plan", description: null, weeks: 1, sessions_per_week: 2, setting, start_date: day, steps: [step], ...over });
  const give = (setting: string, over: Record<string, unknown> = {}) => yael.api(`/v1/patients/${child}/assignment`, { method: "POST", body: plan(setting, over) });
  const running = async () => (await yael.api(`/v1/patients/${child}/assignment`)).body.assignments as Running[];
  const launch = (who: Api, session: string) => who(`/v1/planned-sessions/${session}/launch`, { method: "POST", body: {} });
  const atHome = (session: string) => miri.api(`/v1/parent/children/${child}/sessions/${session}/launch`, { method: "POST" });

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    yael = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    manager = await staffClient(env, "mira@synthetic.test", "Mira Tal");
    miri = await guardianClient(env, "miri@synthetic.test", "Miri Katz");
    await addMember(env.db, yael.userId, ids.org, ids.clinic, "therapist");
    // Holds both roles: even so, a home session is not hers to start.
    await addMember(env.db, manager.userId, ids.org, ids.clinic, "clinic_manager");
    await addMember(env.db, manager.userId, ids.org, ids.clinic, "therapist");
    guardian = (await env.db.query<{ id: string }>(`INSERT INTO app.guardian (clinic_id, full_name, phone, created_by, user_id) VALUES ($1,'Miri Katz','+972 50 000 0000',$2,$3) RETURNING id`, [ids.clinic, yael.userId, miri.userId])).rows[0]!.id;
    const t = await yael.api("/v1/templates", { method: "POST", body: { clinic_id: ids.clinic, name: "Attention", description: null, weeks: 1, sessions_per_week: 2, setting: "mixed", visibility: "clinic", steps: [step] } });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    template = t.body.template.id;
  });
  beforeEach(async () => {
    child = randomUUID();
    await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1,$2,'Dana','Katz','2018-03-01','active')`, [child, ids.clinic]);
    await env.db.query(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1,$2)`, [child, yael.userId]);
    await env.db.query(`INSERT INTO app.consent (patient_id, purpose, decision, policy_version, method, captured_by, record_hash) VALUES ($1,'treatment','granted','v1','in_clinic_esign',$2,'\\x00')`, [child, yael.userId]);
    await env.db.query(`INSERT INTO app.guardian_patient (guardian_id, patient_id, relationship, is_legal_guardian) VALUES ($1,$2,'parent',true)`, [guardian, child]);
  });
  afterAll(async () => env?.close());

  it("both makes two separate protocols, each with its own sessions and steps", async () => {
    const res = await give("mixed", { template_id: template });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.created).toHaveLength(2);
    expect(res.body.assignment.setting).toBe("clinic"); // what an older app reads
    const list = await running();
    expect(list.map((a) => [a.setting, a.sessions.length])).toEqual([["clinic", 2], ["home", 2]]);
    expect(new Set(list.flatMap((a) => [...a.sessions, ...a.steps].map((x) => x.id))).size).toBe(6);
    const places = await env.db.query(`SELECT a.setting, array_agg(DISTINCT ps.location) AS at FROM app.planned_session ps JOIN app.protocol_assignment a ON a.id = ps.assignment_id WHERE ps.patient_id = $1 GROUP BY 1 ORDER BY 1`, [child]);
    expect(places.rows).toEqual([{ setting: "clinic", at: ["clinic"] }, { setting: "home", at: ["home"] }]);
  });

  it("several run in one place; the same template twice in one place does not, even at the same moment", async () => {
    expect((await give("clinic", { template_id: template, name: "First" })).status).toBe(201);
    expect((await give("clinic", { name: "Second" })).status).toBe(201);
    expect((await give("clinic", { name: "Third" })).status).toBe(201);
    expect((await give("clinic", { template_id: template })).body.error).toBe("already_assigned");
    // "Both" with one half already there: neither half is made.
    expect((await give("mixed", { template_id: template })).status).toBe(409);
    expect(await running()).toHaveLength(3);
    const two = await Promise.all([give("home", { template_id: template }), give("home", { template_id: template })]);
    expect(two.map((r) => r.status).sort()).toEqual([201, 409]);
    // Moving one onto the other is refused too.
    const home = (await running()).find((a) => a.setting === "home")!;
    expect((await yael.api(`/v1/assignments/${home.id}`, { method: "PATCH", body: { setting: "clinic" } })).status).toBe(409);
    // Today: one entry per office protocol, none for home.
    const today = (await yael.api(`/v1/today?clinic=${ids.clinic}`)).body.items as { patient: { id: string }; assignment: { name: string } }[];
    expect(today.filter((i) => i.patient.id === child).map((i) => i.assignment.name).sort()).toEqual(["First", "Second", "Third"]);
  });

  it("no member of staff can start a home session, and trying changes nothing", async () => {
    await give("mixed", { template_id: template });
    const [office, home] = (await running()) as [Running, Running];
    for (const who of [yael.api, manager.api]) {
      const res = await launch(who, home.sessions[0]!.id);
      expect([res.status, res.body.error]).toEqual([403, "home_only"]);
    }
    expect((await env.db.query(`SELECT status, started_at FROM app.planned_session WHERE id = $1`, [home.sessions[0]!.id])).rows).toEqual([{ status: "planned", started_at: null }]);
    expect((await launch(yael.api, office.sessions[0]!.id)).status).toBe(200);
    // The other way round as well: the office session is not the parent's to start.
    expect((await atHome(office.sessions[0]!.id)).status).toBe(403);
  });

  it("a session a therapist started is charged as office play even if the protocol is moved home before the result arrives", async () => {
    await give("clinic");
    const [a] = (await running()) as [Running];
    const pkg = (await launch(yael.api, a.sessions[0]!.id)).body.launch;
    expect((await yael.api(`/v1/assignments/${a.id}`, { method: "PATCH", body: { setting: "home" } })).status).toBe(200);
    const sent = await yael.api("/v1/results", { method: "POST", body: { ticket: pkg.steps[0].ticket, envelope: envelope(pkg.steps[0].params, 0.9) } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect((await env.db.query(`SELECT location FROM app.game_session WHERE patient_id = $1`, [child])).rows).toEqual([{ location: "clinic" }]);
    // The rest of it is home's now.
    expect((await launch(yael.api, a.sessions[1]!.id)).body.error).toBe("home_only");
  });

  it("levels and progress move in one protocol only, and each is paused or stopped alone", async () => {
    await give("mixed", { template_id: template });
    const [office, home] = (await running()) as [Running, Running];
    const pkg = (await atHome(home.sessions[0]!.id)).body.launch;
    const sent = await miri.api("/v1/parent/results", { method: "POST", body: { ticket: pkg.steps[0].ticket, envelope: envelope(pkg.steps[0].params, 0.95) } });
    expect(sent.body).toMatchObject({ outcome: "accepted", planned_session_status: "done", progression: { from: 2, to: 3 } });
    expect((await env.db.query(`SELECT location FROM app.game_session WHERE patient_id = $1`, [child])).rows).toEqual([{ location: "home" }]);
    let list = await running();
    expect(list.map((a) => [a.setting, a.steps[0]!.current_difficulty, a.sessions.filter((s) => s.status === "done").length])).toEqual([["clinic", 2, 0], ["home", 3, 1]]);
    await yael.api(`/v1/assignments/${office.id}`, { method: "PATCH", body: { status: "paused" } });
    list = await running();
    expect(list.map((a) => a.status)).toEqual(["paused", "active"]);
    const stopped = await yael.api(`/v1/assignments/${office.id}`, { method: "PATCH", body: { status: "cancelled" } });
    expect(stopped.body.assignments.map((a: Running) => a.id)).toEqual([home.id]);
  });

  it("a parent sees only home protocols and can start the next session of each, in any order", async () => {
    await give("clinic", { name: "Office work" });
    await give("home", { name: "Morning" });
    await give("home", { name: "Evening" });
    const up = (await miri.api(`/v1/parent/children/${child}/sessions`)).body.upcoming as { id: string; assignment_name: string; startable: boolean }[];
    expect([...new Set(up.map((s) => s.assignment_name))].sort()).toEqual(["Evening", "Morning"]);
    const ready = up.filter((s) => s.startable);
    expect(ready.map((s) => s.assignment_name).sort()).toEqual(["Evening", "Morning"]);
    for (const s of [...ready].reverse()) expect((await atHome(s.id)).status).toBe(200);
  });

  it("the home fee is one per patient, over the days of all their home protocols", async () => {
    const admin = (await platformAdmin(env)).api;
    await admin(`/v1/admin/billing/clinics/${ids.clinic}`, { method: "PUT", body: { visible_to_clinic: true } });
    await give("home", { name: "Early" });
    await give("home", { name: "Late" });
    const [early, late] = (await running()) as [Running, Running];
    // Early ran from the 1st and ended on the 2nd; Late is still on.
    const month = `${day.slice(0, 7)}-01`;
    await yael.api(`/v1/assignments/${early.id}`, { method: "PATCH", body: { status: "cancelled" } });
    await env.db.query(`UPDATE app.billing_home_span SET from_day = $2::date, to_day = $2::date + 1 WHERE assignment_id = $1`, [early.id, month]);
    const accounts = (await manager.api(`/v1/billing/home-accounts?clinic=${ids.clinic}`)).body.accounts as { patient_id: string }[];
    expect(accounts.filter((a) => a.patient_id === child)).toEqual([expect.objectContaining({ protocol_name: "Late", from_day: month, to_day: null, active: true })]);
    expect(late.name).toBe("Late");
  });
});

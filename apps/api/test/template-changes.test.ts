/** A system admin's template edit reaches protocols nobody has started, and the people affected are told (ADR 0033). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { Mailer } from "../src/email.ts";
import { ADMIN_URL, addMember, platformAdmin, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

const step = (extra: Record<string, unknown> = {}) => ({
  game_id: "catch-me-if-you-can",
  session_mode: "timed_lives",
  duration_s: 300,
  lives: 3,
  difficulty_start: 2,
  hemisphere: "left",
  timer_position: "left",
  practice: "auto",
  trial_window_ms: null,
  game_params: {},
  progression: { metric: "accuracy", up_at: 0.8, up_after: 2, down_below: 0.5, down_after: 1 },
  ...extra,
});

describe.skipIf(!ADMIN_URL)("template changes reach protocols", () => {
  let env: TestEnv;
  let admin: Api;
  let yael: Api;
  let ronit: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>> & { patient: string };
  let templateId = "";
  let assignmentId = "";
  const mail: { to: string; subject: string; text: string }[] = [];
  const mailer = { available: true, sendBillingNote: async (to: string, m: { subject: string; text: string }) => (mail.push({ to, subject: m.subject, text: m.text }), true) } as unknown as Mailer;

  const template = (extra: Record<string, unknown> = {}) => ({ clinic_id: ids.clinic, name: "Sustained attention", description: null, weeks: 6, sessions_per_week: 2, setting: "clinic", visibility: "clinic", steps: [step(), step({ difficulty_start: 3 })], ...extra });

  beforeAll(async () => {
    env = await setupApi({ mailer });
    const clinics = await seedClinics(env.db);
    ids = { ...clinics, patient: randomUUID() };
    admin = (await platformAdmin(env)).api;
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    const r = await staffClient(env, "ronit@synthetic.test", "Ronit Manager");
    yael = y.api;
    ronit = r.api;
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, r.userId, ids.org, ids.clinic, "clinic_manager");
    await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1,$2,'Noa','Levi','2018-03-01','active')`, [ids.patient, ids.clinic]);
    await env.db.query(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1,$2)`, [ids.patient, y.userId]);
    templateId = (await yael("/v1/templates", { method: "POST", body: template() })).body.template.id;
    const t = (await yael(`/v1/templates/${templateId}`)).body.template;
    const given = await yael(`/v1/patients/${ids.patient}/assignment`, {
      method: "POST",
      body: { template_id: templateId, name: t.name, weeks: t.weeks, sessions_per_week: t.sessions_per_week, setting: t.setting, description: null, start_date: new Date().toISOString().slice(0, 10), steps: t.steps.map(({ id: _i, ordinal: _o, ...s }: Record<string, unknown>) => s) },
    });
    expect(given.status, JSON.stringify(given.body)).toBe(201);
    assignmentId = given.body.assignment.id;
  });
  afterAll(async () => env?.close());

  const steps = async () => (await yael(`/v1/patients/${ids.patient}/assignment`)).body.assignment.steps as { difficulty_start: number }[];

  it("tells the admin what a save would reach, and nobody else", async () => {
    expect((await admin(`/v1/admin/templates/${templateId}/impact`)).body.impact).toEqual({ not_started: 1, in_progress: 0, clinics: 1, organizations: 1 });
    expect((await yael(`/v1/admin/templates/${templateId}/impact`)).status).toBe(403);
  });

  it("a therapist's own edit needs the warning first (ADR 0066), and sends no message to the admin's list", async () => {
    const res = await yael(`/v1/templates/${templateId}`, { method: "PUT", body: template({ steps: [step({ difficulty_start: 4 })] }) });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect((await steps()).map((s) => s.difficulty_start)).toEqual([2, 3]);
  });

  it("the admin's edit rebuilds a protocol nobody has started and leaves a one-time message, with an email when asked", async () => {
    const res = await admin(`/v1/templates/${templateId}?notify=1`, { method: "PUT", body: template({ name: "Sustained attention", steps: [step({ difficulty_start: 5 })] }) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.change).toEqual({ people: 2, emailed: 2 }); // the therapist on the care team and the clinic's manager
    expect((await steps()).map((s) => s.difficulty_start)).toEqual([5]);

    expect(mail.map((m) => m.to).sort()).toEqual(["ronit@synthetic.test", "yael@synthetic.test"]);
    expect(mail[0]!.subject).toContain("Sustained attention");
    // Nothing about a patient in an email (invariant 7).
    expect(mail.map((m) => m.subject + m.text).join(" ")).not.toMatch(/Noa|Levi/);

    const mine = await yael("/v1/notices");
    expect(mine.body.notices).toEqual([expect.objectContaining({ kind: "template_changed", subject: "Sustained attention", protocols: 1 })]);
    expect((await ronit("/v1/notices")).body.notices).toHaveLength(1);
    // Shown once: after it is marked seen it does not come back. One person's "seen" is not another's.
    expect((await yael("/v1/notices/seen", { method: "POST", body: { ids: [mine.body.notices[0].id] } })).status).toBe(200);
    expect((await yael("/v1/notices")).body.notices).toEqual([]);
    expect((await ronit("/v1/notices")).body.notices).toHaveLength(1);
  });

  it("without the tick there is a message but no email; a protocol under way keeps its steps", async () => {
    mail.length = 0;
    const quiet = await admin(`/v1/templates/${templateId}`, { method: "PUT", body: template({ steps: [step({ difficulty_start: 1 })] }) });
    expect(quiet.status, JSON.stringify(quiet.body)).toBe(200);
    expect(quiet.body.change).toEqual({ people: 2, emailed: 0 });
    expect(mail).toEqual([]);
    expect((await steps()).map((s) => s.difficulty_start)).toEqual([1]);

    await env.db.query(`UPDATE app.planned_session SET status = 'in_progress', started_at = now() WHERE id = (SELECT id FROM app.planned_session WHERE assignment_id = $1 ORDER BY seq LIMIT 1)`, [assignmentId]);
    expect((await admin(`/v1/admin/templates/${templateId}/impact`)).body.impact).toMatchObject({ not_started: 0, in_progress: 1 });
    const later = await admin(`/v1/templates/${templateId}?notify=1`, { method: "PUT", body: template({ steps: [step({ difficulty_start: 3 })] }) });
    expect(later.status).toBe(200);
    expect(later.body.change).toBeNull();
    expect((await steps()).map((s) => s.difficulty_start)).toEqual([1]);
    expect(mail).toEqual([]);
  });
});

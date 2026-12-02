/** Editing or deleting a video reaches the protocols that play it, and the people affected are told (ADR 0033). */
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

describe.skipIf(!ADMIN_URL)("video changes reach protocols", () => {
  let env: TestEnv;
  let admin: Api;
  let yael: Api;
  let ronit: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>> & { patient: string };
  let videoId = "";
  let templateId = "";
  let assignmentId = "";
  const mail: { to: string; subject: string; text: string }[] = [];
  const mailer = { available: true, sendBillingNote: async (to: string, m: { subject: string; text: string }) => (mail.push({ to, subject: m.subject, text: m.text }), true) } as unknown as Mailer;
  const video = (extra: Record<string, unknown> = {}) => ({ source: "youtube", youtube_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", titles: { en: "Calm breathing" }, region_ids: [], age_min: null, age_max: null, status: "published", ...extra });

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
    const made = await admin("/v1/admin/videos", { method: "POST", body: video() });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    videoId = made.body.video.id;
    const tpl = await yael("/v1/templates", { method: "POST", body: { clinic_id: ids.clinic, name: "Calm start", description: null, weeks: 6, sessions_per_week: 2, setting: "clinic", visibility: "clinic", steps: [{ step_type: "video", video_id: videoId }, step()] } });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(201);
    templateId = tpl.body.template.id;
    const t = (await yael(`/v1/templates/${templateId}`)).body.template;
    const given = await yael(`/v1/patients/${ids.patient}/assignment`, {
      method: "POST",
      body: { template_id: templateId, name: t.name, weeks: t.weeks, sessions_per_week: t.sessions_per_week, setting: t.setting, description: null, start_date: new Date().toISOString().slice(0, 10), steps: t.steps.map(({ id: _i, ordinal: _o, ...s }: Record<string, unknown>) => s) },
    });
    expect(given.status, JSON.stringify(given.body)).toBe(201);
    assignmentId = given.body.assignment.id;
  });
  afterAll(async () => env?.close());

  const protocolSteps = async () => ((await yael(`/v1/patients/${ids.patient}/assignment`)).body.assignment.steps as { step_type: string }[]).map((s) => s.step_type);

  it("tells the admin what a change to the video would reach", async () => {
    expect((await admin(`/v1/admin/videos/${videoId}/impact`)).body.impact).toEqual({ templates: 1, not_started: 1, in_progress: 0, clinics: 1, organizations: 1 });
  });

  it("an edit leaves a one-time message for the people whose protocols play it, and emails them when asked", async () => {
    const res = await admin(`/v1/admin/videos/${videoId}?notify=1`, { method: "PUT", body: video({ titles: { en: "Calm breathing" }, age_min: 5, age_max: 12 }) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.change).toEqual({ people: 2, emailed: 2 });
    expect(mail.map((m) => m.to).sort()).toEqual(["ronit@synthetic.test", "yael@synthetic.test"]);
    expect(mail[0]!.subject).toContain("Calm breathing"); // in the reader's own language
    expect(mail.map((m) => m.subject + m.text).join(" ")).not.toMatch(/Noa|Levi/);
    const mine = (await yael("/v1/notices")).body.notices;
    expect(mine).toEqual([expect.objectContaining({ kind: "video_changed", subject: "Calm breathing", protocols: 1, templates: 0 })]);
    await yael("/v1/notices/seen", { method: "POST", body: { ids: [mine[0].id] } });
    // The protocol itself is as it was.
    expect(await protocolSteps()).toEqual(["video", "game"]);
  });

  it("deleting it takes its step out of the template and the running protocol, keeps what was recorded, and tells people", async () => {
    mail.length = 0;
    // The patient has already watched it once: that viewing must stay on record.
    const stepId = (await env.db.query<{ id: string }>(`SELECT id FROM app.assignment_step WHERE assignment_id = $1 AND video_id = $2`, [assignmentId, videoId])).rows[0]!.id;
    const res = await admin(`/v1/admin/videos/${videoId}`, { method: "DELETE" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.change).toEqual({ people: 2, emailed: 0 });
    expect(mail).toEqual([]);

    expect(await protocolSteps()).toEqual(["game"]);
    // The step row is kept (marked removed), so anything recorded against it still has something to point at.
    expect((await env.db.query<{ removed: boolean }>(`SELECT removed_at IS NOT NULL AS removed FROM app.assignment_step WHERE id = $1`, [stepId])).rows).toEqual([{ removed: true }]);
    const tpl = (await yael(`/v1/templates/${templateId}`)).body.template;
    expect(tpl.steps.map((s: { step_type: string; ordinal: number }) => [s.ordinal, s.step_type])).toEqual([[1, "game"]]);

    expect((await yael("/v1/notices")).body.notices).toEqual([expect.objectContaining({ kind: "video_removed", subject: "Calm breathing", protocols: 1, templates: 1 })]);
    expect((await ronit("/v1/notices")).body.notices.at(-1)).toMatchObject({ kind: "video_removed", protocols: 1, templates: 0 });
    // Gone from the library for everyone, the admin's list included; the record stays for history.
    expect((await admin("/v1/videos?all=1")).body.videos.some((v: { id: string }) => v.id === videoId)).toBe(false);
    expect((await yael("/v1/videos")).body.videos.some((v: { id: string }) => v.id === videoId)).toBe(false);
    expect((await env.db.query<{ status: string }>(`SELECT status FROM app.video WHERE id = $1`, [videoId])).rows).toEqual([{ status: "deleted" }]);
    expect((await admin(`/v1/admin/videos/${videoId}`, { method: "DELETE" })).status).toBe(404);
  });
});

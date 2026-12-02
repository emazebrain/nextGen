/** Who sees a template, and making one general with the system admin's approval (ADR 0034). */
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

describe.skipIf(!ADMIN_URL)("template sharing", () => {
  let env: TestEnv;
  let admin: Api;
  let yael: Api; // therapist, clinic one
  let dana: Api; // therapist, another clinic of the same organisation
  let noam: Api; // therapist in another organisation
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  const otherOrg = randomUUID();
  const otherClinic = randomUUID();
  let templateId = "";
  const mail: { to: string; subject: string; text: string }[] = [];
  const mailer = { available: true, sendBillingNote: async (to: string, m: { subject: string; text: string }) => (mail.push({ to, subject: m.subject, text: m.text }), true) } as unknown as Mailer;
  const template = (extra: Record<string, unknown> = {}) => ({ clinic_id: ids.clinic, name: "Morning focus", description: null, weeks: 6, sessions_per_week: 2, setting: "clinic", visibility: "private", steps: [step()], ...extra });
  const names = async (api: Api) => ((await api("/v1/templates")).body.templates as { name: string }[]).map((t) => t.name);
  const settle = () => new Promise((r) => setTimeout(r, 50)); // emails go out after the answer

  beforeAll(async () => {
    env = await setupApi({ mailer });
    ids = await seedClinics(env.db);
    admin = (await platformAdmin(env)).api;
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    const d = await staffClient(env, "dana@synthetic.test", "Dana Lev");
    const n = await staffClient(env, "noam@synthetic.test", "Noam Tal");
    yael = y.api;
    dana = d.api;
    noam = n.api;
    // seedClinics gives one organisation with two clinics; a second organisation is added here.
    await env.db.query(`INSERT INTO app.organization (id, name, region) VALUES ($1,'Elsewhere','il')`, [otherOrg]);
    await env.db.query(`INSERT INTO app.clinic (id, organization_id, name, country_code, timezone) VALUES ($1,$2,'Elsewhere clinic','IL','Asia/Jerusalem')`, [otherClinic, otherOrg]);
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
    await addMember(env.db, d.userId, ids.org, ids.other, "therapist");
    await addMember(env.db, n.userId, otherOrg, otherClinic, "therapist");
  });
  afterAll(async () => env?.close());

  it("a new template is private to its organisation: every clinic of it sees it, no other organisation does", async () => {
    const made = await yael("/v1/templates", { method: "POST", body: template() });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    templateId = made.body.template.id;
    expect(made.body.template.general_status).toBeNull();
    expect(await names(yael)).toContain("Morning focus");
    expect(await names(dana)).toContain("Morning focus");
    expect(await names(noam)).not.toContain("Morning focus");
    // A colleague in another clinic can use it, not change it.
    expect((await dana(`/v1/templates/${templateId}`, { method: "PUT", body: template({ name: "Hijacked" }) })).status).toBeGreaterThanOrEqual(400);
    expect(await names(yael)).not.toContain("Hijacked");
  });

  it("a template the admin makes for one organisation is for that organisation only", async () => {
    const made = await admin("/v1/templates", { method: "POST", body: template({ clinic_id: null, organization_id: ids.org, name: "For this org", visibility: "platform" }) });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(await names(dana)).toContain("For this org");
    expect(await names(noam)).not.toContain("For this org");
  });

  it("putting it forward tells the system admin and shares nothing yet", async () => {
    const res = await yael(`/v1/templates/${templateId}`, { method: "PUT", body: template({ general: true }) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.template.general_status).toBe("pending");
    await settle();
    expect(mail.some((m) => m.subject.includes("Morning focus"))).toBe(true);
    expect(await names(noam)).not.toContain("Morning focus");
    const queue = await admin("/v1/admin/template-reviews");
    expect(queue.body.templates.map((t: { name: string; owner_name: string }) => [t.name, t.owner_name])).toEqual([["Morning focus", "Yael Bar"]]);
    expect((await yael("/v1/admin/template-reviews")).status).toBe(403);
    expect((await yael(`/v1/admin/templates/${templateId}/review`, { method: "POST", body: { decision: "approved" } })).status).toBe(403);
  });

  it("the admin asks for changes in writing; the maker reads it, replies, and puts it forward again by saving", async () => {
    expect((await admin(`/v1/admin/templates/${templateId}/review`, { method: "POST", body: { decision: "changes_requested" } })).status).toBe(400); // says nothing
    mail.length = 0;
    const res = await admin(`/v1/admin/templates/${templateId}/review`, { method: "POST", body: { decision: "changes_requested", comment: "Please describe who it is for." } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.template.general_status).toBe("changes_requested");
    await settle();
    expect(mail.map((m) => m.to)).toEqual(["yael@synthetic.test"]);
    expect(mail[0]!.text).toContain("Please describe who it is for.");
    expect((await yael("/v1/notices")).body.notices).toEqual([expect.objectContaining({ kind: "template_changes_requested", subject: "Morning focus" })]);

    expect((await yael(`/v1/templates/${templateId}/review-notes`, { method: "POST", body: { body: "Added a description." } })).status).toBe(201);
    const notes = (await yael(`/v1/templates/${templateId}/review-notes`)).body.notes;
    expect(notes.map((n: { by_admin: boolean; decision: string | null; body: string }) => [n.by_admin, n.decision, n.body])).toEqual([
      [true, "changes_requested", "Please describe who it is for."],
      [false, null, "Added a description."],
    ]);
    // Someone who cannot change the template neither reads nor writes its notes.
    expect((await dana(`/v1/templates/${templateId}/review-notes`)).body.notes).toEqual([]);
    expect((await dana(`/v1/templates/${templateId}/review-notes`, { method: "POST", body: { body: "hello" } })).status).toBe(403);

    const again = await yael(`/v1/templates/${templateId}`, { method: "PUT", body: template({ description: "For children who lose focus early in the day.", general: true }) });
    expect(again.body.template.general_status).toBe("pending");
  });

  it("once approved it is offered to every organisation; an edit by its maker sends it back for approval", async () => {
    const ok = await admin(`/v1/admin/templates/${templateId}/review`, { method: "POST", body: { decision: "approved" } });
    expect(ok.body.template.general_status).toBe("approved");
    expect(await names(noam)).toContain("Morning focus");
    expect((await admin("/v1/admin/template-reviews")).body.templates).toEqual([]);
    // Another organisation uses it; it cannot change it.
    expect((await noam(`/v1/templates/${templateId}`)).status).toBe(200);
    expect((await noam(`/v1/templates/${templateId}`, { method: "PUT", body: template({ clinic_id: otherClinic, name: "Taken" }) })).status).toBeGreaterThanOrEqual(400);
    expect(await names(yael)).not.toContain("Taken");

    const edited = await yael(`/v1/templates/${templateId}`, { method: "PUT", body: template({ weeks: 8 }) });
    expect(edited.body.template.general_status).toBe("pending");
    expect(await names(noam)).not.toContain("Morning focus");
  });

  it("the maker can take it back; declined stays private", async () => {
    await admin(`/v1/admin/templates/${templateId}/review`, { method: "POST", body: { decision: "declined", comment: "Too close to an existing one." } });
    expect((await yael(`/v1/templates/${templateId}`)).body.template.general_status).toBe("declined");
    const back = await yael(`/v1/templates/${templateId}`, { method: "PUT", body: template({ general: false }) });
    expect(back.body.template.general_status).toBeNull();
    expect(await names(noam)).not.toContain("Morning focus");
    expect((await admin(`/v1/admin/templates/${templateId}/review`, { method: "POST", body: { decision: "approved" } })).status).toBe(409);
  });
});

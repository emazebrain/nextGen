/**
 * OPK steps through the API (OPK design 2026-12-15; ADR 0044; migration 0075): a third kind of step, whose settings
 * come from the OPK table by side and region, whose speed and fixation come from the patient, and whose plays are
 * recorded and billed like watched videos. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { ADMIN_URL, addMember, platformAdmin, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

function uuidv7(): string {
  const b = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const game = (extra: Record<string, unknown> = {}) => ({
  game_id: "tunnel-rush", session_mode: "timed", duration_s: 120, lives: null, difficulty_start: 2, hemisphere: "left", timer_position: "left",
  practice: "off", trial_window_ms: null, game_params: {}, progression: null, ...extra,
});

describe.skipIf(!ADMIN_URL)("OPK API", () => {
  let env: TestEnv;
  let yael: Api;
  let ids: Awaited<ReturnType<typeof seedClinics>>;
  let patient = "";
  const region: Record<string, string> = {};
  const opk = (path: string, extra: Record<string, unknown> = {}) => ({ step_type: "opk", hemisphere: path.split(".")[0], region_id: region[path], duration_s: 60, object: "pattern:stripes", ...extra });
  const template = (steps: unknown[]) => yael("/v1/templates", { method: "POST", body: { clinic_id: ids.clinic, name: "With OPK", description: null, weeks: 2, sessions_per_week: 1, setting: "clinic", visibility: "clinic", steps } });
  const launch = async (psid: string) => (await yael(`/v1/planned-sessions/${psid}/launch`, { method: "POST" })).body.launch;
  const play = (psid: string, step: string, extra: Record<string, unknown> = {}) =>
    yael("/v1/opk-views", { method: "POST", body: { client_view_id: uuidv7(), planned_session_id: psid, assignment_step_id: step, started_at: "2026-12-22T10:00:00.000Z", ended_at: "2026-12-22T10:01:00.000Z", watched_s: 60, completed: true, ...extra } });

  beforeAll(async () => {
    env = await setupApi();
    ids = await seedClinics(env.db);
    const y = await staffClient(env, "yael@synthetic.test", "Yael Bar");
    yael = y.api;
    await addMember(env.db, y.userId, ids.org, ids.clinic, "therapist");
    for (const r of (await env.db.query<{ id: string; path: string }>(`SELECT id, path FROM app.brain_region WHERE kind IN ('sublobe', 'lobe', 'area')`)).rows) region[r.path] = r.id;
    patient = randomUUID();
    await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1,$2,'Noa','Levi','2018-03-01','pending_consent')`, [patient, ids.clinic]);
    await env.db.query(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1,$2)`, [patient, y.userId]);
    const g = await yael(`/v1/patients/${patient}/guardians`, { method: "POST", body: { full_name: "Miri Levi", relationship: "mother", is_legal_guardian: true, phone: "+972 50 000 0000", preferred_locale: "he" } });
    await yael(`/v1/patients/${patient}/consents`, { method: "POST", body: { guardian_id: g.body.id, signer_name: "Miri Levi", locale: "he", decisions: { treatment: "granted", home_program: "granted", research_deidentified: "withdrawn" } } });
  });
  afterAll(async () => env?.close());

  it("a template holds games and OPK steps, and gives an OPK step back as it was built", async () => {
    const res = await template([game(), opk("left.frontal.dlpfc"), opk("right.subcortical.pons", { object: "pictures:arrows", bg_type: "solid", monochrome: false, duration_s: 15 })]);
    expect(res.status).toBe(201);
    const t = res.body.template;
    expect(t.steps.map((s: { step_type: string }) => s.step_type)).toEqual(["game", "opk", "opk"]);
    // Black and white unless switched off; nothing of a game on it.
    expect(t.steps[1]).toEqual({ id: expect.any(String), ordinal: 2, step_type: "opk", hemisphere: "left", region_id: region["left.frontal.dlpfc"], duration_s: 60, object: "pattern:stripes", bg_type: null, monochrome: true, tones_enabled: false });
    expect(t.steps[2]).toMatchObject({ hemisphere: "right", object: "pictures:arrows", bg_type: "solid", monochrome: false, duration_s: 15 });
    expect(t.games).toEqual(["tunnel-rush"]);
    expect(t.items).toEqual([{ kind: "game", game_id: "tunnel-rush" }, { kind: "opk", object: "pattern:stripes", region_id: region["left.frontal.dlpfc"] }, { kind: "opk", object: "pictures:arrows", region_id: region["right.subcortical.pons"] }]);
  });

  it("refuses an OPK step that does not fit the table or the side", async () => {
    const bad = async (step: unknown) => (await template([step])).body;
    // A region on the other side, a region the OPK table has no row for, and pictures that belong to the other side.
    expect((await bad(opk("left.frontal.dlpfc", { hemisphere: "right" }))).issues).toEqual([{ path: "steps.0.region_id", code: "region_side" }]);
    expect((await bad({ ...opk("left.frontal.dlpfc"), region_id: region["left.frontal"] })).issues).toEqual([{ path: "steps.0.region_id", code: "region_not_for_opk" }]);
    expect((await bad({ ...opk("left.frontal.dlpfc"), region_id: region["left.frontal.ba9"] })).issues).toEqual([{ path: "steps.0.region_id", code: "region_not_for_opk" }]);
    expect((await bad(opk("left.frontal.dlpfc", { object: "pictures:arrows" }))).issues).toEqual([{ path: "steps.0.object", code: "object_not_for_side" }]);
    expect((await bad(opk("left.frontal.dlpfc", { object: "pattern:nonsense" }))).issues).toEqual([{ path: "steps.0.object", code: "object_not_for_side" }]);
    // Length: 15 seconds to 3 minutes.
    for (const duration_s of [14, 181]) expect((await template([opk("left.frontal.dlpfc", { duration_s })])).status).toBe(400);
    // The database refuses it too, whoever writes the row.
    await expect(env.db.query(`UPDATE app.template_step SET region_id = $1 WHERE step_type = 'opk' AND hemisphere = 'left'`, [region["right.frontal.dlpfc"]])).rejects.toThrow(/step_region_side/);
    await expect(env.db.query(`UPDATE app.template_step SET game_params = '{}' WHERE step_type = 'opk'`)).rejects.toThrow(/step_mode_fields/);
    await expect(env.db.query(`UPDATE app.template_step SET duration_s = NULL WHERE step_type = 'opk'`)).rejects.toThrow(/step_mode_fields/);
  });

  it("the patient's OPK speed is off by default, and above 3 Hz it is saved only when confirmed", async () => {
    const get = async () => (await yael(`/v1/patients/${patient}`)).body.patient;
    expect(await get()).toMatchObject({ opk_speed_hz: null, opk_fixation: false, difficulty_level: null, opk_speed_confirmed_at: null });
    expect((await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: 11 } })).status).toBe(400);
    expect((await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: 3.5 } })).body).toEqual({ error: "opk_speed_unconfirmed" });
    // Half steps only, and nothing new above 4 Hz, confirmed or not (ADR 0071).
    for (const hz of [0, 0.25, 2.3]) expect((await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: hz } })).status).toBe(400);
    for (const hz of [4.5, 6]) expect((await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: hz, opk_speed_confirmed: true } })).body).toEqual({ error: "opk_speed_too_fast" });
    expect((await get()).opk_speed_hz).toBeNull();
    const fast = (await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: 3.5, opk_speed_confirmed: true, opk_fixation: true, difficulty_level: 4 } })).body.patient;
    expect(fast).toMatchObject({ opk_speed_hz: 3.5, opk_fixation: true, difficulty_level: 4, opk_speed_confirmed_by_name: "Yael Bar" });
    expect(fast.opk_speed_confirmed_at).toBeTruthy();
    // Saving the form again with the same speed asks for nothing and keeps the confirmation.
    const again = (await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: 3.5, given_name: "Noa" } })).body.patient;
    expect(again.opk_speed_confirmed_at).toBe(fast.opk_speed_confirmed_at);
    // A speed of 3 Hz or less carries no confirmation; Off clears the speed.
    expect((await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: 0.5 } })).body.patient).toMatchObject({ opk_speed_hz: 0.5, opk_speed_confirmed_at: null, opk_speed_confirmed_by_name: null });
    expect((await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: null } })).body.patient.opk_speed_hz).toBeNull();
    // A faster speed from before ADR 0071 is kept when the form is saved again, and cannot be chosen once left.
    await env.db.query(`UPDATE app.patient SET opk_speed_hz = 6, opk_speed_confirmed_at = now(), opk_speed_confirmed_by = (SELECT id FROM app.app_user LIMIT 1) WHERE id = $1`, [patient]);
    expect((await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: 6, given_name: "Noa" } })).body.patient.opk_speed_hz).toBe(6);
    await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: null } });
    // The database keeps the rule whoever writes.
    await expect(env.db.query(`UPDATE app.patient SET opk_speed_hz = 9 WHERE id = $1`, [patient])).rejects.toThrow(/patient_opk_speed_confirmed/);
    await expect(env.db.query(`UPDATE app.patient SET opk_speed_hz = 2.3 WHERE id = $1`, [patient])).rejects.toThrow(/patient_opk_speed_hz_check/);
  });

  let sessions: string[] = [];
  let steps: Array<{ id: string; step_type: string }> = [];
  it("while OPK is off for the patient, sessions leave the OPK steps out and say so", async () => {
    const a = await yael(`/v1/patients/${patient}/assignment`, {
      method: "POST",
      body: { template_id: null, name: "With OPK", weeks: 1, sessions_per_week: 3, setting: "clinic", start_date: "2026-11-02", steps: [opk("left.subcortical.basal_ganglia_direct", { object: "shape:disc", duration_s: 45 }), opk("right.subcortical.cerebellum", { monochrome: false })] },
    });
    expect(a.status).toBe(201);
    sessions = a.body.assignment.sessions.map((s: { id: string }) => s.id);
    steps = a.body.assignment.steps;
    const pkg = await launch(sessions[0]!);
    expect(pkg.steps).toEqual([]);
    expect(pkg.opk_left_out).toBe(2);
    // Nothing is recorded for a step that is not played… and a play sent anyway is still kept (never dropped).
  });

  it("with a speed set, the launch carries the table's row for the side and region and the patient's settings", async () => {
    await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: 2.5, opk_fixation: true } });
    const pkg = await launch(sessions[0]!);
    expect(pkg.opk_left_out).toBeUndefined();
    expect(pkg.steps.map((s: { kind: string }) => s.kind)).toEqual(["opk", "opk"]);
    // Left basal ganglia, direct pathway: warm, 10 across, three directions; the row allows both backgrounds, so textured.
    expect(pkg.steps[0]).toEqual({
      kind: "opk", assignment_step_id: steps[0]!.id, ordinal: 1, done: false,
      opk: { object: "shape:disc", region: "left.subcortical.basal_ganglia_direct", region_label: expect.any(String), side: "left", duration_s: 45, monochrome: true,
             bg_temperature: "warm", bg_type: "textured", objects_across: 10, directions: ["rtl", "bldtr", "btt"], hz: 2.5, fixation: true },
    });
    // The right cerebellum is crossed: warm, 10 across.
    expect(pkg.steps[1].opk).toMatchObject({ side: "right", bg_temperature: "warm", objects_across: 10, directions: ["trdbl"], monochrome: false });
    expect(pkg.steps[0].ticket).toBeUndefined();
  });

  it("a play is recorded once, with what was shown, and the session closes when every step is played", async () => {
    const first = await play(sessions[0]!, steps[0]!.id, { watched_s: 45 });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ outcome: "accepted", planned_session_status: "in_progress" });
    // A game or video upload for this step is refused: the step is an OPK.
    expect((await yael("/v1/video-views", { method: "POST", body: { client_view_id: uuidv7(), planned_session_id: sessions[0], assignment_step_id: steps[1]!.id, video_id: randomUUID(), video_version: 1, started_at: "2026-12-22T10:00:00.000Z", ended_at: "2026-12-22T10:01:00.000Z", watched_s: 60, completed: true } })).body).toEqual({ error: "step_mismatch" });
    // Stopped early: recorded as not finished, with the seconds actually shown.
    const second = await play(sessions[0]!, steps[1]!.id, { watched_s: 20, completed: false });
    expect(second.body).toMatchObject({ outcome: "accepted", planned_session_status: "done" });
    const rows = (await env.db.query(`SELECT video_id, video_version, watched_s, completed, opk FROM app.video_view WHERE planned_session_id = $1 ORDER BY watched_s DESC`, [sessions[0]])).rows;
    expect(rows).toEqual([
      { video_id: null, video_version: null, watched_s: 45, completed: true, opk: { object: "shape:disc", bg_type: null, side: "left", monochrome: true, region: "left.subcortical.basal_ganglia_direct", hz: 2.5, fixation: true } },
      { video_id: null, video_version: null, watched_s: 20, completed: false, opk: { object: "pattern:stripes", bg_type: null, side: "right", monochrome: false, region: "right.subcortical.cerebellum", hz: 2.5, fixation: true } },
    ]);
    // The same play sent again is a duplicate, not a second row.
    const id = uuidv7();
    await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: 1 } });
    const pkg = await launch(sessions[1]!);
    expect(pkg.steps[0].opk.hz).toBe(1);
    expect((await play(sessions[1]!, steps[0]!.id, { client_view_id: id })).status).toBe(201);
    expect((await play(sessions[1]!, steps[0]!.id, { client_view_id: id })).body.outcome).toBe("duplicate");
    expect((await launch(sessions[1]!)).steps.map((s: { done: boolean }) => s.done)).toEqual([true, false]);
  });

  it("turned off again, a session in progress no longer waits for its OPK steps", async () => {
    await yael(`/v1/patients/${patient}`, { method: "PATCH", body: { opk_speed_hz: null } });
    expect((await launch(sessions[1]!)).steps).toEqual([]);
    expect((await launch(sessions[2]!)).opk_left_out).toBe(2);
  });

  it("the seconds shown in clinic sessions count toward the month's minutes, like video watch time", async () => {
    // 45 + 20 seconds in the first session and 60 in the second: each session is rounded up to a whole minute.
    const admin = (await platformAdmin(env)).api;
    const clinic = (await admin("/v1/admin/billing/clinics?month=2026-12")).body.clinics.find((c: { clinic_id: string }) => c.clinic_id === ids.clinic);
    expect(clinic.usage).toMatchObject({ sessions: 2, play_seconds: 125, minutes: 3 });
  });
});

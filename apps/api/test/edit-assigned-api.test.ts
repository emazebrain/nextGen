/** A therapist's edit of a template reaches the running protocols of their patients (ADR 0066). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { uuidv7 } from "../src/ids.ts";
import { planSteps, sameSteps, type LiveStep } from "../src/modules/protocols/reach.ts";
import type { GameStepInput, StepInput } from "../../../packages/contracts/src/index.ts";
import { ADMIN_URL, addMember, platformAdmin, seedClinics, setupApi, staffClient, type Api, type TestEnv } from "./support.ts";

const step = (extra: Partial<GameStepInput> = {}) => ({
  step_type: "game", game_id: "catch-me-if-you-can", session_mode: "timed_lives", duration_s: 300, lives: 3, difficulty_start: 2, hemisphere: "left", timer_position: "left",
  practice: "auto", trial_window_ms: null, game_params: {}, progression: { metric: "accuracy", up_at: 0.8, up_after: 1, down_below: 0.5, down_after: 1 }, monochrome: false, lives_auto: false, region_id: null, tones_enabled: false, ...extra,
}) as GameStepInput;
const other = (extra: Partial<GameStepInput> = {}) => step({ game_id: "peek-peek", session_mode: "lives", duration_s: null, progression: null, ...extra });

describe("pairing edited steps with those in use", () => {
  const live = (s: StepInput, id: string, level = 4): LiveStep => ({ ...s, id, current_difficulty: level, sessions_completed: 3, difficulty_set: false }) as LiveStep;
  it("keeps an unchanged step, also when moved; a level alone is no change", () => {
    const a = live(step(), "a");
    const b = live(other(), "b");
    const p = planSteps([a, b], [other(), step({ difficulty_start: 5 })]);
    expect(p.steps.map((s) => s.keep?.id)).toEqual(["b", "a"]);
    expect(p.dropped).toEqual([]);
  });
  it("replaces a step whose settings changed, and only the same game on the same side", () => {
    const p = planSteps([live(step(), "a"), live(other(), "b")], [step({ duration_s: 120 }), other({ hemisphere: "right" })]);
    expect(p.steps.map((s) => [s.keep?.id, s.replaces?.id])).toEqual([[undefined, "a"], [undefined, undefined]]);
    expect(p.dropped.map((s) => s.id)).toEqual(["b"]);
  });
  it("prefers the unchanged one of two steps with the same game", () => {
    const p = planSteps([live(step(), "a"), live(step({ duration_s: 60 }), "b")], [step({ duration_s: 60 })]);
    expect(p.steps[0]!.keep?.id).toBe("b");
    expect(p.dropped.map((s) => s.id)).toEqual(["a"]);
  });
  it("knows a protocol that differs from the template", () => {
    expect(sameSteps([step({ difficulty_start: 1 })], [step()])).toBe(true);
    expect(sameSteps([step(), step()], [step()])).toBe(false);
    expect(sameSteps([step({ monochrome: true })], [step()])).toBe(false);
  });
});

describe.skipIf(!ADMIN_URL)("editing a protocol patients already have", () => {
  let env: TestEnv;
  let yael: Api;
  let dana: Api;
  let ronit: Api;
  let admin: Api;
  let clinic = "";
  const noa = randomUUID();
  const adam = randomUUID();
  const lia = randomUUID(); // Dana's patient
  let tpl = "";
  const day = new Date().toISOString().slice(0, 10);
  const template = (steps: StepInput[], extra: Record<string, unknown> = {}) => ({ clinic_id: clinic, name: "Attention", description: null, weeks: 1, sessions_per_week: 3, setting: "clinic", visibility: "clinic", steps, ...extra });
  const give = async (api: Api, patient: string, steps: StepInput[], setting = "clinic") => {
    const r = await api(`/v1/patients/${patient}/assignment`, { method: "POST", body: { template_id: tpl, name: "Attention", weeks: 1, sessions_per_week: 3, setting, description: null, start_date: day, steps } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.assignment;
  };
  const running = async (api: Api, patient: string) => (await api(`/v1/patients/${patient}/assignment`)).body.assignments;
  const reach = async (api: Api) => (await api(`/v1/templates/${tpl}/reach`)).body.reach;
  const edit = async (api: Api, steps: StepInput[], extra: Record<string, unknown> = {}) =>
    api(`/v1/templates/${tpl}`, { method: "PUT", body: template(steps, { reach: (await reach(api)).protocols.map((p: { assignment_id: string }) => p.assignment_id), ...extra }) });
  const launch = async (id: string) => {
    const r = await yael(`/v1/planned-sessions/${id}/launch`, { method: "POST" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.launch;
  };
  const result = (pkg: any, i: number, accuracy = 0.9) => {
    const s = pkg.steps[i];
    const nil = { rt_mean_ms: null, rt_median_ms: null, rt_sd_ms: null, rt_min_ms: null, rt_cv: null, left_accuracy: null, right_accuracy: null, left_rt_median_ms: null, right_rt_median_ms: null };
    return {
      ticket: s.ticket,
      envelope: {
        envelope_version: "1", session_id: uuidv7(), game_id: s.game_id, game_version: "0.4.0", demo: false, started_at: new Date(Date.now() - 60_000).toISOString(), ended_at: new Date().toISOString(),
        status: "completed", end_reason: "goal_reached", mode: s.params.session_mode, params: s.params, active_ms: 60_000, paused_ms: 0, lives_start: 3, lives_lost: 0, lives_remaining: 3, life_loss_events: 0,
        difficulty_start: s.params.difficulty, levels: [], std: { trials_total: 10, correct: 9, errors: 1, timeouts: 0, accuracy, ...nil }, metrics: {}, trials: [], practice_completed: false,
      },
    };
  };
  const play = async (pkg: any, i: number) => {
    const r = await yael("/v1/results", { method: "POST", body: result(pkg, i) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  };

  beforeAll(async () => {
    env = await setupApi();
    const c = await seedClinics(env.db);
    clinic = c.clinic;
    const people = { yael: await staffClient(env, "yael@synthetic.test", "Yael Bar"), dana: await staffClient(env, "dana@synthetic.test", "Dana Gal"), ronit: await staffClient(env, "ronit@synthetic.test", "Ronit Manager") };
    ({ yael, dana, ronit } = { yael: people.yael.api, dana: people.dana.api, ronit: people.ronit.api });
    admin = (await platformAdmin(env)).api;
    await addMember(env.db, people.yael.userId, c.org, clinic, "therapist");
    await addMember(env.db, people.dana.userId, c.org, clinic, "therapist");
    await addMember(env.db, people.ronit.userId, c.org, clinic, "clinic_manager");
    for (const [id, name, by] of [[noa, "Noa", people.yael.userId], [adam, "Adam", people.yael.userId], [lia, "Lia", people.dana.userId]] as const) {
      await env.db.query(`INSERT INTO app.patient (id, clinic_id, given_name, family_name, date_of_birth, status) VALUES ($1,$2,$3,'Synthetic','2018-03-01','active')`, [id, clinic, name]);
      await env.db.query(`INSERT INTO app.patient_care_team (patient_id, user_id) VALUES ($1,$2)`, [id, by]);
      await env.db.query(`INSERT INTO app.consent (patient_id, purpose, decision, policy_version, method, captured_by, record_hash) VALUES ($1,'treatment','granted','v1','in_clinic_esign',$2,'\\x00')`, [id, by]);
    }
    tpl = (await yael("/v1/templates", { method: "POST", body: template([step(), other()]) })).body.template.id;
    await give(yael, noa, [step(), other()]);
    await give(yael, noa, [step(), other()], "home");
    await give(yael, adam, [step({ duration_s: 120 }), other()]);
    await give(dana, lia, [step(), other()]);
  }, 60_000);
  afterAll(async () => env?.close());

  it("lists the editor's own patients by name, marks the adjusted one, and gives the rest as a number", async () => {
    const mine = await reach(yael);
    expect(mine.others).toBe(1);
    expect(mine.protocols.map((p: any) => [p.given_name, p.setting, p.differs, p.session_open])).toEqual([["Adam", "clinic", true, false], ["Noa", "clinic", false, false], ["Noa", "home", false, false]]);
    // A manager sees the whole clinic. A colleague may not edit the template, so is shown nothing.
    expect((await reach(ronit)).protocols).toHaveLength(4);
    expect((await reach(ronit)).others).toBe(0);
    expect((await dana(`/v1/templates/${tpl}/reach`)).status).toBe(404);
    expect((await running(yael, noa))[0].can_edit_template).toBe(true);
    expect((await running(dana, lia))[0].can_edit_template).toBe(false);
  });

  it("saves nothing when the editor was not warned about everyone it reaches", async () => {
    const all = (await reach(yael)).protocols.map((p: any) => p.assignment_id);
    for (const sent of [undefined, [], all.slice(1), [...all.slice(1), randomUUID()]]) {
      const r = await yael(`/v1/templates/${tpl}`, { method: "PUT", body: template([step()], sent ? { reach: sent } : {}) });
      expect([r.status, r.body.error]).toEqual([409, "reach_changed"]);
    }
    expect((await yael(`/v1/templates/${tpl}`)).body.template.steps).toHaveLength(2);
    expect((await dana(`/v1/templates/${tpl}`, { method: "PUT", body: template([step()]) })).status).toBe(404);
  });

  it("keeps results and levels, and lets a started session finish with the steps it started with", async () => {
    const before = (await running(yael, noa)).find((a: any) => a.setting === "clinic");
    const first = before.sessions[0].id;
    const pkg = await launch(first);
    expect(pkg.steps.map((s: any) => s.game_id)).toEqual(["catch-me-if-you-can", "peek-peek"]);
    expect((await play(pkg, 0)).progression).toMatchObject({ from: 2, to: 3 });
    expect((await reach(yael)).protocols.find((p: any) => p.assignment_id === before.id).session_open).toBe(true);

    // A shorter first game, the second one gone, a new one last.
    const saved = await edit(yael, [step({ duration_s: 240 }), step({ hemisphere: "right", difficulty_start: 4 })], { name: "Attention plus", weeks: 5 });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const after = (await running(yael, noa)).find((a: any) => a.setting === "clinic");
    expect(after.id).toBe(before.id);
    expect(after.name).toBe("Attention plus");
    expect(after.steps.map((s: any) => [s.game_id, s.hemisphere, s.duration_s, s.current_difficulty])).toEqual([["catch-me-if-you-can", "left", 240, 3], ["catch-me-if-you-can", "right", 300, 4]]);
    // Dates and length stay.
    expect([after.weeks, after.sessions.map((s: any) => s.planned_date)]).toEqual([before.weeks, before.sessions.map((s: any) => s.planned_date)]);
    expect(after.last_change).toMatchObject({ by: "Yael Bar" });

    // The open session: opened again it still has the old second game, and closes when that is played.
    const again = await launch(first);
    expect(again.steps.map((s: any) => [s.game_id, s.done])).toEqual([["catch-me-if-you-can", true], ["peek-peek", false]]);
    expect((await play(again, 1)).planned_session_status).toBe("done");
    // The next one has the new steps.
    const next = await launch(after.sessions[1].id);
    expect(next.steps.map((s: any) => [s.game_id, s.params.hemisphere, s.params.difficulty])).toEqual([["catch-me-if-you-can", "left", 3], ["catch-me-if-you-can", "right", 4]]);
    expect((await env.db.query(`SELECT count(*)::int AS n FROM app.game_session WHERE patient_id = $1`, [noa])).rows[0].n).toBe(2);

    // Home and the adjusted patient changed too; Dana's patient did not.
    expect((await running(yael, noa)).find((a: any) => a.setting === "home").steps.map((s: any) => s.duration_s)).toEqual([240, 300]);
    expect((await running(yael, adam))[0].steps.map((s: any) => [s.duration_s, s.current_difficulty])).toEqual([[240, 2], [300, 4]]);
    expect((await running(dana, lia))[0].steps.map((s: any) => s.game_id)).toEqual(["catch-me-if-you-can", "peek-peek"]);
  });

  it("carries on a level earned in a session that was open during the edit", async () => {
    const a = (await running(yael, noa)).find((x: any) => x.setting === "clinic");
    const pkg = await launch(a.sessions[1].id); // started before this edit, with 240 seconds
    expect((await edit(yael, [step({ duration_s: 200 }), step({ hemisphere: "right" })])).status).toBe(200);
    expect((await play(pkg, 0)).progression).toMatchObject({ from: 3, to: 4 });
    expect((await running(yael, noa)).find((x: any) => x.setting === "clinic").steps[0]).toMatchObject({ duration_s: 200, current_difficulty: 4, sessions_completed: 2 });
    expect((await play(pkg, 1)).planned_session_status).toBe("done");
  });

  it("a session played offline with the steps from before the edit is complete", async () => {
    const a = (await running(yael, noa)).find((x: any) => x.setting === "clinic");
    const third = a.sessions[2].id;
    const pkg = await launch(third);
    // As if the server had never seen it start: the tablet was offline, and synced after the edit.
    await env.db.query(`UPDATE app.planned_session SET status = 'planned', started_at = NULL, steps_as_of = NULL WHERE id = $1`, [third]);
    expect((await edit(yael, [other()])).status).toBe(200);
    // Signing in moved the test's clock ahead of the database's: put the edit after the ticket, as it was.
    await env.db.query(`UPDATE app.assignment_step SET superseded_at = superseded_at + interval '1 hour' WHERE assignment_id = $1 AND superseded_at = (SELECT max(superseded_at) FROM app.assignment_step WHERE assignment_id = $1)`, [a.id]);
    await env.db.query(`UPDATE app.assignment_step SET added_at = added_at + interval '1 hour' WHERE assignment_id = $1 AND removed_at IS NULL AND added_at IS NOT NULL`, [a.id]);
    expect((await play(pkg, 0)).planned_session_status).toBe("in_progress");
    expect((await play(pkg, 1)).planned_session_status).toBe("done");
  });

  it("an edit that only moves steps keeps them; a manager's edit reaches the whole clinic and tells its therapists", async () => {
    expect((await edit(ronit, [other(), step({ hemisphere: "right" })])).status).toBe(200);
    const before = (await running(dana, lia))[0].steps;
    expect((await edit(ronit, [step({ hemisphere: "right" }), other()])).status).toBe(200);
    const after = (await running(dana, lia))[0].steps;
    expect(after.map((s: any) => s.id)).toEqual([before[1].id, before[0].id]);
    const notes = (await dana("/v1/notices")).body.notices;
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatchObject({ kind: "protocol_edited", subject: "Attention", protocols: 1 });
    expect(JSON.stringify(notes)).not.toMatch(/Lia|Synthetic/);
    // The one who made the edit is not told about it.
    expect((await ronit("/v1/notices")).body.notices.every((n: any) => n.protocols > 0 && n.kind === "protocol_edited")).toBe(true);
  });

  it("a protocol that was stopped is left alone", async () => {
    const a = (await running(yael, adam))[0];
    await yael(`/v1/assignments/${a.id}`, { method: "PATCH", body: { status: "cancelled" } });
    expect((await reach(yael)).protocols.map((p: any) => p.given_name)).toEqual(["Noa", "Noa"]);
    expect((await edit(yael, [step()])).status).toBe(200);
    expect((await env.db.query(`SELECT count(*)::int AS n FROM app.assignment_step WHERE assignment_id = $1 AND removed_at IS NULL`, [a.id])).rows[0].n).toBe(2);
  });

  it("the history is append-only, and the system admin is shown no patients", async () => {
    await expect(env.db.query(`UPDATE app.protocol_change SET added = 0`)).rejects.toThrow();
    await expect(env.db.query(`DELETE FROM app.protocol_change`)).rejects.toThrow();
    expect((await admin(`/v1/templates/${tpl}/reach`)).body.reach.protocols).toEqual([]);
  });
});

/**
 * Demo build only (vite --mode demo): an in-browser stand-in for the API, so
 * the whole clinic loop can be clicked through on a tablet with no server:
 * patients and consent → protocols → Today → a session → Progress.
 *
 * It follows the real API's rules where the UI depends on them (consent
 * unlocks sessions; a result is stored once per session id; difficulty moves
 * with the same @emb/progression rules; a planned session is done when every
 * game has a result). It is not a security boundary: no tickets are signed,
 * nothing leaves the browser, and every record is synthetic. State lives in
 * sessionStorage, so closing the tab starts over.
 *
 * Demo rules: any email and a password of 12+ characters sign in; any six
 * digits other than 000000 pass as a code.
 */
import { syntheticGuardian, syntheticPatients } from "@emb/db/synthetic";
import { decide, type Rule } from "@emb/progression";
import { ageBand, isAdult, isGameStep, isOpkStep, isVideoStep, regionCatalog, resolveRegion, scheduleDates, seededIndex, type LaunchOpkStep, type OpkViewInput } from "@emb/contracts";
import { bgTypeFor, defaultObjectFor, opkSettingFor, speedNeedsConfirmation, speedOffered } from "@emb/opk";
import { demoRegions } from "./regions.ts";
import { timerPositionFor, timerShown } from "@emb/session-rules";
import type {
  AssignmentView,
  ConsentState,
  GameSessionView,
  GuardianView,
  LaunchPackage,
  PatientDetail,
  PatientListItem,
  ProgressionDecisionView,
  BrainRegion,
  GameStepInput,
  LaunchStep,
  StepInput,
  StepItem,
  TemplateDetail,
  TodayItem,
  VideoSummary,
  VideoViewInput,
} from "@emb/contracts";
import { GAMES, findGame } from "../games/registry.ts";
import { caseloadSummary, type PlannedInput } from "@emb/metrics";
import { challengeDemo } from "./challenge.ts";
import { BASIC, MELILLO, statement, stepProgress, type Discount, type PriceList } from "@emb/billing";
import type { ClinicDiscount } from "../api/billing.ts";

const KEY = "emb.demo.v3";
const DAY = 86_400_000;
const ME = "0192f3a0-0000-7000-8000-0000000000a1";
const CLINIC_A = "0192f3a0-0000-7000-8000-00000000c11a";
const CLINIC_B = "0192f3a0-0000-7000-8000-00000000c11b";

type Auth = { email: string | null; name: string; mfa: boolean; stage: "out" | "pending_2fa" | "in" };
interface Patient extends Omit<PatientDetail, "can_play" | "guardians" | "consents" | "care_team" | "consent_requests" | "consent_all_guardians" | "work_side" | "needs_guardian" | "is_adult" | "email" | "opk_speed_hz" | "opk_speed_confirmed_by_name" | "opk_speed_confirmed_at" | "opk_fixation" | "difficulty_level"> {
  /** OPK and Resilience settings (ADR 0044); absent = OPK off, no fixation, no level. */
  opk_speed_hz?: number | null;
  opk_speed_confirmed_by_name?: string | null;
  opk_speed_confirmed_at?: string | null;
  opk_fixation?: boolean;
  difficulty_level?: number | null;
  consent_all_guardians?: boolean;
  /** Absent = a guardian is needed (every seeded patient). */
  needs_guardian?: boolean;
  work_side?: "left" | "right" | null;
  guardianIds: string[];
  legal: Record<string, boolean>;
  relationship: Record<string, GuardianView["relationship"]>;
}
interface Guardian extends Omit<GuardianView, "relationship" | "is_legal_guardian" | "consented"> {}
interface Consent extends ConsentState {
  patient_id: string;
}
interface Assignment extends Omit<AssignmentView, "steps" | "sessions"> {
  patient_id: string;
  clinic_id: string;
  steps: Array<AssignmentView["steps"][number]>;
  sessions: Array<AssignmentView["sessions"][number]>;
}
interface GameRow extends GameSessionView {
  patient_id: string;
  assignment_step_id: string | null;
}
interface Decision extends ProgressionDecisionView {
  patient_id: string;
}
interface Db {
  auth: Auth;
  patients: Patient[];
  guardians: Guardian[];
  consents: Consent[];
  templates: TemplateDetail[];
  assignments: Assignment[];
  games: GameRow[];
  decisions: Decision[];
  /** The video library (ADR 0018); file_url points at the bundled synthetic clips or an uploaded blob. */
  videos: Array<VideoSummary & { file_url: string | null }>;
  views: Array<VideoViewInput | OpkViewInput>;
  seq: number;
}

// ------------------------------------------------------------------ ids and dates

let counter = 0;
/** UUIDv7-shaped ids (time-ordered), like the device and server use. */
function uid(at = Date.now()): string {
  counter = (counter + 1) % 0xfff;
  const ms = at.toString(16).padStart(12, "0");
  const rand = Array.from({ length: 15 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${ms.slice(0, 8)}-${ms.slice(8, 12)}-7${counter.toString(16).padStart(3, "0")}-a${rand.slice(0, 3)}-${rand.slice(3, 15)}`;
}
const isoDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const today = () => isoDay(Date.now());

// ------------------------------------------------------------------ seed (synthetic only)

const PROGRESSION: Rule = { metric: "accuracy", up_at: 0.8, up_after: 2, down_below: 0.5, down_after: 1 };
function step(s: Partial<GameStepInput>): GameStepInput {
  return {
    game_id: "catch-me-if-you-can",
    session_mode: "timed_lives",
    duration_s: 180,
    lives: 3,
    difficulty_start: 2,
    hemisphere: "left",
    timer_position: "right", // opposite the hemisphere (ADR 0008)
    practice: "auto",
    trial_window_ms: null,
    game_params: {},
    progression: PROGRESSION,
    ...s,
  };
}

function seed(): Db {
  const db: Db = { auth: { email: null, name: "Yael Bar", mfa: false, stage: "out" }, patients: [], guardians: [], consents: [], templates: [], assignments: [], games: [], decisions: [], videos: seedVideos(), views: [], seq: 0 };
  const add = (clinic: string, p: ReturnType<typeof syntheticPatients>[number], n: number) => {
    const id = uid(Date.now() - 400 * DAY + n * 1000);
    const g = syntheticGuardian(p, 1000 + n);
    const gid = uid(Date.now() - 400 * DAY + n * 1000 + 1);
    db.guardians.push({ id: gid, full_name: g.full_name, email: null, phone: g.phone, address: null, preferred_locale: p.preferred_locale, has_portal_account: false });
    db.patients.push({
      id,
      clinic_id: clinic,
      given_name: p.given_name,
      family_name: p.family_name,
      date_of_birth: p.date_of_birth,
      preferred_locale: p.preferred_locale,
      status: p.status === "active" || p.status === "inactive" ? p.status : p.status === "consent_legacy" ? "consent_legacy" : "pending_consent",
      sex: null,
      handedness: null,
      alert: null,
      colour_vision_deficiency: false,
      archived: false,
      guardianIds: [gid],
      legal: { [gid]: true },
      relationship: { [gid]: g.relationship },
    });
    if (p.status === "active" || p.status === "inactive") {
      db.consents.push({ patient_id: id, purpose: "treatment", decision: "granted", signed_at: new Date(Date.now() - 300 * DAY).toISOString(), signer_name: g.full_name, guardian_name: g.full_name, captured_by_name: "Yael Bar" });
    }
    return id;
  };
  syntheticPatients(14, { seed: 7, locale: "mixed" }).forEach((p, n) => add(CLINIC_A, p, n));
  syntheticPatients(5, { seed: 8, locale: "he" }).forEach((p, n) => add(CLINIC_B, p, 100 + n));

  const starter: TemplateDetail = {
    id: uid(Date.now() - 200 * DAY),
    name: "Visual attention starter",
    description: "Two short rounds of Catch Me If You Can, one per hemisphere.",
    weeks: 4,
    sessions_per_week: 2,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["catch-me-if-you-can", "catch-me-if-you-can"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [
      { ...step({}), id: uid(), ordinal: 1 },
      { ...step({ session_mode: "timed", duration_s: 120, lives: null, hemisphere: "right", timer_position: "left" }), id: uid(), ordinal: 2 },
    ],
  };
  const discrimination: TemplateDetail = {
    id: uid(Date.now() - 199 * DAY),
    name: "Visual discrimination",
    description: "Finding smaller and smaller colour differences, with a time limit per board.",
    weeks: 6,
    sessions_per_week: 3,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["catch-me-if-you-can"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [{ ...step({ session_mode: "lives", duration_s: null, lives: 5, difficulty_start: 3, trial_window_ms: 8000 }), id: uid(), ordinal: 1 }],
  };
  const memory: TemplateDetail = {
    id: uid(Date.now() - 198 * DAY),
    name: "Memory and search",
    description: "Peek Peek: remember where the pictures hide, then find every copy. Hearts are set per board.",
    weeks: 6,
    sessions_per_week: 2,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["peek-peek"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [
      {
        ...step({ game_id: "peek-peek", duration_s: 360, lives: null, lives_auto: true, difficulty_start: 3, game_params: { pack: "marine", control_trials: true, hidden_count: false, study_time_s: 0 } }),
        id: uid(),
        ordinal: 1,
      },
    ],
  };
  const sequencing: TemplateDetail = {
    id: uid(Date.now() - 197 * DAY),
    name: "Order and rules",
    description: "Orbital Order: tap the planets in order, skip one colour, and keep up when the rule changes.",
    weeks: 6,
    sessions_per_week: 2,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["orbital-order"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [
      {
        ...step({ game_id: "orbital-order", session_mode: "lives", duration_s: null, lives: 5, difficulty_start: 2, game_params: { glyph_type: "digits", rule_visible: "on_request", motor_baseline: true, max_rule_trials: 24, neon: false } }),
        id: uid(),
        ordinal: 1,
      },
    ],
  };
  const steering: TemplateDetail = {
    id: uid(Date.now() - 196 * DAY),
    name: "Steady steering",
    description: "Tunnel Rush: steer a rolling tunnel so the objects miss the ship. Two minutes, timed.",
    weeks: 6,
    sessions_per_week: 2,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["tunnel-rush"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [
      {
        ...step({ game_id: "tunnel-rush", session_mode: "timed", duration_s: 120, lives: null, difficulty_start: 2, game_params: { lanes: 8, ship_mode: "fixed", object_type: "shapes", object_orientation: "upright", rotation: "none", spin_speed: 14, progressive: true } }),
        id: uid(),
        ordinal: 1,
      },
    ],
  };
  const parking: TemplateDetail = {
    id: uid(Date.now() - 195 * DAY),
    name: "Plan the way out",
    description: "Beep Beep: slide the vehicles to free the hero. Eight minutes, with a move budget per board.",
    weeks: 6,
    sessions_per_week: 2,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["beep-beep"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [
      {
        ...step({ game_id: "beep-beep", session_mode: "timed_lives", duration_s: 480, lives: 3, difficulty_start: 2, game_params: { hint_button: true, show_answer_on_miss: true, undo: true } }),
        id: uid(),
        ordinal: 1,
      },
    ],
  };
  const rhythm: TemplateDetail = {
    id: uid(Date.now() - 194 * DAY),
    name: "Listen and play",
    description: "Echo Keys: tap each piano key as its note arrives; spiky balls must be left alone. Five minutes, timed.",
    weeks: 6,
    sessions_per_week: 2,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["echo-keys"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [
      {
        ...step({ game_id: "echo-keys", session_mode: "timed", duration_s: 300, lives: null, difficulty_start: 2, game_params: { go_no_go: true, key_count: 0 } }),
        id: uid(),
        ordinal: 1,
      },
    ],
  };
  const bounce: TemplateDetail = {
    id: uid(Date.now() - 192 * DAY),
    name: "Bounce and clear",
    description: "Block Crasher: move the paddle to bounce the ball and clear the brick boards. Five minutes, timed.",
    weeks: 6,
    sessions_per_week: 2,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["block-crasher"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [
      {
        ...step({ game_id: "block-crasher", session_mode: "timed", duration_s: 300, lives: null, difficulty_start: 2, game_params: { specials: true, special_rate: -1, paddle_assist: 0 } }),
        id: uid(),
        ordinal: 1,
      },
    ],
  };
  const breakVideo = db.videos[0]!;
  const steerAndWatch: TemplateDetail = {
    id: uid(Date.now() - 191 * DAY),
    name: "Steer, watch, play",
    description: "Tunnel Rush, a short video, then Block Crasher. Videos are chosen from the library by brain region.",
    weeks: 4,
    sessions_per_week: 2,
    setting: "clinic",
    visibility: "platform",
    version: 1,
    owner_name: null,
    can_edit: false,
    games: ["tunnel-rush", "block-crasher"],
    items: [],
    clinic_id: null,
    organization_id: null,
    steps: [
      { ...step({ game_id: "tunnel-rush", session_mode: "timed", duration_s: 120, lives: null, progression: null }), id: uid(), ordinal: 1 },
      { step_type: "video", video_id: breakVideo.id, id: uid(), ordinal: 2 },
      { ...step({ game_id: "block-crasher", session_mode: "timed", duration_s: 120, lives: null, progression: null }), id: uid(), ordinal: 3 },
    ],
  };
  db.templates.push(starter, discrimination, memory, sequencing, steering, parking, rhythm, bounce, steerAndWatch);
  for (const t of db.templates) t.items = itemsOf(db, t.steps);

  const byName = (a: Patient, b: Patient) => a.family_name.localeCompare(b.family_name) || a.given_name.localeCompare(b.given_name);
  const active = db.patients.filter((p) => p.clinic_id === CLINIC_A && p.status === "active").sort(byName);
  active.slice(0, 4).forEach((p, n) => assign(db, p, starter, isoDay(Date.now() - (n === 3 ? 2 : 0) * DAY)));
  history(db);
  return db;
}

function assign(db: Db, p: Patient, t: { id: string | null; name: string; weeks: number; sessions_per_week: number; setting: TemplateDetail["setting"]; steps: StepInput[] }, start: string, status: Assignment["status"] = "active") {
  const a: Assignment = {
    id: uid(),
    patient_id: p.id,
    clinic_id: p.clinic_id,
    name: t.name,
    template_id: t.id,
    start_date: start,
    weeks: t.weeks,
    sessions_per_week: t.sessions_per_week,
    setting: t.setting,
    status,
    assigned_by_name: "Yael Bar",
    steps: t.steps.map((s, i) => ({
      ...strip(s),
      id: uid(),
      ordinal: i + 1,
      current_difficulty: isGameStep(s) ? s.difficulty_start : 3,
      sessions_completed: 0,
    })),
    sessions: scheduleDates(start, t.weeks, t.sessions_per_week).map((s) => ({ id: uid(), seq: s.seq, week: s.week, planned_date: s.date, status: "planned" })),
  };
  db.assignments.push(a);
  return a;
}
function strip(s: StepInput & { id?: string; ordinal?: number }): StepInput {
  const { id: _i, ordinal: _o, ...rest } = s as StepInput & { id?: string; ordinal?: number };
  return rest;
}

/** Ella Navon: a finished six-week protocol with 12 sessions, as in seed:dev. */
function history(db: Db) {
  const gid = uid(Date.now() - 50 * DAY);
  db.guardians.push({ id: gid, full_name: "Dan Navon", email: null, phone: "+972 50 000 0999", address: null, preferred_locale: "en", has_portal_account: false });
  const p: Patient = {
    id: uid(Date.now() - 50 * DAY),
    clinic_id: CLINIC_A,
    given_name: "Ella",
    family_name: "Navon",
    date_of_birth: isoDay(Date.now() - 7.5 * 365.25 * DAY),
    preferred_locale: "en",
    status: "active",
    sex: null,
    handedness: null,
    alert: null,
    colour_vision_deficiency: false,
    archived: false,
    guardianIds: [gid],
    legal: { [gid]: true },
    relationship: { [gid]: "father" },
  };
  db.patients.push(p);
  db.consents.push({ patient_id: p.id, purpose: "treatment", decision: "granted", signed_at: new Date(Date.now() - 46 * DAY).toISOString(), signer_name: "Dan Navon", guardian_name: "Dan Navon", captured_by_name: "Yael Bar" });
  const t = db.templates[1]!;
  const a = assign(db, p, { ...t, weeks: 6, sessions_per_week: 2 }, isoDay(Date.now() - 45 * DAY), "completed");
  const s = a.steps[0]!;
  s.current_difficulty = 4;
  s.sessions_completed = 12;
  const acc = [0.66, 0.7, 0.81, 0.84, 0.86, 0.68, 0.72, 0.75, 0.79, 0.83, 0.81, 0.86];
  const rt = [1450, 1400, 1320, 1260, 1200, 1380, 1330, 1300, 1250, 1210, 1230, 1180];
  const jnd = [14, 13, 11, 10, 9, 12, 11, 10.5, 9.5, 9, 9.2, 8.4];
  const anchor = [0.4, 0.45, 0.5, 0.55, 0.6, 0.5, 0.55, 0.58, 0.62, 0.66, 0.64, 0.7];
  const start = Date.now() - 45 * DAY;
  a.sessions.forEach((ps, i) => {
    const ended = start + (i * 3.5 + 0.4) * DAY;
    ps.status = "done";
    ps.planned_date = isoDay(ended);
    const difficulty = i < 5 ? 3 : 4;
    const id = uid(ended);
    db.games.push(row(p.id, s.id, ps.id, ps.seq, "out_of_lives", "lives", difficulty, ended, 240_000 + i * 6000, acc[i]!, rt[i]!, {
      final_jnd: jnd[i],
      min_cleared_delta_e: jnd[i]! + 1.5,
      anchor_first_rate: anchor[i],
      best_streak: 4 + (i % 4),
      highest_level: difficulty + 2,
    }, id));
    if (i === 4) {
      db.decisions.push({ id: uid(ended), game_session_id: id, game_id: "catch-me-if-you-can", decided_at: new Date(ended).toISOString(), action: "up", from_difficulty: 3, to_difficulty: 4, reason: "streak_up", patient_id: p.id });
    }
  });

  // Two sessions of Coming Closer, so the Progress page shows its stop strip. Synthetic and repeatable: the child
  // tends to stop early in the first and is nearer the fit in the second.
  [{ day: 6, lean: -0.13, wide: 0.16 }, { day: 2, lean: -0.05, wide: 0.1 }].forEach((d, n) => {
    let seed = 41 + n * 17;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const dirs = ["rtl", "rtl", "trdbl", "ttb"];
    const stops = Array.from({ length: 22 }, (_, i) => {
      const e = i % 11 === 10 ? null : Math.round((d.lean + (rnd() + rnd() + rnd() - 1.5) * d.wide * 1.6) * 1000) / 1000;
      const c = e === null ? "n" : Math.abs(e) <= 0.1 ? "o" : e < 0 ? "e" : "l";
      return { e, c, w: i % 5 === 3 ? "r" : "a", k: i % 4 === 2 ? "s" : "c", r: 0, d: dirs[i % dirs.length]!, l: 6 + (i % 3) };
    });
    const got = stops.filter((m) => m.e !== null).map((m) => m.e!);
    const mean = got.reduce((x, y) => x + y, 0) / got.length;
    const on = stops.filter((m) => m.c === "o").length;
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const made = row(p.id, null, null, null, "time_up", "timed_lives", 2, Date.now() - d.day * DAY, 300_000, r3(on / stops.length), null, {
      accuracy: r3(on / stops.length),
      depth_error: r3(got.reduce((x, y) => x + Math.abs(y), 0) / got.length),
      depth_bias: r3(mean),
      depth_spread: r3(Math.sqrt(got.reduce((x, y) => x + (y - mean) ** 2, 0) / (got.length - 1))),
      highest_level: 8,
      best_streak: 3,
      stops,
    });
    db.games.push({ ...made, game_id: "coming-closer", hemisphere: "left", trials_total: stops.length, correct: on, errors: stops.length - on });
  });

  // And two of Down They Go, for its card: mostly slips of sorting a picture that matched neither side.
  [{ day: 5, slips: { shown: 46, matches: 34, others: 8, colours: 4, wrong_side: 3, wrong_flick: 1, false_sort: 5, colour_slip: 2, missed: 4 }, rt: 1180, left: [0.94, 1050], right: [0.76, 1320] },
   { day: 1, slips: { shown: 52, matches: 38, others: 9, colours: 5, wrong_side: 2, wrong_flick: 0, false_sort: 4, colour_slip: 2, missed: 2 }, rt: 990, left: [0.95, 930], right: [0.84, 1080] }].forEach((d) => {
    const wrong = d.slips.wrong_side + d.slips.wrong_flick + d.slips.false_sort + d.slips.colour_slip + d.slips.missed;
    const acc = Math.round(((d.slips.shown - wrong) / d.slips.shown) * 1000) / 1000;
    const made = row(p.id, null, null, null, "time_up", "timed_lives", 3, Date.now() - d.day * DAY, 180_000, acc, d.rt, {
      accuracy: acc,
      left_accuracy: d.left[0],
      right_accuracy: d.right[0],
      left_rt_ms: d.left[1],
      right_rt_ms: d.right[1],
      piles: 3,
      highest_level: 13,
      best_streak: 9,
      slips: d.slips,
    });
    db.games.push({ ...made, game_id: "down-they-go", hemisphere: "right", trials_total: d.slips.shown, correct: d.slips.shown - wrong, errors: wrong });
  });
}

function row(
  patient: string,
  stepId: string | null,
  planned: string | null,
  seq: number | null,
  status: GameSessionView["status"],
  mode: GameSessionView["session_mode"],
  difficulty: number,
  ended: number,
  activeMs: number,
  accuracy: number | null,
  rt: number | null,
  metrics: Record<string, unknown>,
  id = uid(ended),
): GameRow {
  const trials = 24;
  const correct = accuracy === null ? 0 : Math.round(trials * accuracy);
  return {
    id,
    counts: true,
    review: null,
    region: null,
    patient_id: patient,
    assignment_step_id: stepId,
    game_id: "catch-me-if-you-can",
    status,
    session_mode: mode,
    difficulty,
    hemisphere: "left",
    monochrome: false,
    started_at: new Date(ended - activeMs).toISOString(),
    ended_at: new Date(ended).toISOString(),
    active_ms: activeMs,
    accuracy,
    rt_median_ms: rt,
    trials_total: trials,
    correct,
    errors: trials - correct,
    lives_lost: 1,
    highest_level: typeof metrics.highest_level === "number" ? metrics.highest_level : null,
    planned_session_id: planned,
    seq,
    metrics,
    assignment_id: null,
    assignment_name: null,
  };
}

// ------------------------------------------------------------------ state

let cache: Db | null = null;
function load(): Db {
  if (cache) return cache;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return (cache = JSON.parse(raw) as Db);
  } catch {
    /* fresh state */
  }
  return (cache = seed());
}
function save() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* in-memory only */
  }
}

// ------------------------------------------------------------------ views

const consentCurrent = (db: Db, pid: string) => {
  const latest = new Map<string, Consent>();
  for (const c of db.consents.filter((c) => c.patient_id === pid).sort((a, b) => a.signed_at.localeCompare(b.signed_at))) latest.set(c.purpose, c);
  return latest;
};
const canPlay = (db: Db, p: Patient) => p.status === "active" && !p.archived && consentCurrent(db, p.id).get("treatment")?.decision === "granted";

/** The patient's own record among the guardians: made on first use, brought up to date afterwards. */
function setOwn(db: Db, p: Patient, email: string | null) {
  p.needs_guardian = false;
  const full_name = `${p.given_name} ${p.family_name}`;
  const own = db.guardians.find((g) => p.guardianIds.includes(g.id) && p.relationship[g.id] === "self");
  if (own) {
    own.full_name = full_name;
    if (email) own.email = email;
    return;
  }
  const gid = uid();
  db.guardians.push({ id: gid, full_name, email, phone: null, address: null, preferred_locale: p.preferred_locale, has_portal_account: false });
  p.guardianIds.push(gid);
  p.legal[gid] = true;
  p.relationship[gid] = "self";
}

function detail(db: Db, p: Patient): PatientDetail {
  const { guardianIds, legal, relationship, ...rest } = p;
  return {
    ...rest,
    can_play: canPlay(db, p),
    consent_all_guardians: p.consent_all_guardians ?? false,
    needs_guardian: p.needs_guardian ?? true,
    is_adult: isAdult(p.date_of_birth),
    email: db.guardians.find((g) => guardianIds.includes(g.id) && relationship[g.id] === "self")?.email ?? null,
    work_side: p.work_side ?? null,
    opk_speed_hz: p.opk_speed_hz ?? null,
    opk_speed_confirmed_by_name: p.opk_speed_confirmed_by_name ?? null,
    opk_speed_confirmed_at: p.opk_speed_confirmed_at ?? null,
    opk_fixation: p.opk_fixation ?? false,
    difficulty_level: p.difficulty_level ?? null,
    care_team: [{ user_id: ME, full_name: "Yael Bar", role: "primary" }],
    guardians: guardianIds
      .map((id) => db.guardians.find((g) => g.id === id))
      .filter((g): g is Guardian => !!g)
      .map((g) => ({ ...g, relationship: relationship[g.id] ?? "parent", is_legal_guardian: legal[g.id] ?? false, consented: consentCurrent(db, p.id).get("treatment")?.signer_name === g.full_name })),
    consents: [...consentCurrent(db, p.id).values()].map(({ patient_id: _p, ...c }) => c),
    consent_requests: [],
  };
}
function listItem(p: Patient): PatientListItem {
  return { id: p.id, clinic_id: p.clinic_id, given_name: p.given_name, family_name: p.family_name, date_of_birth: p.date_of_birth, status: p.status, has_alert: !!p.alert, archived: p.archived };
}
function assignmentView(a: Assignment | undefined): AssignmentView | null {
  if (!a) return null;
  const { patient_id: _p, clinic_id: _c, ...view } = a;
  return { ...view, can_edit_template: !!a.template_id };
}
const runningAll = (db: Db, pid: string) => db.assignments.filter((a) => a.patient_id === pid && (a.status === "active" || a.status === "paused"));
/** The running protocols as the API sends them (ADR 0065). */
const runningView = (db: Db, pid: string) => {
  const assignments = runningAll(db, pid).map((a) => assignmentView(a)!);
  return { assignment: assignments[0] ?? null, assignments };
};

type GameAssignmentStep = GameStepInput & { id: string; ordinal: number; current_difficulty: number; sessions_completed: number };

/** Platform parameters for a step (the same shape as the API's buildParams). */
function params(s: GameAssignmentStep, p: Patient) {
  const ns = s.game_id.replace(/-/g, "_");
  const own: Record<string, unknown> = { ...s.game_params };
  if (p.colour_vision_deficiency && findGame(s.game_id)?.manifest.paramsSchema.properties.cvd_mode) own.cvd_mode = true;
  const seed = Math.floor(Math.random() * 2 ** 31);
  // The brain-region filter (spec 2026-11-09): the table's row decides the hemisphere and the game's background.
  const resolved = s.region_id ? resolveRegion(REGION_CATALOG, s.region_id, seed) : null;
  const hemisphere = resolved?.hemisphere ?? s.hemisphere;
  const bg = resolved ? findGame(s.game_id)?.manifest.regionUse?.background : undefined;
  if (resolved && bg) {
    own[bg.temperature] = resolved.param.bg_temperature;
    own[bg.type] = resolved.param.bg_types[seededIndex(seed, "bg", resolved.param.bg_types.length)];
  }
  return {
    session_mode: s.session_mode,
    ...(s.duration_s !== null ? { duration_s: s.duration_s } : {}),
    ...(s.lives_auto ? { lives: "auto" } : s.lives !== null ? { lives: s.lives } : {}),
    difficulty: s.current_difficulty,
    start_level: "from_difficulty",
    hemisphere,
    timer_position: timerPositionFor(hemisphere, timerShown(s.timer_position)),
    ...(resolved ? { region: resolved.param } : {}),
    monochrome: s.monochrome === true && findGame(s.game_id)?.manifest.capabilities.monochrome === true,
    trial_window_ms: s.trial_window_ms,
    practice: s.practice === "auto" ? (s.sessions_completed === 0 ? "on" : "off") : s.practice,
    instructions: s.sessions_completed < 2 ? "always" : "short",
    lang: p.preferred_locale,
    age_band: ageBand(p.date_of_birth, new Date()),
    sound: "off",
    reduce_motion: "os",
    high_contrast: false,
    show_score: true,
    context: "clinic",
    seed,
    input_assist: "none",
    speed_scale: 1,
    ...Object.fromEntries(Object.entries(own).map(([k, v]) => [`${ns}.${k}`, v])),
  };
}

// ------------------------------------------------------------------ routing

/** Clinic discounts of the demo (synthetic), filled on first use. */
const demoDiscounts: ClinicDiscount[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-request-id": crypto.randomUUID() } });
const notFound = () => json({ error: "not_found" }, 404);
const delay = () => new Promise((r) => setTimeout(r, 120 + Math.random() * 180));

function user(a: Auth) {
  const now = new Date().toISOString();
  return { id: ME, email: a.email, name: a.name, emailVerified: true, twoFactorEnabled: a.mfa, createdAt: now, updatedAt: now, image: null };
}

async function handle(path: string, method: string, q: URLSearchParams, body: Record<string, unknown>): Promise<Response> {
  const db = load();
  const a = db.auth;
  await delay();

  // ---- auth
  if (path === "/api/auth/get-session") return json(a.stage === "in" ? { session: { id: "demo", userId: ME, expiresAt: new Date(Date.now() + 36e5).toISOString() }, user: user(a) } : null);
  if (path === "/api/auth/sign-in/email" && method === "POST") {
    const email = String(body.email ?? "");
    if (!email.includes("@") || String(body.password ?? "").length < 12) return json({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" }, 401);
    const local = email.split("@")[0] ?? "yael";
    db.auth = { ...a, email, name: local.length > 1 ? `${local[0]!.toUpperCase()}${local.slice(1)} Bar` : "Yael Bar", stage: a.mfa ? "pending_2fa" : "in" };
    save();
    return a.mfa ? json({ twoFactorRedirect: true, twoFactorMethods: ["totp"] }) : json({ redirect: false, token: "demo", user: user(db.auth) });
  }
  if (path === "/api/auth/sign-out") {
    db.auth = { ...a, stage: "out" };
    save();
    return json({ success: true });
  }
  if (path === "/api/auth/two-factor/enable") {
    if (String(body.password ?? "").length < 12) return json({ code: "INVALID_PASSWORD", message: "Invalid password" }, 400);
    return json({
      totpURI: `otpauth://totp/eMazeBrain:${encodeURIComponent(a.email ?? "demo")}?secret=JBSWY3DPEHPK3PXPDEMOKEY2&issuer=eMazeBrain&digits=6&period=30`,
      backupCodes: ["7KQ2M-XW9PD", "R4T8N-HB2LC", "Z6YV3-QF7KM", "P9D2W-JN5XR", "C3HL8-TM6QV", "W5BX9-KD2PF", "N8RJ4-VC7HZ", "F2MQ6-LX9TB", "H7PK3-ZW4NR", "Q4VD8-BM2JC"],
    });
  }
  if (path === "/api/auth/two-factor/verify-totp" || path === "/api/auth/two-factor/verify-backup-code") {
    const code = String(body.code ?? "");
    const ok = path.endsWith("totp") ? /^\d{6}$/.test(code) && code !== "000000" : code.length >= 6;
    if (!ok) return json({ code: "INVALID_CODE", message: "Invalid code" }, 401);
    db.auth = { ...a, mfa: true, stage: "in" };
    save();
    return json({ token: "demo", user: user(db.auth) });
  }

  // ---- v1: the same entry rules as requireStaffSession
  if (!path.startsWith("/v1/")) return notFound();
  if (a.stage !== "in") return json({ error: "unauthenticated" }, 401);
  if (!a.mfa) return json({ error: "mfa_required" }, 403);
  const parts = path.split("/").filter(Boolean).slice(1); // after "v1"
  const [r0, r1, r2, r3] = parts;
  const findP = (id: string | undefined) => db.patients.find((p) => p.id === id);
  const done = (res: Response) => {
    save();
    return res;
  };

  if (r0 === "me") {
    return json({
      user: { id: ME, email: a.email, name: a.name },
      memberships: [
        { clinic_id: CLINIC_A, organization_id: "org", role: "therapist", clinic_name: "Tel Aviv Child Development Center" },
        { clinic_id: CLINIC_A, organization_id: "org", role: "clinic_manager", clinic_name: "Tel Aviv Child Development Center" },
        { clinic_id: CLINIC_B, organization_id: "org", role: "therapist", clinic_name: "Haifa North Clinic" },
      ],
      // The demo user also manages the video library, so the Videos page can be tried (ADR 0018).
      is_platform_admin: true,
    });
  }

  // Reports, caseload first (reports dashboard design 2026-11-23): the same maths as the API, over the demo data.
  if (r0 === "reports" && method === "GET") {
    const clinic = q.get("clinic");
    const mine = db.patients.filter((p) => !p.archived && (!clinic || p.clinic_id === clinic));
    const now = new Date();
    const dayMs = 86_400_000;
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const today = ymd(now);
    const counted = (pid: string) => db.games.filter((g) => g.patient_id === pid && g.counts !== false);
    const plannedOf = (pid: string) =>
      db.assignments.filter((x) => x.patient_id === pid).flatMap((x) => x.sessions.map((ps) => ({ planned_date: ps.planned_date, location: x.setting === "home" ? ("home" as const) : ("clinic" as const), status: ps.status as PlannedInput["status"] })));
    if (r1 === "caseload") {
      const patients = mine
        .map((p) => {
          const c = caseloadSummary(
            {
              sessions: counted(p.id),
              planned: plannedOf(p.id),
              decisions: db.decisions.filter((d) => d.patient_id === p.id).map((d) => ({ decided_at: d.decided_at, action: d.action })),
              reviewPending: db.games.filter((g) => g.patient_id === p.id && g.review && g.review.decision === null).length,
              hasActiveAssignment: db.assignments.some((x) => x.patient_id === p.id && x.status === "active"),
            },
            GAMES.map((g) => ({ id: g.manifest.id, metrics: g.manifest.metrics })),
            now,
            { today },
          );
          return { patient_id: p.id, given_name: p.given_name, family_name: p.family_name, scores: c.scores, summary: c.summary, week: c.week, difficulty: c.difficulty, last_change: c.lastChange, last_session_at: c.lastSessionAt, reasons: c.reasons };
        })
        .sort((x, y) => y.reasons.length - x.reasons.length);
      return json({ patients });
    }
    const ids = new Set(mine.map((p) => p.id));
    const games = db.games.filter((g) => ids.has(g.patient_id) && g.counts !== false);
    const weekOf = (iso: string) => Math.floor((now.getTime() - Date.parse(iso)) / (7 * dayMs));
    const weekStart = (n: number) => ymd(new Date(now.getTime() - (n * 7 + 6) * dayMs));
    if (r1 === "adherence") {
      const all = mine.flatMap((p) => plannedOf(p.id));
      const weeks = [5, 4, 3, 2, 1, 0].map((n) => {
        const from = weekStart(n);
        const to = ymd(new Date(now.getTime() - n * 7 * dayMs));
        const inWeek = all.filter((ps) => ps.planned_date >= from && ps.planned_date <= to);
        return { week_start: from, planned: inWeek.filter((ps) => ps.status !== "cancelled" && ps.status !== "skipped").length, done_clinic: inWeek.filter((ps) => ps.status === "done").length, done_home: 0 };
      });
      return json({ weeks });
    }
    if (r1 === "overview") {
      const days = Number(q.get("days") ?? 30);
      const inRange = games.filter((g) => Date.parse(g.ended_at) >= now.getTime() - days * dayMs);
      const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((x, y) => x + y, 0) / xs.length) : null);
      const all = mine.flatMap((p) => plannedOf(p.id)).filter((ps) => ps.planned_date > ymd(new Date(now.getTime() - days * dayMs)) && ps.planned_date <= today);
      const doneN = all.filter((ps) => ps.status === "done").length;
      const missedN = all.filter((ps) => ps.status === "missed" || (ps.status === "planned" && ps.planned_date < today)).length;
      return json({
        sessions: inRange.length,
        sessions_this_week: games.filter((g) => weekOf(g.ended_at) === 0).length,
        active_patients: new Set(inRange.map((g) => g.patient_id)).size,
        in_care: mine.length,
        avg_duration_ms: avg(inRange.map((g) => g.active_ms)),
        plan_followed: doneN + missedN === 0 ? null : doneN / (doneN + missedN),
        weekly: [5, 4, 3, 2, 1, 0].map((n) => {
          const w = games.filter((g) => weekOf(g.ended_at) === n);
          return { week_start: weekStart(n), sessions: w.length, avg_duration_ms: avg(w.map((g) => g.active_ms)) };
        }),
      });
    }
    if (r1 === "activity-breakdown") {
      const from = q.get("from");
      const by = new Map<string, number[]>();
      for (const g of games) if (!from || g.ended_at >= from) by.set(g.game_id, [...(by.get(g.game_id) ?? []), g.accuracy ?? NaN]);
      const data = [...by].map(([game_id, acc]) => {
        const real = acc.filter((x) => !Number.isNaN(x));
        return { game_id, count: acc.length, avg_accuracy: real.length ? real.reduce((x, y) => x + y, 0) / real.length : null };
      });
      return json({ data: data.sort((x, y) => y.count - x.count) });
    }
  }

  if (r0 === "clinics" && r2 === "staff") {
    return json({
      staff: [
        { id: ME, full_name: "Yael Bar", email: "yael@synthetic.test", roles: ["therapist", "clinic_manager"] },
        { id: "s2", full_name: "Dana Kaplan", email: "dana@synthetic.test", roles: ["therapist"] },
        { id: "s3", full_name: "Ronit Avraham", email: "ronit@synthetic.test", roles: ["clinic_manager"] },
      ],
    });
  }

  if (r0 === "today") {
    const clinic = q.get("clinic");
    const t = today();
    const from = isoDay(Date.now() - 7 * DAY);
    const items: TodayItem[] = [];
    for (const asg of db.assignments.filter((x) => x.status === "active" && x.setting !== "home" && (!clinic || x.clinic_id === clinic))) {
      const p = findP(asg.patient_id);
      if (!p || p.archived) continue;
      const next = asg.sessions.filter((s) => s.status === "planned" || s.status === "in_progress").sort((x, y) => x.seq - y.seq)[0];
      if (!next || next.planned_date > t || next.planned_date < from) continue;
      items.push({
        planned_session_id: next.id,
        planned_date: next.planned_date,
        seq: next.seq,
        week: next.week,
        total: asg.sessions.filter((s) => s.status !== "cancelled").length,
        patient: { id: p.id, given_name: p.given_name, family_name: p.family_name, date_of_birth: p.date_of_birth, alert: p.alert, can_play: canPlay(db, p) },
        assignment: { id: asg.id, name: asg.name, weeks: asg.weeks },
        games: asg.steps.flatMap((s) => (isGameStep(s) ? [s.game_id] : [])),
        items: itemsOf(db, asg.steps),
      });
    }
    items.sort((x, y) => x.planned_date.localeCompare(y.planned_date) || x.patient.family_name.localeCompare(y.patient.family_name));
    // Demo only: today's sessions get times through the morning, as if set on the calendar; one is left without.
    const slots = ["09:00", "09:45", "10:30", null, "11:15"];
    let slot = 0;
    for (const it of items) it.planned_time = it.planned_date === t ? slots[slot++ % slots.length]! : null;
    return json({ items, review_count: 0 });
  }

  // ---- patients
  if (r0 === "patients" && !r1) {
    if (method === "POST") {
      const clinic = String(body.clinic_id ?? CLINIC_A);
      const dup = db.patients.some(
        (p) => p.clinic_id === clinic && !p.archived && p.given_name.toLowerCase() === String(body.given_name).toLowerCase() && p.family_name.toLowerCase() === String(body.family_name).toLowerCase() && p.date_of_birth === body.date_of_birth,
      );
      if (dup && !body.allow_duplicate) return json({ error: "possible_duplicate" }, 409);
      const id = uid();
      db.patients.push({
        id,
        clinic_id: clinic,
        given_name: String(body.given_name),
        family_name: String(body.family_name),
        date_of_birth: String(body.date_of_birth),
        preferred_locale: (body.preferred_locale as Patient["preferred_locale"]) ?? "he",
        status: "pending_consent",
        sex: (body.sex as Patient["sex"]) ?? null,
        handedness: (body.handedness as Patient["handedness"]) ?? null,
        alert: (body.alert as string) || null,
        colour_vision_deficiency: !!body.colour_vision_deficiency,
        archived: false,
        guardianIds: [],
        legal: {},
        relationship: {},
      });
      // An adult who answers for themself gets a record of their own among the guardians (ADR 0043).
      if (body.needs_guardian === false) setOwn(db, db.patients.at(-1)!, String(body.email ?? ""));
      return done(json({ id }, 201));
    }
    const clinic = q.get("clinic");
    const archived = q.get("archived") === "1";
    const list = db.patients
      .filter((p) => p.archived === archived && (!clinic || p.clinic_id === clinic))
      .sort((x, y) => x.family_name.localeCompare(y.family_name) || x.given_name.localeCompare(y.given_name))
      .map(listItem);
    return json({ patients: list });
  }

  if (r0 === "patients" && r1 && r2 === "deletion") {
    if (method === "POST") return json(r3 ? { ok: true } : { status: "approved" });
    return json({ role: "manager", impact: { sessions: 12, consents: 2, guardians: 2, portal_accounts: 1, protocols: 1, reports: 1, messages: 3, empty_record: false }, request: null });
  }
  if (r0 === "patients" && r1) {
    const p = findP(r1);
    if (!p) return notFound();
    if (!r2) {
      if (method === "PATCH") {
        for (const k of ["given_name", "family_name", "date_of_birth", "preferred_locale", "sex", "handedness", "alert", "colour_vision_deficiency", "consent_all_guardians", "work_side"] as const) {
          if (k in body) (p as unknown as Record<string, unknown>)[k] = body[k] === "" ? null : body[k];
        }
        if (body.needs_guardian === false) setOwn(db, p, typeof body.email === "string" ? body.email : null);
        else if (body.needs_guardian === true) p.needs_guardian = true;
        // OPK speed: above 3 Hz the person who sets it confirms it; the same speed saved again keeps its confirmation.
        if ("opk_speed_hz" in body) {
          const hz = (body.opk_speed_hz as number | null) ?? null;
          if (hz !== (p.opk_speed_hz ?? null)) {
            if (hz !== null && !speedOffered(hz)) return json({ error: "opk_speed_too_fast" }, 422);
            if (speedNeedsConfirmation(hz) && body.opk_speed_confirmed !== true) return json({ error: "opk_speed_unconfirmed" }, 422);
            p.opk_speed_hz = hz;
            p.opk_speed_confirmed_by_name = speedNeedsConfirmation(hz) ? db.auth.name : null;
            p.opk_speed_confirmed_at = speedNeedsConfirmation(hz) ? new Date().toISOString() : null;
          }
        }
        if ("opk_fixation" in body) p.opk_fixation = body.opk_fixation === true;
        if ("difficulty_level" in body) p.difficulty_level = (body.difficulty_level as number | null) ?? null;
        return done(json({ patient: detail(db, p) }));
      }
      return json({ patient: detail(db, p) });
    }
    if (r2 === "archive" || r2 === "restore") {
      p.archived = r2 === "archive";
      return done(json({ ok: true }));
    }
    if (r2 === "guardians") {
      if (method === "POST" && !r3) {
        const gid = uid();
        db.guardians.push({ id: gid, full_name: String(body.full_name), email: (body.email as string) || null, phone: (body.phone as string) || null, address: (body.address as string) || null, preferred_locale: (body.preferred_locale as Guardian["preferred_locale"]) ?? p.preferred_locale, has_portal_account: false });
        p.guardianIds.push(gid);
        p.legal[gid] = !!body.is_legal_guardian;
        p.relationship[gid] = (body.relationship as GuardianView["relationship"]) ?? "parent";
        return done(json({ id: gid }, 201));
      }
      const g = db.guardians.find((x) => x.id === r3);
      if (!g || !p.guardianIds.includes(g.id)) return notFound();
      if (method === "DELETE") {
        p.guardianIds = p.guardianIds.filter((x) => x !== g.id);
        return done(json({ ok: true }));
      }
      Object.assign(g, { full_name: body.full_name ?? g.full_name, email: (body.email as string) || null, phone: (body.phone as string) || null, preferred_locale: body.preferred_locale ?? g.preferred_locale });
      if ("is_legal_guardian" in body) p.legal[g.id] = !!body.is_legal_guardian;
      if ("relationship" in body) p.relationship[g.id] = body.relationship as GuardianView["relationship"];
      return done(json({ ok: true }));
    }
    if (r2 === "consents") {
      if (method === "POST") {
        const gid = body.guardian_id as string | undefined;
        if (gid && !p.legal[gid]) return json({ error: "not_legal_guardian" }, 422);
        const guardian = db.guardians.find((x) => x.id === gid);
        const decisions = Object.entries((body.decisions as Record<string, string | undefined>) ?? {}).filter(([, d]) => d === "granted" || d === "withdrawn");
        if (!decisions.length) return json({ error: "validation", issues: [{ path: ["decisions"], message: "no_decisions" }] }, 422);
        const signedAt = new Date().toISOString();
        for (const [purpose, d] of decisions) {
          const decision = d as Consent["decision"];
          db.consents.push({ patient_id: p.id, purpose: purpose as Consent["purpose"], decision, signed_at: signedAt, signer_name: (body.signer_name as string) ?? guardian?.full_name ?? null, guardian_name: guardian?.full_name ?? null, captured_by_name: a.name });
          // Same as the database trigger: consent for clinic sessions unlocks the patient; withdrawing it locks them again.
          if (purpose === "treatment") {
            if (decision === "granted" && (p.status === "pending_consent" || p.status === "consent_legacy")) p.status = "active";
            if (decision === "withdrawn" && p.status === "active") p.status = "pending_consent";
          }
        }
        return done(json({ patient: detail(db, p) }, 201));
      }
      return json({ consents: db.consents.filter((c) => c.patient_id === p.id).map(({ patient_id: _x, ...c }) => c).reverse() });
    }
    if (r2 === "assignment") {
      if (method === "POST") {
        const places = body.setting === "mixed" ? (["clinic", "home"] as const) : ([body.setting === "home" ? "home" : "clinic"] as const);
        if (body.template_id && runningAll(db, p.id).some((a) => a.template_id === body.template_id && (a.setting === "mixed" || (places as readonly string[]).includes(a.setting)))) return json({ error: "already_assigned" }, 409);
        const steps = (body.steps as StepInput[]) ?? [];
        const made = places.map((setting) => assign(db, p, { id: (body.template_id as string) ?? null, name: String(body.name), weeks: Number(body.weeks), sessions_per_week: Number(body.sessions_per_week), setting, steps }, String(body.start_date)));
        return done(json({ ...runningView(db, p.id), assignment: assignmentView(made[0]), created: made.map((a) => a.id) }, 201));
      }
      return json(runningView(db, p.id));
    }
    if (r2 === "sessions") {
      return json({ sessions: db.games.filter((g) => g.patient_id === p.id).sort((x, y) => y.ended_at.localeCompare(x.ended_at)).map(({ patient_id: _p, assignment_step_id: _s, ...g }) => g) });
    }
    if (r2 === "progression") {
      return json({ decisions: db.decisions.filter((d) => d.patient_id === p.id).sort((x, y) => y.decided_at.localeCompare(x.decided_at)).map(({ patient_id: _p, ...d }) => d) });
    }
    return notFound();
  }

  if (r0 === "assignments" && r1 && method === "PATCH") {
    const asg = db.assignments.find((x) => x.id === r1 && (x.status === "active" || x.status === "paused"));
    if (!asg) return notFound();
    if (body.setting) {
      if (body.setting !== "clinic" && body.setting !== "home") return json({ error: "invalid", issues: [{ path: "setting", code: "invalid_value" }] }, 400);
      if (asg.template_id && runningAll(db, asg.patient_id).some((a) => a.id !== asg.id && a.template_id === asg.template_id && (a.setting === body.setting || a.setting === "mixed"))) return json({ error: "already_assigned" }, 409);
      asg.setting = body.setting;
      return done(json({ patient_id: asg.patient_id, ...runningView(db, asg.patient_id) }));
    }
    asg.status = body.status as Assignment["status"];
    if (asg.status === "cancelled") asg.sessions.forEach((s) => s.status === "planned" && (s.status = "cancelled"));
    return done(json({ patient_id: asg.patient_id, ...runningView(db, asg.patient_id) }));
  }

  // ---- templates
  if (r0 === "templates") {
    if (!r1) {
      if (method === "POST") {
        const steps = (body.steps as StepInput[]).map((s, i) => ({ ...s, id: uid(), ordinal: i + 1 }));
        const t: TemplateDetail = {
          id: uid(),
          name: String(body.name),
          description: (body.description as string) ?? null,
          weeks: Number(body.weeks),
          sessions_per_week: Number(body.sessions_per_week),
          setting: (body.setting as TemplateDetail["setting"]) ?? "clinic",
          visibility: (body.visibility as TemplateDetail["visibility"]) ?? "private",
          version: 1,
          owner_name: a.name,
          can_edit: true,
          games: steps.flatMap((s) => (isGameStep(s) ? [s.game_id] : [])),
          items: itemsOf(db, steps),
          clinic_id: (body.clinic_id as string) ?? CLINIC_A,
          organization_id: (body.organization_id as string) ?? null,
          steps,
        };
        db.templates.push(t);
        return done(json({ template: t }, 201));
      }
      return json({ templates: db.templates.map(({ steps, clinic_id: _c, ...t }) => ({ ...t, items: itemsOf(db, steps) })) });
    }
    const t = db.templates.find((x) => x.id === r1);
    if (!t) return notFound();
    if (method === "DELETE") {
      db.templates = db.templates.filter((x) => x.id !== t.id);
      return done(json({ ok: true }));
    }
    const given = db.assignments.filter((x) => x.template_id === t.id && (x.status === "active" || x.status === "paused"));
    if (r2 === "reach") {
      const key = (xs: StepInput[]) => JSON.stringify(xs.map((s) => (isGameStep(s) ? [s.game_id, s.hemisphere, s.duration_s, s.lives] : isVideoStep(s) ? s.video_id : [s.region_id, s.object])));
      return json({
        reach: {
          protocols: given.flatMap((x) => {
            const p = db.patients.find((y) => y.id === x.patient_id);
            return p ? [{ assignment_id: x.id, patient_id: p.id, given_name: p.given_name, family_name: p.family_name, setting: x.setting, status: x.status, session_open: x.sessions.some((z) => z.status === "in_progress"), differs: key(x.steps) !== key(t.steps), therapists: ["Yael Bar"] }] : [];
          }),
          others: 1,
        },
      });
    }
    if (method === "PUT") {
      const steps = (body.steps as StepInput[]).map((s, i) => ({ ...s, id: uid(), ordinal: i + 1 }));
      Object.assign(t, { name: body.name, description: body.description ?? null, weeks: body.weeks, sessions_per_week: body.sessions_per_week, setting: body.setting, visibility: body.visibility, version: t.version + 1, steps, games: steps.flatMap((s) => (isGameStep(s) ? [s.game_id] : [])), items: itemsOf(db, steps) });
      // Running protocols follow the edit and keep the patient's level in the games that stay (ADR 0066).
      for (const x of given) {
        x.steps = steps.map((s) => {
          const was = isGameStep(s) ? x.steps.find((o) => isGameStep(o) && o.game_id === s.game_id && o.hemisphere === s.hemisphere) : undefined;
          return { ...s, id: was?.id ?? uid(), current_difficulty: was?.current_difficulty ?? (isGameStep(s) ? s.difficulty_start : 3), sessions_completed: was?.sessions_completed ?? 0 };
        });
        x.last_change = { at: new Date().toISOString(), by: a.name };
      }
      return done(json({ template: t }));
    }
    return json({ template: { ...t, items: itemsOf(db, t.steps) } });
  }

  // ---- video library (ADR 0018)
  /** How much a video is used in the demo data: templates and protocols with a step for it, and times watched. */
  const videoUsage = (id: string) => ({
    templates: db.templates.filter((tpl) => tpl.steps.some((st) => isVideoStep(st) && st.video_id === id)).length,
    protocols: db.assignments.filter((a) => a.steps.some((st) => isVideoStep(st) && st.video_id === id)).length,
    views: db.views.filter((w) => "video_id" in w && w.video_id === id).length,
  });
  if (r0 === "brain-regions") return json({ regions: regionsIn(q.get("lang") ?? "en") });
  if (r0 === "videos" && !r1) {
    const lang = q.get("lang") ?? "en";
    const region = REGION_NODES.find((x) => x.id === q.get("region"));
    const words = (q.get("q") ?? "").trim().toLowerCase();
    const code = q.get("code");
    const list = db.videos
      .filter((v) => v.status === "published" || q.get("all") === "1")
      .filter((v) =>
        !region ||
        v.regions.some((r) => {
          // A node and everything under it; a sub-lobe also matches its Brodmann areas, and an area its sub-lobe.
          const t = REGION_CATALOG.byId.get(r.id);
          return r.path === region.path || r.path.startsWith(`${region.path}.`) || t?.sublobe_id === region.id || r.id === region.sublobe_id;
        }),
      )
      .filter((v) => !code || v.regions.some((r) => r.code === code || r.path.split(".")[1] === code))
      .filter((v) => !words || Object.values(v.titles).some((t) => t?.toLowerCase().includes(words)))
      .map((v) => ({ ...localized(v, lang), ...(q.get("all") === "1" ? { audience: v.audience ?? { organization_ids: [], clinic_ids: [] }, usage: videoUsage(v.id), stored_bytes: 38_000_000 + (v.duration_s ?? 0) * 900_000 } : {}) }))
      .sort((x, y) => x.title.localeCompare(y.title));
    return json({ videos: list });
  }
  if (r0 === "videos" && r1 && !r2) {
    const v = db.videos.find((x) => x.id === r1);
    return v ? json({ video: { ...localized(v, q.get("lang") ?? "en"), audience: v.audience ?? { organization_ids: [], clinic_ids: [] }, usage: videoUsage(v.id) } }) : notFound();
  }
  if (r0 === "admin" && r1 === "videos" && r2 && r3 === "convert" && method === "POST") {
    const v = db.videos.find((x) => x.id === r2);
    return v ? json({ video: { ...localized(v, "en"), conversion: "pending" } }) : notFound();
  }
  if (r0 === "staff" && r2 === "deletion") return json({ user: { email: "dana.lev@synthetic.test", full_name: "Dana Lev" }, impact: { patients: 4, clinics: 1, message_threads: 2, tablets: 1, last_manager_of: 0 }, handover: [{ id: "h1", full_name: "Ronit Avraham", patients: 4 }] });
  if (r0 === "staff" && r1 === "deleted") return json({ users: [] });
  if (r0 === "staff" && r1 && !r2 && method === "DELETE") return json({ ok: true, sign_in_removed: true });
  if (r0 === "notices") return json(method === "POST" ? { ok: true } : { notices: [] });
  if (r0 === "admin" && r1 === "videos" && r3 === "impact") {
    const u = videoUsage(r2 ?? "");
    return json({ impact: { templates: u.templates, not_started: Math.ceil(u.protocols / 2), in_progress: Math.floor(u.protocols / 2), clinics: u.protocols ? 2 : 0, organizations: u.protocols ? 1 : 0 } });
  }
  if (r0 === "admin" && r1 === "templates" && r3 === "impact") return json({ impact: { not_started: 3, in_progress: 2, clinics: 2, organizations: 1 } });
  if (r0 === "admin" && r1 === "video-audience-options") {
    return json({
      organizations: [
        { id: "org-1", name: "Synthetic Group", clinics: [{ id: "cl-1", name: "Tel Aviv Child Development Center" }, { id: "cl-2", name: "Haifa Clinic" }] },
        { id: "org-2", name: "Synthetic Centres", clinics: [{ id: "cl-3", name: "Jerusalem Centre" }] },
      ],
    });
  }
  if (r0 === "admin" && r1 === "videos") {
    const lang = q.get("lang") ?? "en";
    const fields = (v: Partial<Db["videos"][number]>) => {
      const yt = String(body.youtube_url ?? "").match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/)?.[1] ?? null;
      const titles = (body.titles ?? {}) as Record<string, string>;
      const descriptions = (body.descriptions ?? {}) as Record<string, string>;
      return {
        source: body.source as "upload" | "youtube",
        youtube_id: body.source === "youtube" ? yt : null,
        titles: Object.fromEntries(Object.entries(titles).filter(([, x]) => x?.trim())),
        descriptions: Object.fromEntries(Object.entries(descriptions).filter(([, x]) => x?.trim())),
        regions: ((body.region_ids ?? []) as string[]).map((id) => REGION_NODES.find((x) => x.id === id)).filter((x): x is BrainRegion => !!x).map(({ id, kind, code, path }) => ({ id, kind, code, path })),
        age_min: (body.age_min as number | null) ?? null,
        age_max: (body.age_max as number | null) ?? null,
        status: (body.status as VideoSummary["status"]) ?? "draft",
        duration_s: (body.duration_s as number | null | undefined) ?? v.duration_s ?? null,
        needs_internet: body.source === "youtube",
        ...(body.audience ? { audience: body.audience as { organization_ids: string[]; clinic_ids: string[] } } : {}),
      };
    };
    if (!r2 && method === "POST") {
      const v = { id: uid(), version: 1, has_file: false, file_url: null, title: "", description: null, ...fields({}) };
      db.videos.push(v);
      return done(json({ video: localized(v, lang) }, 201));
    }
    const v = db.videos.find((x) => x.id === r2);
    if (!v) return notFound();
    if (r3 === "status" && method === "POST") {
      v.status = body.status as VideoSummary["status"];
      return done(json({ video: localized(v, lang) }));
    }
    if (!r3 && method === "DELETE") {
      db.videos.splice(db.videos.indexOf(v), 1);
      return done(json({ ok: true }));
    }
    if (!r3 && method === "PUT") {
      const next = fields(v);
      const media = next.source !== v.source || next.youtube_id !== v.youtube_id;
      Object.assign(v, next, { version: v.version + (media ? 1 : 0) }, next.source === "youtube" ? { has_file: false, file_url: null } : {});
      return done(json({ video: localized(v, lang) }));
    }
  }
  if (r0 === "opk-views" && method === "POST") {
    const view = body as unknown as OpkViewInput;
    const asg = db.assignments.find((x) => x.sessions.some((s) => s.id === view.planned_session_id));
    const ps = asg?.sessions.find((s) => s.id === view.planned_session_id);
    if (!asg || !ps) return notFound();
    if (db.views.some((x) => x.client_view_id === view.client_view_id)) return json({ outcome: "duplicate", planned_session_status: ps.status });
    const st = asg.steps.find((s) => s.id === view.assignment_step_id);
    if (!st || !isOpkStep(st)) return json({ error: "step_mismatch" }, 422);
    if (ps.status !== "planned" && ps.status !== "in_progress") return json({ error: "session_closed" }, 409);
    db.views.push(view);
    ps.status = asg.steps.every((s) => stepDone(db, ps.id, s)) ? "done" : "in_progress";
    return done(json({ outcome: "accepted", planned_session_status: ps.status }, 201));
  }
  if (r0 === "video-views" && method === "POST") {
    const view = body as unknown as VideoViewInput;
    const asg = db.assignments.find((x) => x.sessions.some((s) => s.id === view.planned_session_id));
    const ps = asg?.sessions.find((s) => s.id === view.planned_session_id);
    if (!asg || !ps) return notFound();
    if (db.views.some((x) => x.client_view_id === view.client_view_id)) return json({ outcome: "duplicate", planned_session_status: ps.status });
    const st = asg.steps.find((s) => s.id === view.assignment_step_id);
    if (!st || !isVideoStep(st) || st.video_id !== view.video_id) return json({ error: "step_mismatch" }, 422);
    if (ps.status !== "planned" && ps.status !== "in_progress") return json({ error: "session_closed" }, 409);
    db.views.push(view);
    ps.status = asg.steps.every((s) => stepDone(db, ps.id, s)) ? "done" : "in_progress";
    return done(json({ outcome: "accepted", planned_session_status: ps.status }, 201));
  }

  // ---- sessions
  if (r0 === "planned-sessions" && r2 === "launch") {
    const asg = db.assignments.find((x) => x.sessions.some((s) => s.id === r1));
    const ps = asg?.sessions.find((s) => s.id === r1);
    const p = findP(asg?.patient_id);
    if (!asg || !ps || !p) return notFound();
    if (asg.setting === "home") return json({ error: "home_only" }, 403);
    if (!canPlay(db, p)) return json({ error: "consent_required" }, 409);
    if (asg.status !== "active") return json({ error: "protocol_not_active" }, 409);
    if (ps.status !== "planned" && ps.status !== "in_progress") return json({ error: "session_closed" }, 409);
    ps.status = "in_progress";
    const launch: LaunchPackage = {
      planned_session_id: ps.id,
      seq: ps.seq,
      week: ps.week,
      total: asg.sessions.filter((s) => s.status !== "cancelled").length,
      patient: { id: p.id, given_name: p.given_name, family_name: p.family_name, preferred_locale: p.preferred_locale, alert: p.alert },
      assignment: { id: asg.id, name: asg.name },
      // OPK off for the patient: their OPK steps are left out, and the hand-off screen says so.
      ...(p.opk_speed_hz ? {} : asg.steps.some(isOpkStep) ? { opk_left_out: asg.steps.filter(isOpkStep).length } : {}),
      steps: asg.steps.flatMap((s): LaunchStep[] => {
        if (isOpkStep(s)) return opkLaunch(db, ps.id, s, p);
        if (isVideoStep(s)) {
          const v = db.videos.find((x) => x.id === s.video_id)!;
          const lv = localized(v, p.preferred_locale);
          return [{
            kind: "video",
            assignment_step_id: s.id,
            ordinal: s.ordinal,
            video: { id: v.id, version: v.version, source: v.source, youtube_id: v.youtube_id, title: lv.title, duration_s: v.duration_s, file_url: v.file_url, sha256: null },
            done: stepDone(db, ps.id, s),
          }];
        }
        return [{
          kind: "game",
          assignment_step_id: s.id,
          ordinal: s.ordinal,
          game_id: s.game_id,
          params: params(s, p),
          // Not a real signature: in the demo nothing leaves the browser. The real API signs an Ed25519 ticket.
          ticket: `demo.${btoa(JSON.stringify({ psid: ps.id, asid: s.id, pid: p.id }))}`,
          done: stepDone(db, ps.id, s),
        }];
      }),
    };
    return done(json({ launch }));
  }

  if (r0 === "results" && method === "POST") {
    const env = body.envelope as Record<string, unknown> & { std: Record<string, number | null>; metrics: Record<string, unknown>; params: Record<string, unknown> };
    let claims: { psid: string; asid: string; pid: string };
    try {
      claims = JSON.parse(atob(String(body.ticket).slice(5)));
    } catch {
      return json({ error: "invalid_ticket" }, 422);
    }
    const asg = db.assignments.find((x) => x.steps.some((s) => s.id === claims.asid));
    const found = asg?.steps.find((s) => s.id === claims.asid);
    const ps = asg?.sessions.find((s) => s.id === claims.psid);
    if (!asg || !found || isVideoStep(found) || !ps) return json({ error: "invalid_ticket" }, 422);
    const st = found as GameAssignmentStep;
    const sid = String(env.session_id);
    if (db.games.some((g) => g.id === sid)) return json({ outcome: "duplicate", session_id: sid, progression: null, planned_session_status: ps.status }); // stored once
    const ended = Date.parse(String(env.ended_at)) || Date.now();
    db.games.push({
      ...row(claims.pid, st.id, ps.id, ps.seq, env.status as GameSessionView["status"], env.mode as GameSessionView["session_mode"], Number(env.params.difficulty ?? st.current_difficulty), ended, Number(env.active_ms ?? 0), env.std.accuracy ?? null, env.std.rt_median_ms !== null && env.std.rt_median_ms !== undefined ? Math.round(env.std.rt_median_ms) : null, env.metrics, sid),
      hemisphere: (env.params.hemisphere as "left" | "right") ?? st.hemisphere,
      monochrome: env.params.monochrome === true,
      region: env.params.region ? (({ path, sublobe, drawn, revision }) => ({ path, sublobe, drawn, revision }))(env.params.region as { path: string; sublobe: string; drawn: boolean; revision: number }) : null,
      trials_total: Number(env.std.trials_total ?? 0),
      correct: Number(env.std.correct ?? 0),
      errors: Number(env.std.errors ?? 0),
      lives_lost: Number(env.lives_lost ?? 0),
    });
    let progression: { action: "up" | "down" | "hold"; from: number; to: number } | null = null;
    if (env.status !== "abandoned") {
      st.sessions_completed += 1;
      const hist = db.games
        .filter((g) => g.assignment_step_id === st.id)
        .sort((x, y) => x.ended_at.localeCompare(y.ended_at))
        .map((g) => ({ accuracy: g.accuracy, difficulty: g.difficulty, valid: g.status !== "abandoned" }));
      const d = decide(st.progression, hist, st.current_difficulty);
      progression = { action: d.action, from: d.from, to: d.to };
      if (d.action !== "hold") {
        st.current_difficulty = d.to;
        db.decisions.push({ id: uid(), game_session_id: sid, game_id: st.game_id, decided_at: new Date().toISOString(), action: d.action, from_difficulty: d.from, to_difficulty: d.to, reason: d.reason, patient_id: claims.pid });
      }
    }
    const allIn = asg.steps.every((s) => stepDone(db, ps.id, s));
    ps.status = allIn ? "done" : "in_progress";
    return done(json({ outcome: "accepted", session_id: sid, progression, planned_session_status: ps.status }, 201));
  }

  if (path.startsWith("/v1/admin/challenge/")) {
    const answer = challengeDemo(method, path, body);
    return answer ? json(answer.body, answer.status) : notFound();
  }

  // Billing (platform admin): read-only demo figures, all invented.
  if (path.startsWith("/v1/admin/billing/")) {
    // A statement's id ends with its month.
    const month = (q.get("month") ?? path.match(/-(\d{4}-\d{2})$/)?.[1] ?? new Date().toISOString().slice(0, 7)).slice(0, 7);
    const pk = (id: string, name: string, description: string, price: PriceList, isDefault: boolean, clinics: number) => {
      const v = { id: `${id}-v1`, effective_month: "2026-12", terms_days: 14, price };
      return { id, name, description, state: "active" as const, is_default: isDefault, clinics, current: v, versions: [v] };
    };
    const packages = [pk("pk-basic", "Basic", "Standard price list", BASIC, true, 2), pk("pk-melillo", "Melillo Centers", "Price list for Melillo centres", MELILLO, false, 1)];
    const nowMonth = new Date().toISOString().slice(0, 7);
    const shift = (m: string, n: number) => {
      const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1));
      return d.toISOString().slice(0, 7);
    };
    const span = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
    // Clinic discounts (synthetic): kept for the page's lifetime so adding, stopping and removing can be tried.
    if (demoDiscounts.length === 0) {
      const d = (id: string, clinic_id: string, applies_to: Discount["applies_to"], form: Discount["form"], value: number, first: string, months: number | null, label: string, reason: string, saved: number) => ({
        id, clinic_id, applies_to, form, value, first_month: first, last_month: months === null ? null : shift(first, months - 1), month_count: months, label, reason,
        created_at: `${shift(nowMonth, -1)}-03T09:00:00Z`, created_by_name: "Synthetic Admin", stopped_at: null, stopped_by_name: null, removed_at: null, removed_by_name: null,
        saved_cents: saved, statements: saved ? 1 : 0,
      }) satisfies ClinicDiscount;
      demoDiscounts.push(
        d("dd-1", "bc-1", "licence", "percent", 50, shift(nowMonth, -1), 3, "Launch offer", "Agreed when the clinic joined", 19800),
        d("dd-2", "bc-1", "minutes", "free_units", 200, shift(nowMonth, -1), null, "Welcome minutes", "", 5000),
        d("dd-3", "bc-2", "total", "amount", 5000, shift(nowMonth, 1), 1, "One-time gesture", "Service interruption in the autumn", 0),
        d("dd-4", "bc-3", "home", "free_units", 2, shift(nowMonth, -5), 3, "Two at-home accounts free", "", 16800),
      );
    }
    const running = (clinicId: string) =>
      demoDiscounts
        .filter((d) => d.clinic_id === clinicId && !d.removed_at && d.first_month <= month && (d.last_month === null || d.last_month >= month))
        .map((d) => ({ id: d.id, applies_to: d.applies_to, form: d.form, value: d.value, label: d.label, ...(d.month_count ? { month_index: span(d.first_month, month) + 1, month_count: d.month_count } : {}) }) as Discount);
    const clinic = (id: string, name: string, org: string, pkg: (typeof packages)[number], therapists: number, minutes: number, home: number, notBilled = false) => {
      const st = statement(pkg.current.price, { therapists, minutes, home_accounts: home }, running(id));
      return {
        clinic_id: id, clinic_name: name, organization_name: org, contact_name: null, contact_email: null, contact_phone: null, vat_number: null,
        billing_start: null, not_billed: notBilled, visible_to_clinic: false, month, billed: !notBilled && month >= "2027-01",
        package: { id: pkg.id, name: pkg.name, terms_days: 14, price: pkg.current.price },
        usage: { therapists, sessions: Math.round(minutes / 21), minutes, play_seconds: minutes * 57, home_accounts: home },
        lines: st.lines, total_cents: st.total_cents, step: stepProgress(pkg.current.price, minutes),
        discounts: demoDiscounts.filter((d) => d.clinic_id === id),
      };
    };
    const added = path.match(/^\/v1\/admin\/billing\/clinics\/([^/]+)\/discounts$/);
    if (added && method === "POST") {
      const b = body as unknown as { applies_to: Discount["applies_to"]; form: Discount["form"]; value: number; first_month: string; months: number | null; label: string; reason: string };
      if (demoDiscounts.some((d) => d.clinic_id === added[1] && d.applies_to === b.applies_to && !d.removed_at && d.first_month <= (b.months === null ? "9999-12" : shift(b.first_month, b.months - 1)) && (d.last_month ?? "9999-12") >= b.first_month)) return json({ error: "overlap" }, 409);
      demoDiscounts.push({ id: `dd-${demoDiscounts.length + 1}`, clinic_id: added[1]!, applies_to: b.applies_to, form: b.form, value: b.value, first_month: b.first_month, last_month: b.months === null ? null : shift(b.first_month, b.months - 1), month_count: b.months, label: b.label, reason: b.reason, created_at: new Date().toISOString(), created_by_name: "Synthetic Admin", stopped_at: null, stopped_by_name: null, removed_at: null, removed_by_name: null, saved_cents: 0, statements: 0 });
      return json({ id: demoDiscounts.at(-1)!.id }, 201);
    }
    const changed = path.match(/^\/v1\/admin\/billing\/discounts\/([^/]+)(\/stop)?$/);
    const target = changed && demoDiscounts.find((d) => d.id === changed[1]);
    if (target && changed?.[2] && method === "POST") {
      target.last_month = String(body.last_month);
      target.month_count = span(target.first_month, target.last_month) + 1;
      target.stopped_at = new Date().toISOString();
      target.stopped_by_name = "Synthetic Admin";
      return json({ ok: true });
    }
    if (target && method === "DELETE") {
      target.removed_at = new Date().toISOString();
      target.removed_by_name = "Synthetic Admin";
      return json({ ok: true });
    }
    const clinics = [
      clinic("bc-1", "Synthetic Clinic North", "Synthetic Group", packages[0]!, 4, 1840, 6),
      clinic("bc-2", "Synthetic Clinic South", "Synthetic Group", packages[0]!, 2, 520, 3),
      clinic("bc-3", "Synthetic Centre East", "Synthetic Centres", packages[1]!, 7, 7000, 12),
      clinic("bc-4", "Demo clinic", "Synthetic Group", packages[0]!, 1, 45, 0, true),
    ];
    if (path === "/v1/admin/billing/packages" && method === "GET") return json({ packages });
    const one = path.match(/^\/v1\/admin\/billing\/clinics\/([^/]+)$/);
    const found = one && clinics.find((c) => c.clinic_id === one[1]);
    if (found && method === "GET") {
      const days = Array.from({ length: 12 }, (_, i) => ({ day: `${month}-${String(i * 2 + 2).padStart(2, "0")}`, sessions: 3 + (i % 4), minutes: Math.round(found.usage.minutes / 12) }));
      const therapists = Array.from({ length: found.usage.therapists }, (_, i) => ({ user_id: `bt-${i}`, full_name: `Synthetic Therapist ${i + 1}`, first_day: `${month}-0${(i % 5) + 1}` }));
      return json({ clinic: { ...found, first_billed_month: "2027-01", therapists, days, package_history: [{ effective_month: "2026-12", package_id: found.package.id, package_name: found.package.name }] } });
    }
    // Statements (read-only in the demo): last month is sent, the month before is paid.
    const st = (c: (typeof clinics)[number], m: string, status: string, n: number) => {
      const paid = status === "paid" ? c.total_cents : status === "partly_paid" ? 20000 : 0;
      return {
        id: `st-${c.clinic_id}-${m}`, clinic_id: c.clinic_id, clinic_name: c.clinic_name, organization_name: c.organization_name, month: m,
        state: status === "draft" ? "draft" : "issued", status, number: status === "draft" ? null : `EMB-2027-${String(n).padStart(5, "0")}`,
        package_name: c.package.name, price: c.package.price, terms_days: 14, counts: c.usage, total_cents: c.total_cents, paid_cents: paid, credit_cents: 0,
        balance_cents: c.total_cents - paid, days_overdue: status === "overdue" ? 9 : 0, vat_number: "IL-000000000", calculated_at: `${m}-28T08:00:00Z`,
        issued_at: status === "draft" ? null : `${m}-28T09:00:00Z`, due_date: status === "draft" ? null : `${m}-${status === "overdue" ? "12" : "28"}`, voided_at: null, void_reason: null, previous_total_cents: c.total_cents,
      };
    };
    const statuses = ["partly_paid", "overdue", "issued", "draft"];
    const all = clinics.filter((c) => !c.not_billed).map((c, i) => st(c, month, statuses[i % statuses.length]!, i + 12));
    if (path === "/v1/admin/billing/clinics" && method === "GET") {
      // A month that is over shows its statements; the current month is only an estimate.
      const closed = month < new Date().toISOString().slice(0, 7);
      const first = closed ? "2026-01" : "2027-01";
      return json({
        month, first_billed_month: first, closed,
        clinics: clinics.map((c) => {
          const x = closed ? all.find((k) => k.clinic_id === c.clinic_id) : undefined;
          return { ...c, billed: !c.not_billed && month >= first, statement: x ? { id: x.id, status: x.status, number: x.number, total_cents: x.total_cents, balance_cents: x.balance_cents, due_date: x.due_date } : null };
        }),
      });
    }
    const parts = (x: (typeof all)[number]) => {
      const c = clinics.find((k) => k.clinic_id === x.clinic_id)!;
      return {
        lines: c.lines.map((l, i) => ({ id: `l${i}`, description: null, unit: null, from_minute: null, to_minute: null, ...l })),
        therapists: Array.from({ length: c.usage.therapists }, (_, i) => ({ user_id: `bt-${i}`, full_name: `Synthetic Therapist ${i + 1}`, first_day: `${month}-0${(i % 5) + 1}` })),
        payments: x.paid_cents ? [{ id: "p1", statement_id: x.id, paid_on: `${month}-20`, amount_cents: x.paid_cents, method: "bank_transfer", reference: "TX-1042", note: null, reverses: null, reversed: false, created_at: `${month}-20T10:00:00Z`, number: x.number }] : [],
        credits: [],
      };
    };
    if (path === "/v1/admin/billing/statements" && method === "GET") return json({ statements: q.get("clinic") ? all.filter((x) => x.clinic_id === q.get("clinic")) : all });
    if (path === "/v1/admin/billing/receivables") {
      const owing = all.filter((x) => x.state === "issued" && x.balance_cents > 0);
      return json({
        clinics: owing.map((x) => ({ clinic_id: x.clinic_id, clinic_name: x.clinic_name, organization_name: x.organization_name, balance_cents: x.balance_cents, overdue_cents: x.days_overdue ? x.balance_cents : 0, days_overdue: x.days_overdue, statements: 1 })),
        buckets: { not_due: owing.filter((x) => !x.days_overdue).reduce((n, x) => n + x.balance_cents, 0), d1_30: owing.filter((x) => x.days_overdue).reduce((n, x) => n + x.balance_cents, 0), d31_60: 0, d61: 0 },
        outstanding_cents: owing.reduce((n, x) => n + x.balance_cents, 0), overdue_cents: owing.filter((x) => x.days_overdue).reduce((n, x) => n + x.balance_cents, 0),
      });
    }
    if (path === "/v1/admin/billing/settings" && method === "GET")
      return json({ settings: { first_billed_month: "2027-01", payment_instructions: "Bank transfer to the synthetic account.", remind_before_days: 3, overdue_after_days: 1, follow_up_days: 7, final_notice_days: 14, restrict_days: 21, challenge_price_cents: 200, auto_drafts: true, auto_reminders: true, job_last_run_at: new Date().toISOString(), job_last_result: { drafts: 0, reminders: 2 } } });
    if (/^\/v1\/admin\/billing\/clinics\/[^/]+\/account$/.test(path) && method === "GET")
      return json({ state: path.includes("bc-1") ? "restricted" : "active", events: path.includes("bc-1")
          ? [
              ["restricted", "Two statements unpaid, no reply to the final notice", 0],
              ["active", "Paid in full by bank transfer", 40],
              ["suspended", "No answer for six weeks", 55],
              ["restricted", "Statement unpaid after the final notice", 97],
              ["active", "Trial period ended, billing started", 160],
            ].map(([state, reason, ago], i) => ({ id: `e${i}`, state, reason, created_at: new Date(Date.now() - Number(ago) * 86_400_000).toISOString(), created_by: "Yael Bar" }))
          : [] });
    if (path === "/v1/admin/billing/follow-up" && method === "GET") {
      const row = (c: (typeof clinics)[number], days: number, last: object | null) => ({
        clinic_id: c.clinic_id, clinic_name: c.clinic_name, organization_name: c.organization_name, contact_name: "Synthetic Bookkeeper", contact_phone: "+972 50 000 0000",
        balance_cents: c.total_cents, overdue_cents: c.total_cents, days_overdue: days, repeated: days > 20, last_contact: last,
      });
      return json({
        reminders: [
          { statement_id: "st-bc-3", clinic_id: "bc-3", clinic_name: clinics[2]!.clinic_name, kind: "reminder", month, balance_cents: clinics[2]!.total_cents, days_overdue: 0 },
          { statement_id: "st-bc-2", clinic_id: "bc-2", clinic_name: clinics[1]!.clinic_name, kind: "overdue", month, balance_cents: clinics[1]!.total_cents, days_overdue: 9 },
        ],
        to_call: [row(clinics[1]!, 9, { contacted_on: new Date().toISOString().slice(0, 10), outcome: "no_answer", promised_date: null })],
        awaiting_decision: [row(clinics[0]!, 24, null)],
      });
    }
    if (/^\/v1\/admin\/billing\/clinics\/[^/]+\/contacts$/.test(path) && method === "GET")
      return json({ contacts: [{ id: "k1", contacted_on: new Date().toISOString().slice(0, 10), channel: "call", person: "Synthetic Bookkeeper", outcome: "no_answer", promised_date: null, note: "Left a message", created_at: new Date().toISOString(), created_by: "Yael Bar" }] });
    const oneSt = path.match(/^\/v1\/admin\/billing\/statements\/([^/]+)$/);
    const foundSt = oneSt && all.find((x) => x.id === oneSt[1]);
    if (foundSt && method === "GET") {
      const days = Array.from({ length: 8 }, (_, i) => ({ day: `${month}-${String(i * 3 + 2).padStart(2, "0")}`, sessions: 3 + (i % 4), minutes: Math.round((foundSt.counts.minutes ?? 0) / 8) }));
      const third = Math.floor(foundSt.balance_cents / 3);
      const plan = foundSt.status === "partly_paid" ? { id: "pl1", created_at: new Date().toISOString(), instalments: [0, 1, 2].map((i) => ({ due_date: `2027-0${i + 1}-15`, amount_cents: i === 2 ? foundSt.balance_cents - 2 * third : third, paid: false, late: false })) } : null;
      return json({ statement: { ...foundSt, on_plan: !!plan, plan, ...parts(foundSt), days, notices: foundSt.state === "issued" ? [{ kind: "issued", to_email: "books@synthetic.test", delivered: true, created_at: `${month}-28T09:00:00Z` }] : [] } });
    }
    if (method !== "GET") return json({ ok: true });
  }

  // The clinic's own Billing section, shown as if billing were switched on for the demo clinic. All invented.
  if (path.startsWith("/v1/billing")) {
    const month = new Date().toISOString().slice(0, 7);
    const usage = { therapists: 4, sessions: 88, minutes: 1840, play_seconds: 104_880, home_accounts: 2 };
    const now = statement(BASIC, usage);
    const prev = `${new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7)}`;
    const people = db.patients.slice(0, 2);
    const base = {
      id: "cst-1", clinic_id: "demo", month: prev, state: "issued", status: "partly_paid", number: "EMB-2027-00012", package_name: "Basic", price: BASIC, terms_days: 14, counts: usage,
      total_cents: now.total_cents, paid_cents: 40000, credit_cents: 0, balance_cents: now.total_cents - 40000, days_overdue: 0, vat_number: "IL-000000000", calculated_at: `${month}-01T08:00:00Z`,
      issued_at: `${month}-02T09:00:00Z`, due_date: `${month}-16`, voided_at: null, void_reason: null,
    };
    const payments = [{ id: "p1", statement_id: "cst-1", paid_on: `${month}-05`, amount_cents: 40000, method: "bank_transfer", reference: "TX-1042", note: null, reverses: null, reversed: false, created_at: `${month}-05T10:00:00Z`, number: base.number }];
    const home = people.map((p, i) => ({ id: `h${i}`, patient_id: p.id, given_name: p.given_name, family_name: p.family_name, therapists: ["Yael Bar"], protocol_name: "Attention and balance", setting: i ? "home" : "mixed", from_day: `${prev}-0${i + 3}`, to_day: null, active: true }));
    if (path === "/v1/billing" || path === "/v1/billing/") {
      return json({
        visible: true, clinic_name: "Tel Aviv Child Development Center", not_billed: false, vat_number: "IL-000000000", contact: { name: "Dana Books", email: "books@synthetic.test", phone: null },
        month: { month, package: { id: "pk-basic", name: "Basic", terms_days: 14, price: BASIC }, usage, lines: now.lines, total_cents: now.total_cents, step: stepProgress(BASIC, usage.minutes) },
        statements: [base], payments, credits: [], payment_instructions: "Bank transfer to the synthetic account.",
      });
    }
    if (path === "/v1/billing/statements/cst-1") {
      return json({
        statement: {
          ...base, clinic_name: "Tel Aviv Child Development Center",
          lines: now.lines.map((l, i) => ({ id: `l${i}`, description: null, unit: null, from_minute: null, to_minute: null, ...l })),
          therapists: Array.from({ length: 4 }, (_, i) => ({ user_id: `bt-${i}`, full_name: `Synthetic Therapist ${i + 1}`, first_day: `${prev}-0${i + 1}` })),
          sessions: Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, patient_id: people[i % people.length]?.id ?? null, given_name: people[i % people.length]?.given_name ?? null, family_name: people[i % people.length]?.family_name ?? null, day: `${prev}-${String(i * 4 + 2).padStart(2, "0")}`, play_seconds: 1130 + i * 47, minutes: Math.ceil((1130 + i * 47) / 60) })),
          home, payments, credits: [], payment_instructions: "Bank transfer to the synthetic account.",
        },
      });
    }
    if (path === "/v1/billing/home-accounts") return json({ month: q.get("month") ?? month, fee_cents: 3500, accounts: home });
    if (path === "/v1/billing/home-notice") return json({ adds: false });
    if (method !== "GET") return json({ ok: true });
  }

  return notFound();
}

export function installDemoApi() {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(typeof input === "string" ? new URL(input, location.href) : input, init);
    const url = new URL(req.url);
    const at = url.pathname.search(/\/(api\/auth|v1)\//);
    if (url.origin !== location.origin || at < 0) return real(input, init);
    const upload = url.pathname.match(/\/v1\/admin\/videos\/([^/]+)\/file$/);
    if (upload && req.method === "PUT") return uploadFile(upload[1]!, await req.blob());
    let body: Record<string, unknown> = {};
    if (req.method !== "GET" && req.method !== "HEAD") body = (await req.clone().json().catch(() => ({}))) as Record<string, unknown>;
    return handle(url.pathname.slice(at), req.method, url.searchParams, body);
  };
}

// ------------------------------------------------------------------ video library (ADR 0018)

/** The brain-region tree with stable demo ids, the table's sub-lobes and rows included (migrations 0010 and 0018). */
const REGION_NODES: BrainRegion[] = demoRegions("en");
const REGION_CATALOG = regionCatalog(REGION_NODES);
function regionsIn(lang: string): BrainRegion[] {
  return lang === "en" ? REGION_NODES : demoRegions(lang);
}
const regionRef = (path: string) => {
  const r = REGION_NODES.find((x) => x.path === path)!;
  return { id: r.id, kind: r.kind, code: r.code, path: r.path };
};

function seedVideos(): Db["videos"] {
  const clip = (file: string, en: string, he: string, seconds: number, ages: [number, number], paths: string[]) => ({
    id: uid(Date.now() - 200 * DAY),
    source: "upload" as const,
    youtube_id: null,
    title: en,
    description: null,
    titles: { en, he },
    descriptions: {},
    duration_s: seconds,
    age_min: ages[0],
    age_max: ages[1],
    status: "published" as const,
    version: 2,
    has_file: true,
    needs_internet: false,
    regions: paths.map(regionRef),
    // Synthetic clips bundled with the demo (scripts/make-sample-videos.sh): generated patterns, no people.
    file_url: `./demo-videos/${file}`,
  });
  return [
    clip("colour-shapes.mp4", "Colour shapes", "צורות צבעוניות", 10, [5, 12], ["left.frontal.ba44", "left.frontal.ba46"]),
    clip("spiral-zoom.mp4", "Spiral zoom", "זום ספירלה", 10, [4, 14], ["left.occipital.ba17", "right.occipital.ba17"]),
    clip("growing-dots.mp4", "Growing dots", "נקודות צומחות", 8, [6, 14], ["right.parietal.ba40", "right.subcortical.cerebellum"]),
  ];
}

function pickText(texts: Record<string, string | undefined>, lang: string) {
  for (const l of [lang, "en", "he"]) if (texts[l]) return texts[l]!;
  return Object.values(texts).find(Boolean) ?? "";
}
function localized(v: Db["videos"][number], lang: string): VideoSummary {
  const { file_url: _f, ...rest } = v;
  return { ...rest, title: pickText(v.titles, lang), description: pickText(v.descriptions, lang) || null };
}
function itemsOf(db: Db, steps: StepInput[]): StepItem[] {
  return steps.map((s) => (isOpkStep(s) ? { kind: "opk", object: s.object, region_id: s.region_id } : isVideoStep(s) ? { kind: "video", video_id: s.video_id, title: pickText(db.videos.find((v) => v.id === s.video_id)?.titles ?? {}, "en") } : { kind: "game", game_id: s.game_id }));
}
/** An OPK step as a session gets it: the row of the table for its region, at the patient's speed. None when OPK is off. */
function opkLaunch(db: Db, psid: string, s: StepInput & { id: string; ordinal: number }, p: Patient): LaunchOpkStep[] {
  if (!isOpkStep(s) || !p.opk_speed_hz) return [];
  const region = REGION_NODES.find((r) => r.id === s.region_id);
  const setting = region ? opkSettingFor(region.path) : null;
  if (!region || !setting) return [];
  return [
    {
      kind: "opk",
      assignment_step_id: s.id,
      ordinal: s.ordinal,
      opk: {
        object: s.object || (defaultObjectFor(region.path) ?? "shape:disc"),
        region: region.path,
        region_label: demoRegions(p.preferred_locale).find((r) => r.id === region.id)?.label ?? region.label,
        side: s.hemisphere,
        duration_s: s.duration_s,
        monochrome: s.monochrome !== false,
        bg_temperature: setting.bg_temperature,
        bg_type: bgTypeFor(setting, s.bg_type),
        objects_across: setting.objects_across,
        directions: setting.directions,
        hz: p.opk_speed_hz,
        fixation: p.opk_fixation === true,
      },
      done: stepDone(db, psid, s),
    },
  ];
}
function stepDone(db: Db, psid: string, s: StepInput & { id: string }) {
  // An OPK step is not waited for while OPK is off for the patient: it was left out of the session.
  if (isOpkStep(s) && !db.patients.find((x) => x.id === db.assignments.find((a) => a.sessions.some((z) => z.id === psid))?.patient_id)?.opk_speed_hz) return true;
  return isVideoStep(s) || isOpkStep(s) ? db.views.some((v) => v.planned_session_id === psid && v.assignment_step_id === s.id) : db.games.some((g) => g.planned_session_id === psid && g.assignment_step_id === s.id);
}

/** An uploaded file stays in this tab only (a blob URL); the demo keeps nothing anywhere else. */
async function uploadFile(id: string, blob: Blob): Promise<Response> {
  const db = load();
  const v = db.videos.find((x) => x.id === id);
  if (!v) return notFound();
  if (v.source !== "upload") return json({ error: "not_an_upload" }, 409);
  if (!["video/mp4", "video/webm"].includes(blob.type)) return json({ error: "unsupported_type" }, 415);
  Object.assign(v, { file_url: URL.createObjectURL(blob), has_file: true, version: v.version + 1 });
  save();
  return json({ video: localized(v, "en") });
}

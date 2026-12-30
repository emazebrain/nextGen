/**
 * Protocol templates, steps and assignments (design doc §5.4–5.5, §8.1–8.2).
 * Shared by the API (validation) and the app (forms), so a step the builder
 * accepts is a step the server accepts.
 */
import { z } from "zod";
import { OPK_DURATION } from "@emb/opk";

export const SESSION_MODES = ["timed", "lives", "timed_lives"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

/**
 * Rule-based progression (§5.4 sentence builder): "If accuracy is at least
 * 80% in 2 sessions in a row → difficulty +1. Below 50% in 1 session → −1."
 */
export const progressionRule = z
  .object({
    metric: z.literal("accuracy"),
    up_at: z.number().min(0.5).max(1),
    up_after: z.number().int().min(1).max(5),
    down_below: z.number().min(0).max(0.9),
    down_after: z.number().int().min(1).max(5),
  })
  .refine((r) => r.down_below < r.up_at, "down_must_be_below_up");
export type ProgressionRule = z.infer<typeof progressionRule>;

export const DEFAULT_PROGRESSION: ProgressionRule = { metric: "accuracy", up_at: 0.8, up_after: 2, down_below: 0.5, down_after: 1 };

export const gameStepInput = z
  .object({
    step_type: z.literal("game").default("game"),
    game_id: z.string().min(1).max(60),
    session_mode: z.enum(SESSION_MODES),
    duration_s: z.number().int().min(30).max(1800).nullable(),
    lives: z.number().int().min(1).max(9).nullable(),
    difficulty_start: z.number().int().min(1).max(5),
    hemisphere: z.enum(["left", "right"]),
    timer_position: z.enum(["left", "right", "hidden"]),
    practice: z.enum(["auto", "on", "off"]),
    trial_window_ms: z.number().int().min(1000).max(300000).nullable(),
    game_params: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])),
    progression: progressionRule.nullable(),
    /** Black and white (ADR 0009). Only for games whose manifest supports it. */
    monochrome: z.boolean().default(false),
    /** lives = auto: the game's per-board heart budget instead of a session count (Peek Peek, ADR 0012). `lives` is then null. */
    lives_auto: z.boolean().default(false),
    /**
     * One brain-region filter (spec 2026-11-09): a lobe, sub-lobe or Brodmann area. null = side only (hemisphere).
     * Omitted (older apps) = keep the step's current region when the server can tell which step it is.
     */
    region_id: z.string().uuid().nullable().optional(),
    /** Enable pulsed background tones during this step (tone frequency spec). */
    tones_enabled: z.boolean().default(false),
  })
  .superRefine((s, ctx) => {
    // Only the fields the mode uses are set (§8.1), so a step can never be "timed" without a time limit.
    const needTime = s.session_mode !== "lives";
    const needLives = s.session_mode !== "timed";
    if (needTime && s.duration_s === null) ctx.addIssue({ code: "custom", path: ["duration_s"], message: "needs_duration" });
    if (!needTime && s.duration_s !== null) ctx.addIssue({ code: "custom", path: ["duration_s"], message: "no_duration_in_lives" });
    if (needLives && s.lives === null && !s.lives_auto) ctx.addIssue({ code: "custom", path: ["lives"], message: "needs_lives" });
    if (needLives && s.lives !== null && s.lives_auto) ctx.addIssue({ code: "custom", path: ["lives"], message: "lives_or_auto" });
    if (!needLives && (s.lives !== null || s.lives_auto)) ctx.addIssue({ code: "custom", path: ["lives"], message: "no_lives_in_timed" });
  });
/** A video between games (design doc §7: exactly one of game_id / video_id). It carries no game settings. */
export const videoStepInput = z.object({ step_type: z.literal("video"), video_id: z.string().uuid(), tones_enabled: z.boolean().default(false) }).strict();

/**
 * An OPK activity (OPK design 2026-12-15; ADR 0044): objects moving across the screen for a set time. The side and
 * the region pick the row of the OPK table (background, size, directions); the builder picks what the objects are.
 * Speed and fixation come from the patient, not from the step.
 */
export const opkStepInput = z
  .object({
    step_type: z.literal("opk"),
    hemisphere: z.enum(["left", "right"]),
    /** One of the twelve sub-lobes, on the step's side. */
    region_id: z.string().uuid(),
    duration_s: z.number().int().min(OPK_DURATION.min).max(OPK_DURATION.max),
    /** "pattern:stripes", "pictures:letters", "shape:disc" (a line of dots) or "shape:dots" (a screen of them); pictures only on the side they belong to. */
    object: z.string().regex(/^(pattern|pictures|shape):[a-z0-9_]{1,40}$/, "invalid_object"),
    /** Only where the region's row allows both backgrounds; otherwise ignored. */
    bg_type: z.enum(["solid", "textured"]).nullable().optional(),
    /** Black and white on both sides instead of the row's colours. On unless switched off. */
    monochrome: z.boolean().default(true),
    tones_enabled: z.boolean().default(false),
  })
  .strict();

/** A protocol step: a game, a video or an OPK. Steps without step_type (older apps) are games. */
export const stepInput = z.preprocess(
  (v) => (v && typeof v === "object" && !("step_type" in v) ? { ...v, step_type: "game" } : v),
  z.discriminatedUnion("step_type", [gameStepInput, videoStepInput, opkStepInput]),
);
/** As sent by clients: `step_type`, `monochrome` and `lives_auto` may be left out on game steps. */
export type GameStepInput = z.input<typeof gameStepInput>;
export type VideoStepInput = z.input<typeof videoStepInput>;
export type OpkStepInput = z.input<typeof opkStepInput>;
export type StepInput = GameStepInput | VideoStepInput | OpkStepInput;
export const isVideoStep = (s: { step_type?: string | undefined }): s is VideoStepInput => s.step_type === "video";
export const isOpkStep = (s: { step_type?: string | undefined }): s is OpkStepInput => s.step_type === "opk";
/** Neither a video nor an OPK. Steps from older apps carry no step_type and are games. */
export const isGameStep = (s: { step_type?: string | undefined }): s is GameStepInput => s.step_type === undefined || s.step_type === "game";

const planFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  weeks: z.number().int().min(1).max(52),
  sessions_per_week: z.number().int().min(1).max(7),
  setting: z.enum(["clinic", "home", "mixed"]),
};

export const templateInput = z
  .object({
    clinic_id: z.string().uuid().nullable(),
    organization_id: z.string().uuid().nullable().optional(),
    ...planFields,
    visibility: z.enum(["private", "clinic", "platform"]),
    /**
     * Put the template forward to be made general (offered to every organisation once the system admin approves
     * it), or take it back. Left out: no change. Only for a template made in an organisation.
     */
    general: z.boolean().optional(),
    /**
     * Editing only: the running protocols the editor was shown before saving, which the edit will change (ADR 0066).
     * The server saves nothing when others have the template by then.
     */
    reach: z.array(z.string().uuid()).max(5000).optional(),
    steps: z.array(stepInput).min(1).max(12),
  })
  .superRefine((v, ctx) => {
    // clinic_id=null → visibility must be 'platform'; clinic_id set → 'private'|'clinic'
    if (v.clinic_id === null && v.visibility !== "platform") ctx.addIssue({ code: "custom", path: ["visibility"], message: "platform_scope_needs_platform_visibility" });
    if (v.clinic_id !== null && v.visibility === "platform") ctx.addIssue({ code: "custom", path: ["visibility"], message: "clinic_scope_no_platform_visibility" });
  });
export type TemplateInput = z.input<typeof templateInput>;

export const assignInput = z.object({
  template_id: z.string().uuid().nullable(),
  ...planFields,
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  steps: z.array(stepInput).min(1).max(12),
});
/** `setting: "mixed"` (both) makes two separate protocols, one for the clinic and one for home (ADR 0065). */
export type AssignInput = z.input<typeof assignInput>;

/** The running protocols of a patient: each has its own sessions, progress and levels. */
export interface RunningAssignments {
  /** The first of them, or null. Kept for apps from before 0079, which know only one. */
  assignment: AssignmentView | null;
  assignments: AssignmentView[];
}

export interface TemplateSummary {
  id: string;
  name: string;
  description: string | null;
  weeks: number;
  sessions_per_week: number;
  setting: "clinic" | "home" | "mixed";
  visibility: "private" | "clinic" | "platform";
  /**
   * Where a template made in an organisation stands on being made general: null = private to its organisation;
   * "approved" = offered to everyone. The system admin's own templates are always null.
   */
  general_status?: GeneralStatus | null;
  /** The clinic it was made in; null for the system admin's own templates. */
  clinic_id?: string | null;
  /** Made in the reader's own organisation (false for another organisation's template that was made general). */
  in_my_organization?: boolean;
  /** The clinic and organisation it was made in, where the reader may know them. */
  clinic_name?: string | null;
  organization_name?: string | null;
  version: number;
  owner_name: string | null;
  can_edit: boolean;
  /** Game ids in step order (video steps left out). */
  games: string[];
  /** Every step in order, games and videos. */
  items: StepItem[];
}

/** What an edit of a template would change: the running protocols given from it (ADR 0066). */
export interface TemplateReach {
  /** Of patients the editor treats. A patient with one for the office and one for home is there twice. */
  protocols: Array<{
    assignment_id: string;
    patient_id: string;
    given_name: string;
    family_name: string;
    setting: "clinic" | "home" | "mixed";
    status: "active" | "paused";
    /** A session is under way: it finishes with the steps it started with. */
    session_open: boolean;
    /** Its activities are not the template's: adjusted for the patient, or from an earlier version. */
    differs: boolean;
    therapists: string[];
  }>;
  /** Running protocols of patients the editor may not see: a number only. The edit leaves them as they are. */
  others: number;
}

export type GeneralStatus = "pending" | "approved" | "changes_requested" | "declined";

/** One entry in what was said about a template put forward to be made general. */
export interface TemplateReviewNote {
  id: string;
  author_name: string | null;
  /** True when the system admin wrote it. */
  by_admin: boolean;
  decision: Exclude<GeneralStatus, "pending"> | null;
  body: string | null;
  created_at: string;
}

export type StepItem = { kind: "game"; game_id: string } | { kind: "video"; video_id: string; title: string } | { kind: "opk"; object: string; region_id: string | null };

export interface TemplateDetail extends TemplateSummary {
  clinic_id: string | null;
  organization_id: string | null;
  steps: Array<StepInput & { id: string; ordinal: number }>;
}

export type AssignmentStepView = StepInput & {
  id: string;
  ordinal: number;
  current_difficulty: number;
  sessions_completed: number;
};

export interface PlannedSessionView {
  id: string;
  seq: number;
  week: number;
  planned_date: string;
  status: "planned" | "in_progress" | "done" | "missed" | "skipped" | "cancelled";
  /** For a done or skipped session: whole days between its planned day and the day that happened (0 = on time). */
  days_late?: number | null;
}

export interface AssignmentView {
  id: string;
  /** Whose it is (left out by servers from before 0079). */
  patient_id?: string;
  name: string;
  template_id: string | null;
  start_date: string;
  weeks: number;
  sessions_per_week: number;
  /**
   * Where its sessions happen: "clinic" (started by a therapist only) or "home" (started from the parent portal only).
   * "mixed" is one shared list for both, from before 0079; no new ones are made (ADR 0065).
   */
  setting: "clinic" | "home" | "mixed";
  status: "active" | "paused" | "completed" | "cancelled";
  assigned_by_name: string | null;
  /** The reader may edit the template it came from (left out by servers from before 0080). */
  can_edit_template?: boolean;
  /** The last time an edit of the template changed this protocol. */
  last_change?: { at: string; by: string | null } | null;
  steps: AssignmentStepView[];
  sessions: PlannedSessionView[];
}

export interface TodayItem {
  planned_session_id: string;
  planned_date: string;
  /** "HH:MM" when the session has a time on the calendar; otherwise it can be done any time that day. */
  planned_time?: string | null;
  seq: number;
  week: number;
  total: number;
  patient: { id: string; given_name: string; family_name: string; date_of_birth: string; alert: string | null; can_play: boolean; /** Names of the therapists the patient is assigned to. */ therapists?: string[] };
  assignment: { id: string; name: string; weeks: number };
  games: string[];
  /** Every step in order, games and videos. */
  items: StepItem[];
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Spreads sessions evenly through each week from the start date: 2 a week →
 * days 0 and 3 (e.g. Sun and Wed), 3 a week → 0, 2, 4. Pure; tested.
 */
export function scheduleDates(startDate: string, weeks: number, perWeek: number): Array<{ seq: number; week: number; date: string }> {
  const out: Array<{ seq: number; week: number; date: string }> = [];
  for (let w = 0; w < weeks; w++) {
    for (let i = 0; i < perWeek; i++) {
      out.push({ seq: out.length + 1, week: w + 1, date: addDays(startDate, w * 7 + Math.floor((i * 7) / perWeek)) });
    }
  }
  return out;
}

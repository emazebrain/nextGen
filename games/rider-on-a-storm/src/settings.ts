/**
 * Every number of the ride that the clinical lead can change on the Clinical Rules page (ADR 0047), with the starting
 * values from the approved plan. Pure and free of the renderer: the API checks a draft with it, the page shows its
 * messages, and the game reads its settings through `riderSettings`, which never lets a bad value into a ride.
 */

/** Quarters of the screen, always in this order: top left, top right, bottom left, bottom right. */
export type PerQuarter = [number, number, number, number];
export const QUARTERS = ["tl", "tr", "bl", "br"] as const;

/** Things that can appear in the background: a shape in one of three colours. */
export const SHAPES = ["rocket", "satellite", "saucer", "planet"] as const;
export const COLOURS = { rocket: ["red", "yellow", "blue"], satellite: ["gold", "purple", "green"], saucer: ["silver", "green", "orange"], planet: ["blue", "orange", "pink"] } as const;
export type Shape = (typeof SHAPES)[number];
export type Thing = `${Shape}.${string}`;
export const THINGS: Thing[] = SHAPES.flatMap((s) => COLOURS[s].map((c) => `${s}.${c}` as Thing));
export const shapeOf = (t: Thing) => t.split(".")[0] as Shape;

export const OBSTACLES = ["meteor", "block", "alien"] as const;
export type ObstacleType = (typeof OBSTACLES)[number];

export interface SprintSettings {
  /** What the patient counts. */
  object: Thing;
  /** One to three things not to count. */
  distractors: Thing[];
  /** How many objects appear in each quarter during the sprint. */
  objects: PerQuarter;
  /** The same for distractors. */
  decoys: PerQuarter;
}

export interface RiderSettings {
  // Time, in seconds
  game_s: number;
  /** The opening: a line to follow, with nothing else on the path. 0 leaves it out. */
  line_s: number;
  /** How long the line takes from one side of the path to the other. */
  line_cross_s: number;
  free_ride_s: number;
  sprint_s: number;
  pit_s: number;
  extra_sprint: boolean;
  extra_question: boolean;
  end: "exact" | "finish_sprint";
  // Counting
  sprints: SprintSettings[];
  shown_at_once: number;
  view_s: number;
  intro_s: number;
  first_item_s: number;
  share_min: number;
  share_max: number;
  // Speed and obstacles, in kph
  /** Obstacles before the extra sprint, spread evenly, half of them on each side. */
  obstacles_n: number;
  /** How long before the rider reaches it an obstacle appears, at any speed. */
  warn_s: number;
  speed_start: number;
  speed_step: number;
  tokens_per_step: number;
  speed_max: number;
  speed_loss: Record<ObstacleType, number>;
  pit_drop: number;
  narrow_s: number;
  narrow_way_past: boolean;
  obstacles: Record<ObstacleType, boolean>;
  pack_protects: Record<ObstacleType, boolean>;
  // Ride and results
  same_ride: boolean;
  show_counts: boolean;
}

export const DEFAULT_SETTINGS: RiderSettings = {
  game_s: 285,
  line_s: 45,
  line_cross_s: 7,
  free_ride_s: 30,
  sprint_s: 37,
  pit_s: 15,
  extra_sprint: true,
  extra_question: false,
  end: "exact",
  sprints: [
    { object: "rocket.red", distractors: ["satellite.gold"], objects: [5, 1, 2, 1], decoys: [2, 2, 1, 2] },
    { object: "satellite.gold", distractors: ["satellite.purple"], objects: [2, 5, 2, 1], decoys: [1, 1, 2, 2] },
    { object: "saucer.silver", distractors: ["planet.orange"], objects: [1, 1, 4, 2], decoys: [2, 2, 2, 2] },
    { object: "planet.blue", distractors: ["planet.pink"], objects: [1, 2, 1, 5], decoys: [2, 2, 2, 1] },
  ],
  shown_at_once: 1,
  view_s: 2,
  intro_s: 2,
  first_item_s: 5,
  share_min: 50,
  share_max: 70,
  obstacles_n: 48,
  warn_s: 2,
  speed_start: 10,
  speed_step: 5,
  tokens_per_step: 20,
  speed_max: 60,
  speed_loss: { meteor: 10, block: 5, alien: 0 },
  pit_drop: 20,
  narrow_s: 10,
  narrow_way_past: true,
  obstacles: { meteor: true, block: true, alien: true },
  pack_protects: { meteor: true, block: true, alien: false },
  same_ride: true,
  show_counts: false,
};

/** Lowest and highest accepted value, and the step the page moves in. */
export const LIMITS = {
  game_s: [30, 1200, 5],
  line_s: [0, 120, 5],
  line_cross_s: [2, 15, 0.5],
  free_ride_s: [0, 600, 5],
  sprint_s: [15, 120, 1],
  pit_s: [5, 60, 1],
  shown_at_once: [1, 3, 1],
  view_s: [1, 6, 0.5],
  intro_s: [1, 5, 0.5],
  first_item_s: [1, 15, 0.5],
  share_min: [10, 90, 5],
  share_max: [10, 90, 5],
  obstacles_n: [2, 200, 2],
  warn_s: [1, 4, 0.5],
  speed_start: [5, 40, 5],
  speed_step: [1, 20, 1],
  tokens_per_step: [5, 100, 5],
  speed_max: [10, 100, 5],
  pit_drop: [0, 60, 5],
  narrow_s: [0, 30, 1],
} as const satisfies Partial<Record<keyof RiderSettings, readonly [number, number, number]>>;
export type NumberSetting = keyof typeof LIMITS;
export const SPEED_LOSS_LIMIT = [0, 40] as const;
export const MAX_SPRINTS = 8;
export const MAX_PER_QUARTER = 30;

const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0);
const last = <T>(a: readonly T[]) => a[a.length - 1]!;

/** How many things fit in one sprint: from the first moment until the last one has been seen in full. */
export function slotsPerSprint(s: Pick<RiderSettings, "sprint_s" | "first_item_s" | "view_s" | "shown_at_once">): number {
  const room = s.sprint_s - s.first_item_s - s.view_s;
  return room < 0 ? 0 : Math.floor((room * s.shown_at_once) / s.view_s + 1e-9) + 1;
}

/** After a stretch starts, a moment before the first obstacle appears; and before it ends, a moment after the last one. */
export const OBSTACLE_LEAD_S = 0.6;
export const OBSTACLE_TAIL_S = 0.8;
/** Between passing one obstacle and seeing the next, on average: time for tokens and for the hand to come to rest. */
const OBSTACLE_REST_S = 1.2;
/** The most obstacles one stretch can hold. */
export function obstaclesThatFit(seconds: number, warn_s: number): number {
  const room = seconds - warn_s - OBSTACLE_LEAD_S - OBSTACLE_TAIL_S;
  return room < 0 ? 0 : Math.floor(room / (warn_s + OBSTACLE_REST_S) + 1e-9) + 1;
}
/** Obstacles in the ride without counting and in each sprint, by how long they last, never more than fit. */
export function obstaclesPerStretch(s: Pick<RiderSettings, "free_ride_s" | "sprint_s" | "sprints" | "obstacles_n" | "warn_s">): number[] {
  const lengths = [...(s.free_ride_s > 0 ? [s.free_ride_s] : []), ...s.sprints.map(() => s.sprint_s)];
  const most = lengths.map((l) => obstaclesThatFit(l, s.warn_s)), out = lengths.map(() => 0);
  for (let i = 0; i < s.obstacles_n; i++) {
    // The next one goes where there are fewest for the time there is.
    const at = lengths.reduce((best, l, k) => (out[k]! < most[k]! && (best < 0 || (out[k]! + 0.5) / l < (out[best]! + 0.5) / lengths[best]! - 1e-9) ? k : best), -1);
    if (at < 0) break;
    out[at]! += 1;
  }
  return out;
}

/** Full sprints, each with its pit stop, that fit after the ride without counting. The last pit stop may run to the end. */
export function sprintsThatFit(s: Pick<RiderSettings, "game_s" | "line_s" | "free_ride_s" | "sprint_s" | "pit_s">): number {
  return Math.max(0, Math.floor((s.game_s - s.line_s - s.free_ride_s) / (s.sprint_s + s.pit_s) + 1e-9));
}

export interface SprintFacts {
  objects: number;
  distractors: number;
  /** Share of objects among everything shown, 0–100. */
  share: number;
  /** One object on average every so many seconds; null when there are none. */
  object_every_s: number | null;
  distractor_every_s: number | null;
  empty: number;
}
export function sprintFacts(s: RiderSettings, i: number): SprintFacts {
  const row = s.sprints[i]!;
  const objects = sum(row.objects), distractors = sum(row.decoys), slots = slotsPerSprint(s);
  const seconds = s.sprint_s - s.first_item_s;
  return {
    objects,
    distractors,
    share: objects + distractors ? (100 * objects) / (objects + distractors) : 0,
    object_every_s: objects ? seconds / objects : null,
    distractor_every_s: distractors ? seconds / distractors : null,
    empty: slots - objects - distractors,
  };
}

export type ProblemCode =
  | "out_of_range"
  | "not_a_choice"
  | "sprints_count"
  | "sprints_dont_fit"
  | "too_many_items"
  | "share_outside"
  | "share_order"
  | "no_objects"
  | "distractor_is_object"
  | "distractor_missing"
  | "distractor_twice"
  | "intro_overlaps"
  | "speed_order"
  | "too_many_obstacles"
  | "no_obstacles";
export type WarningCode = "time_left_over" | "empty_places" | "quarters_uneven" | "no_free_ride" | "no_line";
export interface Issue<C extends string> {
  code: C;
  /** The setting it is about. */
  field: string;
  /** For one sprint: its number, from 1. */
  sprint?: number;
  n?: number;
}

/** Everything that stops these settings from being saved, and what is worth a second look. */
export function checkSettings(input: unknown): { errors: Issue<ProblemCode>[]; warnings: Issue<WarningCode>[] } {
  const errors: Issue<ProblemCode>[] = [], warnings: Issue<WarningCode>[] = [];
  const s = input as RiderSettings;
  const bad = (code: ProblemCode, field: string, sprint?: number, n?: number) => errors.push({ code, field, ...(sprint ? { sprint } : {}), ...(n !== undefined ? { n } : {}) });
  if (typeof input !== "object" || input === null) return { errors: [{ code: "not_a_choice", field: "settings" }], warnings };

  const known = new Set(Object.keys(DEFAULT_SETTINGS));
  for (const k of Object.keys(s)) if (!known.has(k)) bad("not_a_choice", k);
  for (const [k, [min, max, step]] of Object.entries(LIMITS) as Array<[NumberSetting, readonly [number, number, number]]>) {
    const v = s[k];
    const whole = step >= 1 ? Number.isInteger(v) : Number.isInteger((v as number) * 10);
    if (typeof v !== "number" || !whole || v < min || v > max) bad("out_of_range", k);
  }
  for (const k of ["extra_sprint", "extra_question", "narrow_way_past", "same_ride", "show_counts"] as const) if (typeof s[k] !== "boolean") bad("not_a_choice", k);
  if (s.end !== "exact" && s.end !== "finish_sprint") bad("not_a_choice", "end");
  for (const type of OBSTACLES) {
    const loss = s.speed_loss?.[type];
    if (!Number.isInteger(loss) || loss < SPEED_LOSS_LIMIT[0] || loss > SPEED_LOSS_LIMIT[1]) bad("out_of_range", `speed_loss.${type}`);
    if (typeof s.obstacles?.[type] !== "boolean") bad("not_a_choice", `obstacles.${type}`);
    if (typeof s.pack_protects?.[type] !== "boolean") bad("not_a_choice", `pack_protects.${type}`);
  }
  if (!Array.isArray(s.sprints) || s.sprints.length < 1 || s.sprints.length > MAX_SPRINTS) bad("sprints_count", "sprints");
  else
    s.sprints.forEach((row, i) => {
      const n = i + 1;
      if (!THINGS.includes(row?.object)) bad("not_a_choice", "object", n);
      const d = Array.isArray(row?.distractors) ? row.distractors : [];
      if (d.length < 1 || d.length > 3) bad("distractor_missing", "distractors", n);
      if (d.some((x) => !THINGS.includes(x))) bad("not_a_choice", "distractors", n);
      if (d.includes(row?.object)) bad("distractor_is_object", "distractors", n);
      if (new Set(d).size !== d.length) bad("distractor_twice", "distractors", n);
      for (const k of ["objects", "decoys"] as const) if (!Array.isArray(row?.[k]) || row[k].length !== 4 || row[k].some((v) => !Number.isInteger(v) || v < 0 || v > MAX_PER_QUARTER)) bad("out_of_range", k, n);
    });
  if (errors.length) return { errors, warnings }; // the checks below compare values that must be sound first

  if (s.speed_max < s.speed_start) bad("speed_order", "speed_max");
  if (s.share_min > s.share_max) bad("share_order", "share_max");
  if (s.first_item_s < s.intro_s) bad("intro_overlaps", "first_item_s");
  if (!OBSTACLES.some((o) => s.obstacles[o])) bad("no_obstacles", "obstacles");
  const fit = sprintsThatFit(s);
  if (fit < s.sprints.length) bad("sprints_dont_fit", "sprints", undefined, fit);
  const room = sum(obstaclesPerStretch(s));
  if (room < s.obstacles_n) bad("too_many_obstacles", "obstacles_n", undefined, room);
  const slots = slotsPerSprint(s);
  s.sprints.forEach((_, i) => {
    const f = sprintFacts(s, i), n = i + 1;
    if (!f.objects) bad("no_objects", "objects", n);
    else if (f.share < s.share_min - 1e-9 || f.share > s.share_max + 1e-9) bad("share_outside", "objects", n, Math.round(f.share));
    if (f.empty < 0) bad("too_many_items", "objects", n, slots);
    else if (f.empty > 0) warnings.push({ code: "empty_places", field: "objects", sprint: n, n: f.empty });
  });
  const left = s.game_s - s.line_s - s.free_ride_s - s.sprints.length * (s.sprint_s + s.pit_s);
  if (left > s.sprint_s) warnings.push({ code: "time_left_over", field: "game_s", n: left });
  if (s.line_s === 0) warnings.push({ code: "no_line", field: "line_s" });
  if (s.free_ride_s === 0) warnings.push({ code: "no_free_ride", field: "free_ride_s" });
  const perQuarter = QUARTERS.map((_, q) => sum(s.sprints.map((x) => x.objects[q]!)));
  if (Math.max(...perQuarter) !== Math.min(...perQuarter)) warnings.push({ code: "quarters_uneven", field: "objects" });
  return { errors, warnings };
}

/** The settings of a ride. Anything that doesn't pass the check falls back to the starting values as a whole. */
export function riderSettings(input: unknown): RiderSettings {
  return input !== undefined && checkSettings(input).errors.length === 0 ? (input as RiderSettings) : DEFAULT_SETTINGS;
}

/** One line of the timetable the settings page shows: the latest each part can start and end. */
export interface TimetableRow {
  part: "line" | "free" | "sprint" | "pit" | "extra";
  n: number;
  from_s: number;
  to_s: number;
}
export function timetable(s: RiderSettings): TimetableRow[] {
  const rows: TimetableRow[] = [];
  const start = s.line_s + s.free_ride_s;
  if (s.line_s) rows.push({ part: "line", n: 0, from_s: 0, to_s: s.line_s });
  if (s.free_ride_s) rows.push({ part: "free", n: 0, from_s: s.line_s, to_s: start });
  s.sprints.forEach((_, i) => {
    const at = start + i * (s.sprint_s + s.pit_s);
    rows.push({ part: "sprint", n: i + 1, from_s: at, to_s: at + s.sprint_s }, { part: "pit", n: i + 1, from_s: at + s.sprint_s, to_s: at + s.sprint_s + s.pit_s });
  });
  const end = rows.length ? last(rows).to_s : 0;
  if (s.extra_sprint && end < s.game_s) rows.push({ part: "extra", n: s.sprints.length + 1, from_s: end, to_s: s.game_s });
  return rows;
}

/** How long Session Rules lets the ride run: the game length, or room to finish the last sprint and its question. */
export function sessionSeconds(s: RiderSettings): number {
  return s.end === "exact" ? s.game_s : Math.min(1800, s.game_s + s.sprint_s + s.pit_s + 1);
}

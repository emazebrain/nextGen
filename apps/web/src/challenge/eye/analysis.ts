/**
 * What the camera's numbers mean during a ride (ADR 0048) and during the short Challenge Games (ADR 0056). Pure: no clock, no I/O, no DOM, so every rule here can be
 * tested without a camera. Taken over from the team's camera test page and fitted to a game that never stops moving.
 *
 * Only left-right looking is measured. Two signals are joined into one "gaze" number per camera picture:
 *   h    where the iris sits between the corners of the eye, 0 = middle, positive = towards the viewer's right
 *   yaw  how far the head is turned, in degrees, positive = towards the viewer's right
 * gaze = h + yaw / DEG_PER_EYE_WIDTH, so turning the head while looking at the same place roughly cancels out.
 *
 * The one rule to keep: what the camera missed is "could not measure", never "did not look".
 */
import type { ScreenLog } from "@emb/game-rider-on-a-storm/report";
import type { EyeLog, Span } from "@emb/game-sdk/eyes";
import { traceOf, type Trace } from "./trace.ts";

export const DEG_PER_EYE_WIDTH = 130;

/** What is kept of one camera picture. The picture itself is gone by then. */
export interface EyeSample {
  /** The app's performance.now() of the picture. */
  t: number;
  face: boolean;
  h: number;
  yaw: number;
  /** 0 = eyes open, 1 = shut. */
  blink: number;
  /** The same for each eye on its own (ADR 0070): the player's own left and right eye. */
  each?: Record<Side, Pick<EyeSample, "h" | "blink">>;
}
export type Side = "left" | "right"; // physical-ok: a person's eyes
export const SIDES = ["left", "right"] as const;
interface Point {
  x: number;
  y: number;
}
/** Face-mesh points: the corners of each eye from left to right in the picture, and the two iris centres. The player's right eye comes first, because the camera is no mirror. */
const EYES = [[33, 133], [362, 263]] as const;
const IRISES = [468, 473] as const;

export const median = (a: readonly number[]): number => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const mean = (a: readonly number[]) => a.reduce((x, y) => x + y, 0) / a.length;

/** One camera picture's landmarks (and head matrix) to the two numbers that are kept. */
export function readFace(points: readonly Point[], matrix: ArrayLike<number> | undefined, aspect: number): { h: number; yaw: number; left: number; right: number } {
  const at = (i: number) => ({ x: points[i]!.x * aspect, y: points[i]!.y });
  const h = EYES.map(([l, r]) => {
    const a = at(l), b = at(r), dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const far = (p: Point) => Math.hypot(p.x - (a.x + b.x) / 2, p.y - (a.y + b.y) / 2);
    const iris = IRISES.map(at).sort((p, q) => far(p) - far(q))[0]!;
    // The camera sees the viewer unmirrored: towards the picture's left is towards the viewer's right.
    return 0.5 - ((iris.x - a.x) * dx + (iris.y - a.y) * dy) / len2;
  });
  return { h: (h[0]! + h[1]!) / 2, left: h[1]!, right: h[0]!, yaw: matrix ? (-Math.atan2(matrix[8]!, matrix[10]!) * 180) / Math.PI : 0 };
}

export const gazeOf = (s: Pick<EyeSample, "h" | "yaw">) => s.h + s.yaw / DEG_PER_EYE_WIDTH;
/** The eyes can be read from this picture: a face was found and the lids are not closing. */
const readable = (s: EyeSample) => s.face && s.blink < 0.4;
/** The pictures as if there were only this eye, so that every rule here works for it too. */
const onlyEye = (samples: readonly EyeSample[], side: Side): EyeSample[] => samples.flatMap((s) => (s.each ? [{ t: s.t, face: s.face, yaw: s.yaw, ...s.each[side] }] : []));

// ---------------------------------------------------------------------------------------------- the dot before the ride
/** Where the dot goes, 0 = left edge, 1 = right edge. */
export const DOTS = [0.5, 0.1, 0.7, 0.3, 0.9, 0.5, 0.9, 0.3, 0.7, 0.1] as const;
export const DOT_MS = 1500;
/** The eyes get this long to arrive; what follows counts. */
export const DOT_SETTLE_MS = 700;

export interface Calibration {
  ok: boolean;
  /** face: the camera kept losing the face. slow: too few pictures. spread: it could not tell left from right. */
  reason?: "face" | "slow" | "spread";
  /** Gaze per screen width. */
  slope: number;
  g0: number;
  /** Average miss, in screen widths. */
  error: number;
  /** Which way the head points when looking at the screen, in degrees. */
  home_yaw: number;
  /** The same dots for each eye on its own. */
  each?: Record<Side, Calibration>;
}

/** Dots at known places across the screen to a straight line from gaze to screen place, for both eyes together and for each. */
export function calibrate(dots: ReadonlyArray<{ x: number; samples: readonly EyeSample[] }>): Calibration {
  const one = (side: Side) => fitDots(dots.map((d) => ({ x: d.x, samples: onlyEye(d.samples, side) })));
  return { ...fitDots(dots), ...(dots.some((d) => d.samples.some((s) => s.each)) ? { each: { left: one("left"), right: one("right") } } : {}) }; // physical-ok: a person's eyes
}
function fitDots(dots: ReadonlyArray<{ x: number; samples: readonly EyeSample[] }>): Calibration {
  const none = { slope: 0, g0: 0, error: 1, home_yaw: 0 };
  const pts = dots.flatMap((d) => {
    const good = d.samples.filter(readable);
    return good.length >= 5 ? [{ x: d.x, g: median(good.map(gazeOf)) }] : [];
  });
  if (new Set(pts.map((p) => p.x)).size < 4) {
    const all = dots.flatMap((d) => d.samples);
    return { ok: false, reason: all.length && all.filter(readable).length >= all.length * 0.7 ? "slow" : "face", ...none };
  }
  const mx = mean(pts.map((p) => p.x)), mg = mean(pts.map((p) => p.g));
  const sxx = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0), sxg = pts.reduce((s, p) => s + (p.x - mx) * (p.g - mg), 0), sgg = pts.reduce((s, p) => s + (p.g - mg) ** 2, 0);
  const slope = sxg / sxx, g0 = mg - slope * mx, fit = sgg ? sxg ** 2 / (sxx * sgg) : 0;
  if (!(slope > 0) || fit < 0.7) return { ok: false, reason: "spread", ...none };
  return {
    ok: true, slope, g0,
    error: mean(pts.map((p) => Math.abs((p.g - g0) / slope - p.x))),
    home_yaw: median(dots.flatMap((d) => d.samples).filter((s) => s.face).map((s) => s.yaw)),
  };
}

// ---------------------------------------------------------------------------------------------- the ride
/** How many of the objects on one side the eyes went towards. */
export interface SideLooks {
  shown: number;
  /** Too few readable pictures while it was on the screen, or it was too near the middle to tell. */
  not_measured: number;
  looked: number;
  /** The same test for the other side: how often the eyes happen to go that way with nothing there. */
  by_chance: number;
  /** From the object appearing to the eyes moving; includes the camera's own delay. */
  time_ms: number | null;
}
export interface GazeSplit {
  /** Shares of the readable pictures, 0–1, compared with where the eyes rested when the sky was empty. */
  left: number;
  middle: number;
  right: number;
  pictures: number;
}
export type EyeStatus = "measured" | "partly" | "not_measured";
/** What is stored: numbers only. */
export interface EyeSummary {
  v: 1;
  status: EyeStatus;
  /** Why nothing, or only part, could be measured. */
  reason: "no_calibration" | "few_pictures" | "face_lost" | "few_objects" | "rough_dots" | null;
  pictures_per_s: number;
  /** Share of the pictures in which a face was found. */
  face: number;
  /** Among those: share in which the head pointed at the screen. */
  facing: number | null;
  /** Average miss of the dot test, in screen widths. */
  dot_error: number | null;
  left: SideLooks | null;
  right: SideLooks | null;
  /** Where the eyes were during left turns, right turns and straight parts, with and without counting. */
  parts: { left: GazeSplit | null; right: GazeSplit | null; straight: GazeSplit | null; counting: GazeSplit | null; free: GazeSplit | null } | null;
  /** Which third of the screen the eyes were on while the player searched. Missing = not a measure of this game. */
  search?: GazeSplit | null;
  /** How closely the eyes moved with the line, 0 to 1. Missing = not a measure of this game. */
  follow?: number | null;
  /** Average miss of the dot test for each eye. Null = that eye could not follow the dots. Missing = measured before each eye was (ADR 0070). */
  dot_errors?: Record<Side, number | null>;
  /** What the charts are drawn from (ADR 0064). Missing = measured before there were charts, or nothing could be measured. */
  trace?: Trace;
}

/** Things nearer the middle than this cannot be told from looking straight ahead (in screen widths). */
const MIDDLE = 0.12;
/** The eyes have to go this share of the way to the object. */
const REACH = 0.45;
/** Pictures below this rate are too far apart for a two-second object. */
const MIN_RATE = 6;
const SIDEWAYS = 0.15;
/** A head turned further than this from the screen is facing away. */
const AWAY_DEG = 20;
/** A stretch this long with nothing in the sky tells where "straight ahead" is; the eyes get a moment to come back first. */
const GAP_MS = 1200, GAP_SETTLE_MS = 500;
/** Eyes still there from the object before count only if they stay this long after the new one appeared. */
const STAY_MS = 600;

function indexFrom(samples: readonly EyeSample[], t: number): number {
  let lo = 0, hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
const between = (s: readonly EyeSample[], from: number, to: number) => s.slice(indexFrom(s, from), indexFrom(s, to));

/**
 * Whether the eyes went past `need` on that side for two pictures and at least 60 ms, and when. Objects follow one
 * another without a pause, so the eyes may still be where the last one was: that is a look only if they stay (at: null).
 */
function look(samples: readonly EyeSample[], home: number, need: number, side: 1 | -1, on: number): { at: number | null } | null {
  const past = samples.filter(readable).map((s) => ({ t: s.t, there: (gazeOf(s) - home) * side >= need }));
  const left = past.findIndex((s) => !s.there);
  if (left === -1 || (left > 0 && past[left - 1]!.t >= on + STAY_MS)) return past.length ? { at: null } : null;
  let since: number | null = null, count = 0;
  for (const s of past.slice(left)) {
    if (s.there) {
      since ??= s.t;
      if (++count >= 2 && s.t - since >= 60) return { at: since };
    } else {
      since = null;
      count = 0;
    }
  }
  return null;
}

/** Where the eyes rested whenever the sky was empty: at the start of every sprint and between objects far apart. */
function restingPlaces(good: readonly EyeSample[], parts: ScreenLog["parts"], items: ScreenLog["items"]): Array<{ t: number; g: number }> {
  const out: Array<{ t: number; g: number }> = [];
  for (const part of parts) {
    let free = part.from;
    const close = (until: number) => {
      const s = until - free >= GAP_MS ? between(good, free + GAP_SETTLE_MS, until) : [];
      if (s.length >= 5) out.push({ t: (free + until) / 2, g: median(s.map(gazeOf)) });
    };
    for (const item of items) {
      if (item.to <= part.from || item.from >= part.to) continue;
      close(item.from);
      free = Math.max(free, item.to);
    }
    close(part.to);
  }
  return out;
}

const errorOf = (c: Calibration) => (c.ok ? round(c.error, 3) : null);
/** What every game starts with: how much the camera saw, and how much of that time the head pointed at the screen. */
function begin(cal: Calibration | null, play: readonly EyeSample[], ms: number): EyeSummary {
  const seen = play.filter((s) => s.face), rate = ms > 0 ? (play.length * 1000) / ms : 0;
  const home_yaw = cal?.ok ? cal.home_yaw : median(seen.map((s) => s.yaw));
  const out: EyeSummary = {
    v: 1, status: "not_measured", reason: null,
    pictures_per_s: round(rate, 1), face: play.length ? round(seen.length / play.length, 3) : 0,
    facing: null, dot_error: cal?.ok ? round(cal.error, 3) : null, ...(cal?.each ? { dot_errors: { left: errorOf(cal.each.left), right: errorOf(cal.each.right) } } : {}), left: null, right: null, parts: null,
  };
  if (rate < 2) return { ...out, reason: "few_pictures" };
  if (out.face < 0.3) return { ...out, reason: "face_lost" };
  out.facing = round(seen.filter((s) => Math.abs(s.yaw - home_yaw) < AWAY_DEG).length / seen.length, 3);
  return cal?.ok ? { ...out, status: "measured" } : { ...out, status: "partly", reason: "no_calibration" };
}

/**
 * Straight ahead, at any moment. Between two rests it moves evenly, so slow drift and shifting in the chair do not
 * matter. It is never taken from the time around an object: eyes that follow every object are hardly ever ahead.
 */
const homeFrom = (rests: ReadonlyArray<{ t: number; g: number }>) => (t: number): number => {
  const next = rests.findIndex((r) => r.t >= t), b = rests[next], a = next === -1 ? rests.at(-1) : rests[next - 1];
  if (!a || !b) return (a ?? b)?.g ?? NaN;
  return a.g + ((b.g - a.g) * (t - a.t)) / (b.t - a.t);
};

/** Shares of places across the screen, given as screen widths from straight ahead. Null with too few. */
function splitOf(x: readonly number[], middle: number): GazeSplit | null {
  if (x.length < 50) return null;
  const share = (test: (v: number) => boolean) => round(x.filter(test).length / x.length, 3);
  return { left: share((v) => v < -middle), middle: share((v) => Math.abs(v) <= middle), right: share((v) => v > middle), pictures: x.length };
}

function looksAt(cal: Calibration, samples: readonly EyeSample[], items: ReadonlyArray<Span & { x: number }>, homeAt: (t: number) => number, side: 1 | -1): SideLooks {
  const r: SideLooks = { shown: 0, not_measured: 0, looked: 0, by_chance: 0, time_ms: null };
  const times: number[] = [];
  for (const { from: on, to: off, x } of items) {
    const offset = x - 0.5;
    if (Math.sign(offset) !== side || Math.abs(offset) < MIDDLE) continue;
    r.shown++;
    const all = between(samples, on + 80, off), ok = all.filter(readable), home = homeAt((on + off) / 2);
    const enough = ok.length >= 5 && ok.length >= all.length * 0.6 && ok.length >= ((off - on - 80) / 1000) * MIN_RATE * 0.6;
    // A dot test that missed by more than the eyes have to move says nothing about this object.
    if (!enough || Number.isNaN(home) || Math.abs(offset) * REACH < cal.error) {
      r.not_measured++;
      continue;
    }
    const need = cal.slope * Math.abs(offset) * REACH, there = look(all, home, need, side, on);
    if (there) {
      r.looked++;
      if (there.at !== null) times.push(there.at - on);
    }
    if (look(all, home, need, side === 1 ? -1 : 1, on)) r.by_chance++;
  }
  if (times.length >= 3) r.time_ms = Math.round(median(times));
  return r;
}
/** Both sides, and whether they rest on enough. */
function withSides(out: EyeSummary, left: SideLooks, right: SideLooks): EyeSummary {
  const shown = left.shown + right.shown, lost = left.not_measured + right.not_measured;
  return { ...out, left, right, ...(!shown || lost > shown * 0.7 ? { status: "partly", reason: "few_objects" } : {}) };
}

/** The eyes may be a little behind the line, or ahead of it, because the next stretch of it can be seen. */
const FOLLOW_SHIFTS = [-600, -500, -400, -300, -200, -100, 0, 100, 200, 300, 400, 500, 600];
/** The first seconds of the line are for finding it. */
const FOLLOW_SETTLE_MS = 3000;
/** Fewer clear pictures than this are too little of a line. It is slow, so three a second are enough. */
const LEAST_FOLLOW = 80;
/** Places of the line further apart than this have a pause between them. */
const LINE_HOLE_MS = 500;

/** How two rows of numbers go together: 1 = always the same way, 0 = nothing in common. */
function match(a: readonly number[], b: readonly number[]): number {
  const ma = mean(a), mb = mean(b);
  let ab = 0, aa = 0, bb = 0;
  a.forEach((x, i) => {
    ab += (x - ma) * (b[i]! - mb);
    aa += (x - ma) ** 2;
    bb += (b[i]! - mb) ** 2;
  });
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}
/** How closely the eyes moved left and right with a line, 0 to 1, at the delay that fits best. Null = could not measure. */
function followed(samples: readonly EyeSample[], line: ReadonlyArray<readonly [t: number, x: number]>, shift: number): number | null {
  const from = line[0]![0] + shift + FOLLOW_SETTLE_MS, all = between(samples, from, line.at(-1)![0] + shift), clear = all.filter(readable);
  if (clear.length < all.length * 0.6) return null;
  let best: number | null = null;
  for (const late of FOLLOW_SHIFTS) {
    const eyes: number[] = [], places: number[] = [];
    let i = 0;
    for (const s of clear) {
      const t = s.t - shift - late;
      while (i + 1 < line.length && line[i + 1]![0] <= t) i++;
      const a = line[i]!, b = line[i + 1];
      if (!b || t < a[0] || b[0] - a[0] > LINE_HOLE_MS) continue;
      eyes.push(gazeOf(s));
      places.push(a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]));
    }
    if (eyes.length >= LEAST_FOLLOW) best = Math.max(best ?? 0, match(eyes, places));
  }
  return best === null ? null : round(best, 2);
}

/**
 * Adds what the charts are drawn from. Left and right are left out when the dot test was too rough to tell them apart,
 * and in games where nothing on the screen says where to look, because there they would mean nothing (ADR 0062).
 */
function withTrace(out: EyeSummary, cal: Calibration | null, samples: readonly EyeSample[], spans: readonly Span[], shown: Parameters<typeof traceOf>[2], homeOf: (samples: readonly EyeSample[]) => (t: number) => number): EyeSummary {
  if (out.status === "not_measured") return out;
  const seen = spans.flatMap((s) => between(samples, s.from, s.to)), ok = cal?.ok ? cal : null, home_yaw = ok ? ok.home_yaw : median(seen.filter((s) => s.face).map((s) => s.yaw));
  const sided = ok !== null && ok.error <= ROUGH && shown.items.length + shown.searches.length + shown.line.length > 0;
  const placer = (c: Calibration | null | undefined, all: readonly EyeSample[]) => {
    if (!sided || !c?.ok || c.error > ROUGH) return null;
    const homeAt = homeOf(all);
    return (s: EyeSample) => {
      if (!readable(s)) return null;
      const home = homeAt(s.t);
      // Without a rest anywhere the dot test says where the middle is.
      return 0.5 + (gazeOf(s) - (Number.isNaN(home) ? c.g0 + c.slope / 2 : home)) / c.slope;
    };
  };
  const both = placer(ok, samples), one = (side: Side) => {
    const own = seen.every((s) => s.each) ? onlyEye(seen, side) : [], at = own.length ? placer(ok?.each?.[side], onlyEye(samples, side)) : null;
    return at && own.map(at);
  };
  const left = one("left"), right = one("right"); // physical-ok: a person's eyes
  const pictures = seen.map((s, i) => ({ t: s.t, x: both?.(s) ?? null, facing: s.face ? Math.abs(s.yaw - home_yaw) < AWAY_DEG : null, ...(left || right ? { left: left?.[i] ?? null, right: right?.[i] ?? null } : {}) }));
  return { ...out, trace: traceOf(spans, pictures, shown, sided) };
}

/**
 * One ride. `log` is what the game says was on the screen, on the game's clock; `shift` turns that clock into the
 * camera's (app time = game time + shift).
 */
export function readRide(cal: Calibration | null, samples: readonly EyeSample[], log: ScreenLog, shift: number): EyeSummary {
  const parts = inAppTime(log.parts, shift), items = inAppTime(log.items, shift), line = (log.line ?? []).map(([t, x]) => [t + shift, x] as const);
  // The line comes before the parts of the ride and is not one of them.
  const before: Span[] = [];
  for (const [t] of line) {
    const last = before.at(-1);
    if (last && t - last.to <= LINE_HOLE_MS) last.to = t;
    else before.push({ from: t, to: t });
  }
  const spans = [...before.filter((s) => s.to > s.from && s.to <= (parts[0]?.from ?? Infinity)), ...parts];
  const homeOf = (all: readonly EyeSample[]) => homeFrom(restingPlaces(parts.flatMap((p) => between(all, p.from, p.to)).filter(readable), parts, items));
  return withTrace(measureRide(cal, samples, log, shift), cal, samples, spans, { items, searches: [], line }, homeOf);
}
function measureRide(cal: Calibration | null, samples: readonly EyeSample[], log: ScreenLog, shift: number): EyeSummary {
  const parts = inAppTime(log.parts, shift), items = inAppTime(log.items, shift);
  const from = parts[0]?.from ?? 0, to = parts.at(-1)?.to ?? 0, ride = between(samples, from, to);
  const start = begin(cal, ride, to - from), line = log.line?.length ? log.line : null;
  const out: EyeSummary = line ? { ...start, follow: null } : start;
  if (!cal?.ok || out.status !== "measured") return out;
  if (line) out.follow = followed(samples, line, shift);

  const good = ride.filter(readable), rests = restingPlaces(good, parts, items), homeAt = homeFrom(rests);
  const whole = median(rests.length ? rests.map((r) => r.g) : good.map(gazeOf));
  const split = (which: (p: (typeof parts)[number]) => boolean) => splitOf(parts.filter(which).flatMap((p) => between(good, p.from, p.to)).map((s) => (gazeOf(s) - whole) / cal.slope), SIDEWAYS);
  out.parts = { left: split((p) => p.part === "left"), right: split((p) => p.part === "right"), straight: split((p) => p.part === "straight"), counting: split((p) => p.counting), free: split((p) => !p.counting) };
  if (out.pictures_per_s < MIN_RATE) return { ...out, status: "partly", reason: "few_pictures" };
  return withSides(out, looksAt(cal, samples, items, homeAt, -1), looksAt(cal, samples, items, homeAt, 1));
}

// ---------------------------------------------------------------------------------------------- the short games
const inAppTime = <T extends Span>(rows: readonly T[], shift: number) => rows.map((p) => ({ ...p, from: p.from + shift, to: p.to + shift }));
/** A star is lit only briefly: fewer clear pictures a second than this can miss a look at it. */
const MIN_CLEAR_RATE = 10;
/** The eyes get this long to come back to the mark in the middle. */
const MARK_SETTLE_MS = 500;
/** The middle third of the screen reaches this far to each side. */
const THIRD = 1 / 6;
/** A dot test that missed by more than this cannot tell the thirds apart (in screen widths). */
const ROUGH = 0.12;
/** A thing this near the middle line belongs to neither side. */
const CENTRE = 0.04;

/**
 * A star after one on the same side is left out, because the eyes may already be there. Things belong to one row until
 * a mark comes between them.
 */
function freshItems(items: EyeLog["items"], marks: readonly Span[]): EyeLog["items"] {
  const side = (x: number) => (Math.abs(x - 0.5) < CENTRE ? 0 : Math.sign(x - 0.5));
  return items.filter((item, i) => {
    const before = items[i - 1];
    return !before || side(before.x) !== side(item.x) || marks.some((m) => m.from >= before.from && m.from < item.from);
  });
}

/** Where the eyes rested while there was only a mark in the middle. */
const restsAt = (good: readonly EyeSample[], marks: readonly Span[]) =>
  marks.flatMap((m) => {
    const s = between(good, m.from + MARK_SETTLE_MS, m.to);
    return s.length >= 5 ? [{ t: (m.from + m.to) / 2, g: median(s.map(gazeOf)) }] : [];
  });

/**
 * One short game (ADR 0056). What its log holds decides what is measured: things that light up one at a time, screens
 * to search, or a line to follow. With none of them only facing the screen is.
 */
export function readGame(cal: Calibration | null, samples: readonly EyeSample[], log: EyeLog, shift: number): EyeSummary {
  const spans = inAppTime(log.play, shift), homeOf = (all: readonly EyeSample[]) => homeFrom(restsAt(spans.flatMap((p) => between(all, p.from, p.to)).filter(readable), inAppTime(log.marks, shift)));
  const shown = { items: inAppTime(log.items, shift), searches: inAppTime(log.searches, shift), line: log.line.map(([t, x]) => [t + shift, x] as const), things: inAppTime(log.things ?? [], shift), taps: (log.taps ?? []).map(([t, x]) => [t + shift, x] as const) };
  return withTrace(measureGame(cal, samples, log, shift), cal, samples, spans, shown, homeOf);
}
function measureGame(cal: Calibration | null, samples: readonly EyeSample[], log: EyeLog, shift: number): EyeSummary {
  const play = inAppTime(log.play, shift), marks = inAppTime(log.marks, shift), searches = inAppTime(log.searches, shift);
  const during = play.flatMap((p) => between(samples, p.from, p.to)), ms = play.reduce((n, p) => n + p.to - p.from, 0);
  const out: EyeSummary = { ...begin(cal, during, ms), ...(searches.length ? { search: null } : {}), ...(log.line.length ? { follow: null } : {}) };
  if (!cal?.ok || out.status !== "measured") return out;
  if (log.line.length) {
    out.follow = followed(samples, log.line, shift);
    if (out.follow === null) return { ...out, status: "partly", reason: "few_pictures" };
  }
  const good = during.filter(readable);
  const rests = restsAt(good, marks);
  const homeAt = homeFrom(rests);
  if (searches.length) {
    if (cal.error > ROUGH) return { ...out, status: "partly", reason: "rough_dots" };
    out.search = rests.length ? splitOf(searches.flatMap((p) => between(good, p.from + 80, p.to)).map((s) => (gazeOf(s) - homeAt(s.t)) / cal.slope), THIRD) : null;
    if (!out.search) return { ...out, status: "partly", reason: "few_pictures" };
  }
  if (!log.items.length) return out;
  if ((good.length * 1000) / ms < MIN_CLEAR_RATE) return { ...out, status: "partly", reason: "few_pictures" };
  const items = inAppTime(freshItems(log.items, log.marks), shift);
  return withSides(out, looksAt(cal, samples, items, homeAt, -1), looksAt(cal, samples, items, homeAt, 1));
}
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Lines up the game's clock with the app's. The game runs in its own frame with its own clock and says once a second
 * what that clock shows; the message takes a moment to arrive, so the smallest difference is the truest one.
 */
export class ClockMatch {
  private best = Infinity;
  add(appNow: number, frameClock: number | undefined): void {
    if (frameClock !== undefined) this.best = Math.min(this.best, appNow - frameClock);
  }
  get shift(): number | null {
    return Number.isFinite(this.best) ? this.best : null;
  }
}

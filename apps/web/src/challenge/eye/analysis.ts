/**
 * What the camera's numbers mean during a ride (ADR 0048). Pure: no clock, no I/O, no DOM, so every rule here can be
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
}
interface Point {
  x: number;
  y: number;
}
/** Face-mesh points: the corners of each eye from left to right in the picture, and the two iris centres. */
const EYES = [[33, 133], [362, 263]] as const;
const IRISES = [468, 473] as const;

export const median = (a: readonly number[]): number => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const mean = (a: readonly number[]) => a.reduce((x, y) => x + y, 0) / a.length;

/** One camera picture's landmarks (and head matrix) to the two numbers that are kept. */
export function readFace(points: readonly Point[], matrix: ArrayLike<number> | undefined, aspect: number): { h: number; yaw: number } {
  const at = (i: number) => ({ x: points[i]!.x * aspect, y: points[i]!.y });
  const h = EYES.map(([l, r]) => {
    const a = at(l), b = at(r), dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    const far = (p: Point) => Math.hypot(p.x - (a.x + b.x) / 2, p.y - (a.y + b.y) / 2);
    const iris = IRISES.map(at).sort((p, q) => far(p) - far(q))[0]!;
    // The camera sees the viewer unmirrored: towards the picture's left is towards the viewer's right.
    return 0.5 - ((iris.x - a.x) * dx + (iris.y - a.y) * dy) / len2;
  });
  return { h: (h[0]! + h[1]!) / 2, yaw: matrix ? (-Math.atan2(matrix[8]!, matrix[10]!) * 180) / Math.PI : 0 };
}

export const gazeOf = (s: Pick<EyeSample, "h" | "yaw">) => s.h + s.yaw / DEG_PER_EYE_WIDTH;
/** The eyes can be read from this picture: a face was found and the lids are not closing. */
const readable = (s: EyeSample) => s.face && s.blink < 0.4;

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
}

/** Dots at known places across the screen to a straight line from gaze to screen place. */
export function calibrate(dots: ReadonlyArray<{ x: number; samples: readonly EyeSample[] }>): Calibration {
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
  reason: "no_calibration" | "few_pictures" | "face_lost" | "few_objects" | null;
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
}

/** Things nearer the middle than this cannot be told from looking straight ahead (in screen widths). */
const MIDDLE = 0.12;
/** The eyes have to go this share of the way to the object. */
const REACH = 0.45;
/** Pictures below this rate are too far apart for a two-second object. */
const MIN_RATE = 6;
const SIDEWAYS = 0.15;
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

/**
 * One ride. `log` is what the game says was on the screen, on the game's clock; `shift` turns that clock into the
 * camera's (app time = game time + shift).
 */
export function readRide(cal: Calibration | null, samples: readonly EyeSample[], log: ScreenLog, shift: number): EyeSummary {
  const inAppTime = <T extends { from: number; to: number }>(rows: T[]) => rows.map((p) => ({ ...p, from: p.from + shift, to: p.to + shift }));
  const parts = inAppTime(log.parts), items = inAppTime(log.items);
  const from = parts[0]?.from ?? 0, to = parts.at(-1)?.to ?? 0;
  const ride = between(samples, from, to), seen = ride.filter((s) => s.face);
  const rate = to > from ? (ride.length * 1000) / (to - from) : 0;
  const home_yaw = cal?.ok ? cal.home_yaw : median(seen.map((s) => s.yaw));
  const out: EyeSummary = {
    v: 1, status: "not_measured", reason: null,
    pictures_per_s: round(rate, 1), face: ride.length ? round(seen.length / ride.length, 3) : 0,
    facing: null, dot_error: cal?.ok ? round(cal.error, 3) : null, left: null, right: null, parts: null,
  };
  if (rate < 2) return { ...out, reason: "few_pictures" };
  if (out.face < 0.3) return { ...out, reason: "face_lost" };
  out.facing = round(seen.filter((s) => Math.abs(s.yaw - home_yaw) < 20).length / seen.length, 3);
  if (!cal?.ok) return { ...out, status: "partly", reason: "no_calibration" };

  const good = ride.filter(readable);
  /**
   * Straight ahead, at any moment. Between two rests it moves evenly, so slow drift and shifting in the chair do not
   * matter. It is never taken from the time around an object: eyes that follow every object are hardly ever ahead.
   */
  const rests = restingPlaces(good, parts, items);
  const homeAt = (t: number): number => {
    const next = rests.findIndex((r) => r.t >= t), b = rests[next], a = next === -1 ? rests.at(-1) : rests[next - 1];
    if (!a || !b) return (a ?? b)?.g ?? NaN;
    return a.g + ((b.g - a.g) * (t - a.t)) / (b.t - a.t);
  };

  const whole = median(rests.length ? rests.map((r) => r.g) : good.map(gazeOf));
  const split = (which: (p: (typeof parts)[number]) => boolean): GazeSplit | null => {
    const x = parts.filter(which).flatMap((p) => between(good, p.from, p.to)).map((s) => (gazeOf(s) - whole) / cal.slope);
    if (x.length < 50) return null;
    const share = (test: (v: number) => boolean) => round(x.filter(test).length / x.length, 3);
    return { left: share((v) => v < -SIDEWAYS), middle: share((v) => Math.abs(v) <= SIDEWAYS), right: share((v) => v > SIDEWAYS), pictures: x.length };
  };
  out.parts = { left: split((p) => p.part === "left"), right: split((p) => p.part === "right"), straight: split((p) => p.part === "straight"), counting: split((p) => p.counting), free: split((p) => !p.counting) };
  if (rate < MIN_RATE) return { ...out, status: "partly", reason: "few_pictures" };

  const sideOf = (side: 1 | -1): SideLooks => {
    const r: SideLooks = { shown: 0, not_measured: 0, looked: 0, by_chance: 0, time_ms: null };
    const times: number[] = [];
    for (const item of items) {
      const offset = item.x - 0.5;
      if (Math.sign(offset) !== side || Math.abs(offset) < MIDDLE) continue;
      r.shown++;
      const on = item.from, off = item.to;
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
  };
  out.left = sideOf(-1);
  out.right = sideOf(1);
  const shown = out.left.shown + out.right.shown, lost = out.left.not_measured + out.right.not_measured;
  if (!shown || lost > shown * 0.7) return { ...out, status: "partly", reason: "few_objects" };
  return { ...out, status: "measured" };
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

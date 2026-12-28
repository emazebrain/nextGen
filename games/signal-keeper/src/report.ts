/**
 * What a game of Signal Keeper leaves behind and the measures worked out from it (ADR 0051). Pure. The game sends the
 * record; the results screen shows the summary.
 */
import type { Played } from "@emb/game-sdk/challenge";
import { LONGEST, SHORTEST, type SignalSettings } from "./settings.ts";

export type Answer = "right" | "wrong_order" | "wrong_star";
export interface TryRecord {
  route: number[];
  /** When each star lit up, in milliseconds of play. */
  lit: number[];
  /** When the player could begin to tap. Null = the try ended before that. */
  asked: number | null;
  /** The star, the time after `asked` in milliseconds, and the place in hundredths of the playing area's half. */
  taps: Array<{ star: number; at: number; x: number; y: number }>;
  /** Taps near no star, or again on the star just tapped. */
  strays: number;
  answer: Answer | null;
  /** A pause or a standstill of the device ended it. Another route of the same length follows. */
  cut?: true;
}
export interface SignalRecord extends Played {
  v: 1;
  tries: TryRecord[];
}

/** Right stars in a wrong order, or a star that was not in the route. */
export function answerOf(route: readonly number[], tapped: readonly number[]): Answer {
  if (route.every((s, i) => s === tapped[i])) return "right";
  return tapped.every((s) => route.includes(s)) ? "wrong_order" : "wrong_star";
}

/** One star more after a right answer, one star fewer after two wrong ones in a row. */
export function nextLength(answers: ReadonlyArray<{ length: number; right: boolean }>, start: number): number {
  let n = start, wrong = 0;
  for (const a of answers) {
    if (a.right) [n, wrong] = [Math.min(LONGEST, n + 1), 0];
    else if (++wrong === 2) [n, wrong] = [Math.max(SHORTEST, n - 1), 0];
  }
  return n;
}
export const finished = (tries: readonly TryRecord[]) => tries.filter((t) => t.answer !== null).map((t) => ({ length: t.route.length, right: t.answer === "right" }));

export interface SignalSummary {
  finished: number;
  enough: boolean;
  /** The length repeated correctly half of the time. Null with too few tries. */
  span: number | null;
  /** The longest route repeated correctly; null when there was none. */
  longest: number | null;
  right: number;
  wrong_order: number;
  wrong_star: number;
  by_length: Array<{ length: number; tries: number; right: number }>;
  strays: number;
  cut: number;
}

/**
 * The length that is right half of the time: half a star below the shortest length played, plus the share of right
 * answers at every length played. It is the "mean span" of Woods and others (2016), where it repeated best. Shorter
 * lengths than were played count as known, longer ones as not known.
 */
export function halfRight(by: SignalSummary["by_length"]): number {
  return by[0]!.length - 0.5 + by.reduce((a, l) => a + l.right / l.tries, 0);
}

export function summarise(r: SignalRecord, s: Pick<SignalSettings, "least_tries">): SignalSummary {
  const done = finished(r.tries), n = (a: Answer) => r.tries.filter((t) => t.answer === a).length;
  const by_length = [...new Set(done.map((d) => d.length))].sort((a, b) => a - b).map((length) => {
    const here = done.filter((d) => d.length === length);
    return { length, tries: here.length, right: here.filter((d) => d.right).length };
  });
  const enough = done.length >= s.least_tries;
  return {
    finished: done.length,
    enough,
    span: enough ? halfRight(by_length) : null,
    longest: by_length.findLast((l) => l.right > 0)?.length ?? null,
    right: n("right"),
    wrong_order: n("wrong_order"),
    wrong_star: n("wrong_star"),
    by_length,
    strays: r.tries.reduce((a, t) => a + t.strays, 0),
    cut: r.tries.filter((t) => t.cut).length,
  };
}
/** Two visits can differ by this many stars without meaning anything. */
export const USUAL_CHANGE = 1;

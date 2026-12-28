/**
 * What a game of Star Route leaves behind and the measures worked out from it (ADR 0055). Pure. The game sends the
 * record; the results screen shows the summary.
 */
import type { Played } from "@emb/game-sdk/challenge";
import type { Placed } from "@emb/game-sdk/places";
import { FUEL } from "./charts.ts";
import { PRACTICE, type StarSettings } from "./settings.ts";

/** A tap sooner than this after a chart appeared was not an answer to it. */
export const EARLY_MS = 150;

export interface ChartRecord {
  /** Every sign and its place. Empty = never on the screen. */
  signs: Placed[];
  /** When it was drawn, in milliseconds of play. */
  drawn: number | null;
  /** Every tap in order: milliseconds after the chart appeared, and the sign's number, or null for an empty place. */
  taps: Array<[number, number | null]>;
  /** A pause interrupted it. */
  cut?: true;
}
export interface RoundRecord {
  stars: Placed[];
  hidden: number[];
  /** When its stars were first drawn. Null = the time was over before it began. */
  drawn: number | null;
  /** Every star opened, in order: milliseconds after the stars appeared, and the star's number. */
  opened: Array<[number, number]>;
  /** Taps on empty places. */
  strays: number;
  /** A pause came during it. */
  cut?: true;
}
export interface StarRecord extends Played {
  v: 1;
  charts: ChartRecord[];
  rounds: RoundRecord[];
}

/** What one opening was: fuel, a star not opened in this search yet, one that already gave fuel, or one opened twice in the same search. */
export type Opening = "fuel" | "empty" | "used" | "again";
export function openingsOf(r: Pick<RoundRecord, "hidden" | "opened">): Opening[] {
  let found = 0, search = new Set<number>();
  return r.opened.map(([, star]) => {
    if (star === r.hidden[found]) {
      found += 1;
      search = new Set();
      return "fuel";
    }
    if (search.has(star)) return "again";
    search.add(star);
    return r.hidden.indexOf(star) < found ? "used" : "empty";
  });
}

export interface RoundSummary {
  stars: number;
  finished: boolean;
  /** Openings of a star that had already given fuel, once in each search. */
  returns: number;
  /** Openings of a star that was already opened in the same search. */
  again: number;
  fuel: number;
}
export interface StarSummary {
  /** Nearly all charts have to count, and the first three rounds have to be finished. */
  enough: { charts: boolean; memory: boolean };
  signs: { targets: number; found: number };
  wrong_marks: number;
  strays: number;
  rounds: RoundSummary[];
  finished: number;
  /** Over the finished rounds. */
  returns: number;
  again: number;
  not_counted: number;
}
const LEAST_SHARE = 0.8;
export const LEAST_ROUNDS = 3;

const marked = (c: ChartRecord) => [...new Set(c.taps.map(([, i]) => i))].filter((i) => i !== null).map((i) => c.signs[i]![0]);
const roundOf = (r: RoundRecord): RoundSummary => {
  const all = openingsOf(r), n = (o: Opening) => all.filter((x) => x === o).length;
  return { stars: r.hidden.length, finished: n("fuel") === r.hidden.length, returns: n("used"), again: n("again"), fuel: n("fuel") };
};

export function summarise(r: Pick<StarRecord, "charts" | "rounds">, s: Pick<StarSettings, "charts_n">): StarSummary {
  const charts = r.charts.filter((c) => !c.cut && c.drawn !== null), sum = (of: (c: ChartRecord) => number) => charts.reduce((a, c) => a + of(c), 0);
  const rounds = r.rounds.map(roundOf), done = rounds.filter((x) => x.finished);
  return {
    enough: { charts: charts.length >= LEAST_SHARE * s.charts_n, memory: done.length >= LEAST_ROUNDS },
    signs: { targets: sum((c) => c.signs.filter((x) => x[0] === FUEL).length), found: sum((c) => marked(c).filter((k) => k === FUEL).length) },
    wrong_marks: sum((c) => marked(c).filter((k) => k !== FUEL).length),
    strays: sum((c) => c.taps.filter(([, i]) => i === null).length) + r.rounds.reduce((a, x) => a + x.strays, 0),
    rounds,
    finished: done.length,
    returns: done.reduce((a, x) => a + x.returns, 0),
    again: done.reduce((a, x) => a + x.again, 0),
    not_counted: r.charts.length - charts.length,
  };
}

/** Whether the practice was passed: enough fuel signs marked, and the round finished. */
export const passed = (r: Pick<StarRecord, "charts" | "rounds">, s: Pick<StarSettings, "pass_n">) => marked(r.charts[0]!).filter((k) => k === FUEL).length >= Math.min(s.pass_n, PRACTICE.fuel) && roundOf(r.rounds[0]!).finished;

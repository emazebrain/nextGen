/**
 * Which object appears where and when (ADR 0050). Pure, and drawn from one fixed seed: with the same settings the
 * order is the same for every player and every visit, so two visits differ because of the player.
 */
import { seeded, shuffle } from "@emb/game-sdk/random";
import { spaced } from "@emb/game-sdk/rules";
import { EVERY_SPREAD_S, LEAD_S, WARM_UP_N, rowsOfGame, type RockSettings } from "./settings.ts";

export type Kind = "rock" | "rocket";
/** 0 to 7, clockwise from just right of the top. Two places in each quarter, all at the same distance from the centre. */
export type Place = number;
export const PLACES = 8;
export const angleOf = (p: Place) => ((p + 0.5) * Math.PI) / 4;
export const sideOf = (p: Place): "left" | "right" => (p < 4 ? "right" : "left");
export const quarterOf = (p: Place) => Math.floor(p / 2);

export interface Planned {
  kind: Kind;
  place: Place;
  /** From the start of the part it belongs to, in milliseconds. */
  due: number;
  shown: number;
  /** 0 = warm-up (or practice), else the block's number. */
  block: number;
}

/** Fewest and most rocks between two rockets, or two rows of them: one at a time, 2 to 8 in the plan's mix A and 1 to 6 in mix B. */
export function rocksBetween(s: Pick<RockSettings, "rocks_q" | "rockets_q" | "rockets_row" | "blocks">): [number, number] {
  const all = rowsOfGame(s).map((rows) => between(s.rocks_q, rows.length));
  return [Math.min(...all.map((x) => x[0])), Math.max(...all.map((x) => x[1]))];
}
function between(rocks_q: number, rows: number): [number, number] {
  const share = (4 * rocks_q) / rows;
  return [share >= 4 ? 2 : share >= 1 ? 1 : 0, Math.floor(share + 3.5)];
}

/** The kinds of one block with these rows, in this order. `since` is how many rocks came after the last rocket before it. */
function kindsOf(s: RockSettings, rows: number[], since: number, rnd: () => number): Kind[] {
  let at = 0;
  return spaced(4 * s.rocks_q, rows.length, between(s.rocks_q, rows.length), since, rnd).flatMap((rare): Kind[] => (rare ? Array<Kind>(rows[at++]!).fill("rocket") : ["rock"]));
}
/** Mixes the rows of each block, so that the same length comes at most twice one after the other, also from block to block, wherever that is possible. */
function mixedRows(s: RockSettings, rnd: () => number): number[][] {
  const before: number[] = [];
  return rowsOfGame(s).map((rows) => {
    if (s.rockets_row === 1) return rows;
    const same = (order: number[]) => [...before.slice(-2), ...order].filter((n, i, a) => i > 1 && n === a[i - 1] && n === a[i - 2]).length;
    let best = shuffle([...rows], rnd);
    for (let round = 0; round < 300 && same(best); round++) {
      const next = shuffle([...rows], rnd);
      if (same(next) < same(best)) best = next;
    }
    before.push(...best);
    return best;
  });
}

/** Every quarter gets the same number of each kind, and no place is used twice in a row. */
function placesOf(kinds: Kind[], block: number, before: Place, rnd: () => number): Place[] {
  const bag = (kind: Kind) => shuffle(kinds.filter((k) => k === kind).map((_, i) => 2 * (i % 4) + ((Math.floor(i / 4) + (i % 4) + block) % 2)), rnd);
  const bags = { rock: bag("rock"), rocket: bag("rocket") }, out = kinds.map((k) => bags[k].pop()!);
  const clash = (i: number) => out[i] === (i ? out[i - 1] : before) || out[i] === out[i + 1];
  for (let round = 0; round < 100_000; round++) {
    const i = out.findIndex((_, k) => clash(k));
    if (i < 0) return out;
    const j = Math.floor(rnd() * out.length);
    if (kinds[i] === kinds[j]) [out[i], out[j]] = [out[j]!, out[i]!];
  }
  throw new Error("no order found");
}

/** Shorter, average and longer times in turn, mixed, that together last exactly as long as the average would. */
function timesOf(n: number, every_s: number, rnd: () => number): number[] {
  const uneven = Math.floor(n / 3);
  return shuffle(Array.from({ length: n }, (_, i) => Math.round((every_s + (i < uneven ? -EVERY_SPREAD_S : i < 2 * uneven ? EVERY_SPREAD_S : 0)) * 1000)), rnd);
}

const SEED = 4177;
const WARM_UP: Kind[] = ["rock", "rock", "rock", "rocket", "rock", "rock", "rocket", "rock"];
/** Where rockets can follow each other, the player meets one alone and two together before anything counts. */
const WARM_UP_ROW: Kind[] = ["rock", "rock", "rocket", "rock", "rock", "rocket", "rocket", "rock"];

/** The whole game: the warm-up, which is not counted, and the blocks. */
export function gameOrder(s: RockSettings): Planned[] {
  const rnd = seeded(SEED), out: Planned[] = [];
  let at = LEAD_S * 1000, last: Place = -1;
  const add = (kinds: Kind[], block: number) => {
    const places = placesOf(kinds, block, last, rnd), times = timesOf(kinds.length, s.every_s, rnd);
    kinds.forEach((kind, i) => {
      out.push({ kind, place: places[i]!, due: at, shown: Math.round(s.shown_s * 1000), block });
      at += times[i]!;
    });
    last = places.at(-1)!;
  };
  add(s.rockets_row > 1 ? WARM_UP_ROW : WARM_UP, 0);
  const rows = mixedRows(s, rnd);
  for (let b = 1; b <= s.blocks; b++) {
    const since = out.length - 1 - out.findLastIndex((o) => o.kind === "rocket");
    add(kindsOf(s, rows[b - 1]!, since, rnd), b);
  }
  return out;
}
/** When the last object's time is over and the ending begins, in milliseconds. */
export const mainEnds = (s: RockSettings) => Math.round((LEAD_S + (WARM_UP_N + 4 * (s.rocks_q + s.rockets_q) * s.blocks) * s.every_s) * 1000);

export const PRACTICE_SLOW_N = 8;
/** How much slower the first part of the practice is. */
const SLOWER = 1.6;
const PRACTICE: Kind[] = ["rock", "rocket", "rock", "rock", "rock", "rocket", "rock", "rock"];
const PRACTICE_REAL: Kind[] = ["rock", "rock", "rocket", "rock", "rock", "rock", "rock", "rocket", "rock", "rock", "rock", "rocket", "rock", "rock", "rock", "rock"];
/** Eight slow objects, then sixteen at the real pace: 13 rocks and 3 rockets, which decide whether it is passed. */
export function practiceOrder(s: RockSettings, round: number): { objects: Planned[]; ends: number } {
  const rnd = seeded(SEED + 1 + round), slow = placesOf(PRACTICE, 0, -1, rnd), real = placesOf(PRACTICE_REAL, 0, slow.at(-1)!, rnd);
  let at = 1000;
  const objects: Planned[] = [];
  const add = (kinds: Kind[], places: Place[], by: number, block: number) =>
    kinds.forEach((kind, i) => {
      objects.push({ kind, place: places[i]!, due: at, shown: Math.round(s.shown_s * 1000 * by), block });
      at += Math.round(s.every_s * 1000 * by);
    });
  add(PRACTICE, slow, SLOWER, 0);
  add(PRACTICE_REAL, real, 1, 1);
  return { objects, ends: at };
}

/**
 * What a game of Rock or Rocket leaves behind and the measures worked out from it (ADR 0050). Pure. The game sends the
 * record; the results screen shows the summary. Left and right are sides of the screen, never of the brain.
 */
import { sideOf, type Kind, type Place } from "./order.ts";
import type { RockSettings } from "./settings.ts";

/** A press sooner than this after an object appeared was not an answer to it. */
export const EARLY_MS = 150;
/** An object drawn later than this is left out. */
export const LATE_DRAW_MS = 50;
/** With this few rockets pressed there is no room to show improvement. */
export const NO_ROOM = 2;

export interface ObjectRecord {
  kind: Kind;
  place: Place;
  /** 0 = warm-up, else the block's number. */
  block: number;
  /** When it should have been drawn, was drawn and left, in milliseconds of play. Null = never on the screen. */
  due: number;
  drawn: number | null;
  hidden: number | null;
  /** Every press until the next object, in milliseconds after it was drawn. The first one is the answer. */
  presses: number[];
  /** A pause interrupted it. */
  cut?: true;
}
export type InputWay = "touch" | "mouse" | "pen" | "keyboard" | "controller" | "mixed";
export interface RockRecord {
  v: 1;
  objects: ObjectRecord[];
  practice: { tries: number; passed: boolean };
  input: InputWay | null;
  interruptions: number;
  /** Less background movement. */
  calm: boolean;
  screen: { width: number; height: number; direction: "landscape" | "portrait" | "changed" };
  /** Pictures drawn, how many came late (more than 25 ms after the one before), and the longest wait. */
  frames: { drawn: number; slow: number; longest_ms: number };
}

/**
 * hit / missed: a rock. left / pressed: a rocket. unclear: a rocket pressed so soon that the press may have been meant
 * for the unanswered rock before it. early: pressed too soon to be an answer. not_counted: drawn late, or interrupted.
 */
export type Outcome = "hit" | "missed" | "left" | "pressed" | "unclear" | "early" | "not_counted";
export function outcomeOf(o: ObjectRecord, before: ObjectRecord | undefined): Outcome {
  if (o.cut || o.drawn === null || o.drawn - o.due > LATE_DRAW_MS) return "not_counted";
  const first = o.presses[0];
  if (first === undefined) return o.kind === "rock" ? "missed" : "left";
  if (first < EARLY_MS) return o.kind === "rocket" && before?.kind === "rock" && before.presses.length === 0 && !before.cut ? "unclear" : "early";
  return o.kind === "rock" ? "hit" : "pressed";
}

export interface Part {
  rocks: number;
  missed: number;
  rockets: number;
  pressed: number;
  /** Null when there are too few hits. */
  median_ms: number | null;
}
export interface RockSummary {
  rocks: { judged: number; missed: number; hit: number };
  rockets: { judged: number; pressed: number };
  median_ms: number | null;
  /** Standard deviation of the press times. */
  spread_ms: number | null;
  unclear: number;
  early: number;
  not_counted: number;
  extra_presses: number;
  /** Shown only with enough objects that can be judged. */
  enough: { rocks: boolean; rockets: boolean };
  no_room: boolean;
  first_half: Part;
  second_half: Part;
  left: Part;
  right: Part;
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function summarise(r: RockRecord, s: Pick<RockSettings, "least_rocks" | "least_rockets" | "blocks">): RockSummary {
  const all = r.objects.map((o, i) => ({ o, is: outcomeOf(o, r.objects[i - 1]) })).filter((x) => x.o.block > 0);
  const n = (list: typeof all, ...is: Outcome[]) => list.filter((x) => is.includes(x.is)).length;
  const times = (list: typeof all) => list.filter((x) => x.is === "hit").map((x) => x.o.presses[0]!);
  const half = Math.ceil(s.least_rocks / 2);
  const part = (test: (o: ObjectRecord) => boolean): Part => {
    const list = all.filter((x) => test(x.o)), t = times(list);
    return { rocks: n(list, "hit", "missed"), missed: n(list, "missed"), rockets: n(list, "left", "pressed"), pressed: n(list, "pressed"), median_ms: t.length >= half ? median(t) : null };
  };
  const t = times(all), mean = t.reduce((a, b) => a + b, 0) / t.length, enough = t.length >= s.least_rocks;
  const rocks = { judged: n(all, "hit", "missed"), missed: n(all, "missed"), hit: n(all, "hit") }, rockets = { judged: n(all, "left", "pressed"), pressed: n(all, "pressed") };
  const middle = s.blocks * 0.5, blockHalf = (o: ObjectRecord) => {
    if (s.blocks % 2 === 0) return o.block <= middle ? 1 : 2;
    // An odd number of blocks: the middle one is cut in two.
    const at = r.objects.filter((x) => x.block === o.block);
    return o.block < middle + 0.5 || (o.block === middle + 0.5 && at.indexOf(o) < at.length / 2) ? 1 : 2;
  };
  return {
    rocks,
    rockets,
    median_ms: enough ? median(t) : null,
    spread_ms: enough ? Math.sqrt(t.reduce((a, b) => a + (b - mean) ** 2, 0) / (t.length - 1)) : null,
    unclear: n(all, "unclear"),
    early: n(all, "early"),
    not_counted: n(all, "not_counted"),
    extra_presses: all.reduce((a, x) => a + Math.max(0, x.o.presses.length - 1), 0),
    enough: { rocks: rocks.judged >= s.least_rocks, rockets: rockets.judged >= s.least_rockets },
    no_room: rockets.pressed <= NO_ROOM,
    first_half: part((o) => blockHalf(o) === 1),
    second_half: part((o) => blockHalf(o) === 2),
    left: part((o) => sideOf(o.place) === "left"),
    right: part((o) => sideOf(o.place) === "right"),
  };
}

/** How many of the rockets two visits can differ by through chance alone, for someone who presses this many. */
export function chanceGap(pressed: number, of: number): number {
  const p = (pressed + 2) / (of + 4); // kept away from 0 and 1, where a few objects say little
  return Math.floor(1.96 * Math.sqrt(2 * of * p * (1 - p)));
}
/** Left and right press times can differ by this much through chance alone. */
export const CHANCE_SIDE_MS = 30;

/** Whether the practice was passed: only the sixteen objects at the real pace decide. */
export function passed(objects: ObjectRecord[], s: Pick<RockSettings, "pass_rocks" | "pass_rockets">): boolean {
  const is = objects.map((o, i) => ({ block: o.block, is: outcomeOf(o, objects[i - 1]) })).filter((x) => x.block > 0);
  return is.filter((x) => x.is === "hit").length >= s.pass_rocks && is.filter((x) => x.is === "left").length >= s.pass_rockets;
}

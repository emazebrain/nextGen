/**
 * What a game of Crowded Sky leaves behind and the measures worked out from it (ADR 0053). Pure. The game sends the
 * record; the results screen shows the summary.
 */
import type { Played } from "@emb/game-sdk/challenge";
import type { Shape } from "@emb/game-sdk/shapes";
import { groupOf, type Group, type Outcome } from "@emb/game-sdk/stats";
import type { CrowdedSettings } from "./settings.ts";
import { PRACTICE } from "./settings.ts";
import { fits, rulesOf, sharesPattern, sharesShape, sideOf, TARGET, THINGS, type Item, type Rule, type Side } from "./sky.ts";

/** A tap sooner than this after the satellites appeared was not an answer to them. */
export const EARLY_MS = 150;

export interface SkyRecord {
  /** The look to find. Missing = the striped round one, as in every game before the targets changed (ADR 0065). */
  target?: number;
  /** Every satellite and its place. Empty = never on the screen. */
  items: Item[];
  /** When it was drawn, in milliseconds of play. */
  drawn: number | null;
  /** Every tap in order: milliseconds after the sky appeared, and the satellite's number, or null for an empty place. */
  taps: Array<[number, number | null]>;
  /** A pause interrupted it. */
  cut?: true;
}
export interface RoundRecord {
  rule: Rule;
  changed: boolean;
  /** Where the targets change: the shape this sign or another one asks for (ADR 0065). */
  shape?: Shape;
  side: Side;
  items: Item[];
  drawn: number | null;
  /** The number of the satellite that was tapped first. */
  answer: number | null;
  ms: number | null;
  /** Taps that were not the answer: too soon, on an empty place, or after it. */
  extra: number;
  cut?: true;
}
export interface CrowdedRecord extends Played {
  v: 1;
  skies: SkyRecord[];
  rounds: RoundRecord[];
}

export const kindOf = (r: RoundRecord) => (r.answer === null ? null : r.items[r.answer]![0]);
export const outcomeOf = (r: RoundRecord): Outcome => (r.cut || r.drawn === null ? "not_counted" : r.answer === null ? "none" : fits(kindOf(r)!, r.rule) ? "right" : "wrong");

export interface Found {
  targets: number;
  found: number;
}
export interface CrowdedSummary {
  /** Nearly all skies, and nearly all rounds, have to count. */
  enough: { skies: boolean; rounds: boolean };
  skies: Found & { left: Found; right: Found };
  /** Different satellites that were no target, and what they had in common with one. */
  wrong_taps: { all: number; same_pattern: number; same_shape: number };
  /** Taps on empty places. */
  strays: number;
  rounds: Group;
  changed: Group;
  same: Group;
  left: Group;
  right: Group;
  /** Wrong rounds: the satellite another sign asks for, or a plain one. */
  wrong: { other_sign: number; plain: number };
  none: number;
  not_counted: { skies: number; rounds: number };
  extra: number;
}
const LEAST_SHARE = 0.8;
export const targetOf = (s: SkyRecord): number => s.target ?? TARGET!;

const tapped = (s: SkyRecord): Item[] => [...new Set(s.taps.map(([, i]) => i))].filter((i) => i !== null).map((i) => s.items[i]!);
const found = (skies: SkyRecord[], side?: Side): Found => {
  const n = (list: (s: SkyRecord) => Item[]) => skies.reduce((a, s) => a + list(s).filter((i) => i[0] === targetOf(s) && (!side || sideOf(i) === side)).length, 0);
  return { targets: n((s) => s.items), found: n(tapped) };
};

export function summarise(r: CrowdedRecord, s: Pick<CrowdedSettings, "sky_n" | "rounds_n">): CrowdedSummary {
  const skies = r.skies.filter((x) => !x.cut && x.drawn !== null), wrong = (test: (kind: number, target: number) => boolean) => skies.reduce((a, x) => a + tapped(x).filter((i) => test(i[0], targetOf(x))).length, 0);
  const group = (test: (x: RoundRecord) => boolean, times = true) => groupOf(r.rounds.filter(test).map((x) => ({ is: outcomeOf(x), ms: x.ms })), times);
  const rounds = group(() => true), part = (test: (x: RoundRecord) => boolean) => group(test, rounds.median_ms !== null), n = (o: Outcome) => r.rounds.filter((x) => outcomeOf(x) === o);
  // Another sign could ask for it: it is the only one of its kind there. Where dots are plain, there are many.
  const asked = (x: RoundRecord) => (x.shape ? askedOf(x.shape, kindOf(x)!) : askedBefore(x));
  const askedOf = (shape: Shape, kind: number) => THINGS[kind]!.pattern !== "blank" || THINGS[kind]!.shape === shape;
  const askedBefore = (x: RoundRecord) => rulesOf(3).some((rule) => fits(kindOf(x)!, rule) && x.items.filter(([kind]) => fits(kind, rule)).length === 1);
  const same_pattern = wrong(sharesPattern), same_shape = wrong(sharesShape);
  return {
    enough: { skies: skies.length >= LEAST_SHARE * s.sky_n, rounds: rounds.judged >= LEAST_SHARE * s.rounds_n },
    skies: { ...found(skies), left: found(skies, "left"), right: found(skies, "right") },
    wrong_taps: { all: same_pattern + same_shape, same_pattern, same_shape },
    strays: skies.reduce((a, x) => a + x.taps.filter(([, i]) => i === null).length, 0),
    rounds,
    changed: part((x) => x.changed),
    same: part((x) => !x.changed),
    left: part((x) => x.side === "left"),
    right: part((x) => x.side === "right"),
    wrong: { other_sign: n("wrong").filter(asked).length, plain: n("wrong").filter((x) => !asked(x)).length },
    none: n("none").length,
    not_counted: { skies: r.skies.length - skies.length, rounds: n("not_counted").length },
    extra: r.rounds.reduce((a, x) => a + x.extra, 0),
  };
}

/** Whether the practice was passed: every target of its sky found, and enough rounds right. */
export const passed = (r: Pick<CrowdedRecord, "skies" | "rounds">, s: Pick<CrowdedSettings, "pass_n">) => found(r.skies).found >= PRACTICE.targets && r.rounds.filter((x) => outcomeOf(x) === "right").length >= s.pass_n;

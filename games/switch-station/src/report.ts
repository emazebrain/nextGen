/**
 * What a game of Switch Station leaves behind and the measures worked out from it (ADR 0052). Pure. The game sends the
 * record; the results screen shows the summary.
 */
import type { Played } from "@emb/game-sdk/challenge";
import { groupOf, type Group, type Outcome } from "@emb/game-sdk/stats";
import type { Part, Planned, Rule, Side } from "./order.ts";
import type { SwitchSettings } from "./settings.ts";

/** A press sooner than this after a box appeared was not an answer to it. */
export const EARLY_MS = 150;

export interface BoxRecord {
  part: Part;
  rule: Rule;
  changed: boolean | null;
  side: Side;
  /** When it was drawn, in milliseconds of play. Null = never on the screen. */
  drawn: number | null;
  answer: Side | null;
  /** From the box being drawn to the answer. */
  ms: number | null;
  /** Presses that were not the answer: before it could be one, or after it. */
  extra: number;
  /** A pause interrupted it. */
  cut?: true;
}
export interface SwitchRecord extends Played {
  v: 1;
  boxes: BoxRecord[];
}
export const recordOf = (p: Planned): BoxRecord => ({ part: p.part, rule: p.rule, changed: p.changed, side: p.side, drawn: null, answer: null, ms: null, extra: 0 });

export const outcomeOf = (b: BoxRecord): Outcome => (b.cut || b.drawn === null ? "not_counted" : b.answer === null ? "none" : b.answer === b.side ? "right" : "wrong");

export interface SwitchSummary {
  /** Nearly all mixed boxes have to count. */
  enough: boolean;
  mixed: Group;
  one: Group;
  changed: Group;
  same: Group;
  left: Group;
  right: Group;
  wrong: number;
  none: number;
  not_counted: number;
  extra: number;
}
const LEAST_SHARE = 0.8;

export function summarise(r: SwitchRecord, s: Pick<SwitchSettings, "mixed_n">): SwitchSummary {
  const mixed = r.boxes.filter((b) => b.part === 3), n = (o: Outcome) => mixed.filter((b) => outcomeOf(b) === o).length;
  const group = (list: BoxRecord[], times = true) => groupOf(list.map((b) => ({ is: outcomeOf(b), ms: b.ms })), times);
  const all = group(mixed);
  // Whether a time is shown at all is decided by the mixed part as a whole.
  const part = (test: (b: BoxRecord) => boolean) => group(mixed.filter(test), all.median_ms !== null);
  return {
    enough: all.judged >= LEAST_SHARE * s.mixed_n,
    mixed: all,
    one: group(r.boxes.filter((b) => b.part !== 3)),
    changed: part((b) => b.changed === true),
    same: part((b) => b.changed === false),
    left: part((b) => b.side === "left"),
    right: part((b) => b.side === "right"),
    wrong: n("wrong"),
    none: n("none"),
    not_counted: n("not_counted"),
    extra: mixed.reduce((a, b) => a + b.extra, 0),
  };
}

/** Whether the practice was passed: enough right in each half. */
export const passed = (boxes: BoxRecord[], s: Pick<SwitchSettings, "pass_n">) => ([1, 3] as const).every((p) => boxes.filter((b) => b.part === p && outcomeOf(b) === "right").length >= s.pass_n);

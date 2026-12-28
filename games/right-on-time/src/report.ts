/**
 * What a game of Right on Time leaves behind and the measures worked out from it (ADR 0054). Pure. The game sends the
 * record; the results screen shows the summary.
 */
import type { InputWay, Played } from "@emb/game-sdk/challenge";
import { median, spread } from "@emb/game-sdk/stats";
import type { PlannedGate } from "./course.ts";
import { gameFacts, LATE_S, type OnTimeSettings } from "./settings.ts";

/** A press sooner than this after a gate changed was not an answer to the change. */
export const EARLY_MS = 150;
/** A gate whose change was drawn later than this is left out. */
export const LATE_DRAW_MS = 50;
export const LINE_EVERY_MS = 100;
/** The first seconds of the line are for finding it. */
export const LINE_SETTLE_MS = 3000;

export interface GateRecord {
  closed: boolean;
  half: 1 | 2;
  /** When it should have changed, was seen to change, and was due, in milliseconds of play. Null = never seen. */
  tell: number;
  drawn: number | null;
  due: number;
  /** Every press between this gate's change and the next one's, in milliseconds from the arrival: negative is before it. */
  presses: number[];
  cut?: true;
}
export interface OnTimeRecord extends Played {
  v: 1;
  /** Where the ship and the line were, ten times a second, in thousandths of the track's width. */
  line: { ship: number[]; line: number[] };
  steer: InputWay | null;
  gates: GateRecord[];
}
export const recordOf = ({ closed, half, tell, due }: PlannedGate): GateRecord => ({ closed, half, tell, drawn: null, due, presses: [] });

/**
 * caught / missed: an open gate. left / pressed: a closed one. unclear: a closed gate pressed so soon after its change
 * that the press may have been meant for the unanswered open gate before it. early: pressed too soon to be an answer.
 */
export type Outcome = "caught" | "missed" | "left" | "pressed" | "unclear" | "early" | "not_counted";
export function outcomeOf(g: GateRecord, before: GateRecord | undefined): Outcome {
  if (g.cut || g.drawn === null || g.drawn - g.tell > LATE_DRAW_MS) return "not_counted";
  const first = g.presses[0];
  if (first === undefined || first > LATE_S * 1000) return g.closed ? "left" : "missed";
  if (g.due + first < g.drawn + EARLY_MS) return g.closed && before && !before.closed && !before.cut && !before.presses.length ? "unclear" : "early";
  return g.closed ? "pressed" : "caught";
}

export interface Part {
  closed: number;
  pressed: number;
  open: number;
  missed: number;
  /** How early (below 0) or late the presses at open gates were, and how much that varied. Null with too few. */
  median_ms: number | null;
  spread_ms: number | null;
}
export interface OnTimeSummary {
  /** Average distance from the line, as a share of the track's width. Null when too little was recorded. */
  off_line: number | null;
  /** Nearly all gates have to count. */
  enough: boolean;
  all: Part;
  first_half: Part;
  second_half: Part;
  unclear: number;
  early: number;
  not_counted: number;
  extra: number;
}
const LEAST_SHARE = 0.8;
const LEAST_TIMES = 10;

export function summarise(r: Pick<OnTimeRecord, "line" | "gates">, s: OnTimeSettings): OnTimeSummary {
  const all = r.gates.map((g, i) => ({ g, is: outcomeOf(g, r.gates[i - 1]) }));
  const n = (list: typeof all, ...is: Outcome[]) => list.filter((x) => is.includes(x.is)).length;
  const part = (list: typeof all): Part => {
    const ms = list.filter((x) => x.is === "caught").map((x) => x.g.presses[0]!), ok = ms.length >= LEAST_TIMES;
    return { closed: n(list, "left", "pressed"), pressed: n(list, "pressed"), open: n(list, "caught", "missed"), missed: n(list, "missed"), median_ms: ok ? median(ms) : null, spread_ms: ok ? spread(ms) : null };
  };
  const whole = part(all), { open, closed } = gameFacts(s), { ship, line } = r.line, samples = (s.line_s * 1000 - LINE_SETTLE_MS) / LINE_EVERY_MS;
  return {
    off_line: ship.length >= LEAST_SHARE * samples ? ship.reduce((a, x, i) => a + Math.abs(x - line[i]!), 0) / ship.length / 1000 : null,
    enough: whole.closed >= LEAST_SHARE * closed && whole.open >= LEAST_SHARE * open,
    all: whole,
    first_half: part(all.filter((x) => x.g.half === 1)),
    second_half: part(all.filter((x) => x.g.half === 2)),
    unclear: n(all, "unclear"),
    early: n(all, "early"),
    not_counted: n(all, "not_counted"),
    extra: all.reduce((a, { g, is }) => a + g.presses.length - (is === "caught" || is === "pressed" || is === "unclear" || is === "early" ? 1 : 0), 0),
  };
}

/** Whether the practice was passed: only its gates decide. */
export function passed(gates: GateRecord[], s: Pick<OnTimeSettings, "pass_open" | "pass_closed">): boolean {
  const is = gates.map((g, i) => outcomeOf(g, gates[i - 1]));
  return is.filter((x) => x === "caught").length >= s.pass_open && is.filter((x) => x === "left").length >= s.pass_closed;
}

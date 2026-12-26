/**
 * What a ride leaves behind and the measures worked out from it (ADR 0047). Pure. The game sends the record; the
 * results screen shows the summary. Left and right are sides of the screen and of the path, never of the brain.
 */
import type { HelperType, PathPart, Side } from "./course.ts";
import type { ObstacleType, PerQuarter, Thing } from "./settings.ts";

export interface ObstacleRecord {
  type: ObstacleType;
  side: "left" | "right";
  part: PathPart;
  /** 0 during the ride without counting, else the sprint's number. */
  sprint: number;
  /** jumped: over a ramp, so steering was not needed. protected: a healing pack took the crash. */
  outcome: "avoided" | "hit" | "protected" | "jumped";
  /** From the obstacle appearing to the first steering move away; null when it was not in the way or nothing was done. */
  reaction_ms: number | null;
  in_the_way: boolean;
  kph: number;
  at_s: number;
}
export interface TokenTally {
  part: PathPart;
  side: "left" | "right";
  sprint: number;
  in_reach: number;
  collected: number;
}
export interface HelperRecord {
  type: HelperType;
  side: "left" | "right";
  part: PathPart;
  sprint: number;
  collected: boolean;
}
export interface SprintRecord {
  n: number;
  object: Thing;
  distractors: Thing[];
  /** What appeared in each quarter: top left, top right, bottom left, bottom right. */
  objects: PerQuarter;
  decoys: PerQuarter;
  correct: number;
  options: number[];
  /** null = no answer in time. */
  answer: number | null;
  answer_ms: number | null;
}
export interface SpeedChange {
  at_s: number;
  kph: number;
  cause: "tokens" | ObstacleType | "pit_stop";
}
export interface RideRecord {
  v: 1;
  obstacles: ObstacleRecord[];
  tokens: TokenTally[];
  helpers: HelperRecord[];
  sprints: SprintRecord[];
  speed: SpeedChange[];
  packs: { collected: number; used: number; stolen: number };
  narrow: Array<{ from_s: number; to_s: number }>;
  tokens_total: number;
  top_kph: number;
  /** Less background movement: compared only with other calm rides. */
  calm: boolean;
}

/** What the host needs to compare with the eyes: when and where something was on the screen, on the frame's own clock. */
export interface ScreenLog {
  items: Array<{ from: number; to: number; x: number; counts: boolean }>;
  parts: Array<{ from: number; to: number; part: PathPart; counting: boolean }>;
}

export interface Share {
  n: number;
  of: number;
  /** 0–1, or null when there was nothing to measure. */
  share: number | null;
}
const share = (n: number, of: number): Share => ({ n, of, share: of ? n / of : null });
const median = (a: number[]): number | null => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2);
};

export interface CountSummary {
  correct: number;
  answered: number;
  asked: number;
  /** Average distance from the right number over the answered questions. */
  off_by: number | null;
}
export interface RideSummary {
  avoided: Share;
  tokens: Share;
  by_part: Record<PathPart, { avoided: Share; tokens: Share }>;
  by_side: Record<"left" | "right", { avoided: Share; tokens: Share }>;
  reaction_ms: number | null;
  reactions: number;
  counting: CountSummary;
  /** Sprints whose distractors are only the same object in another colour, and only other objects. */
  same_object: CountSummary;
  other_object: CountSummary;
  first_sprint: { avoided: Share } | null;
  last_sprint: { avoided: Share } | null;
  /** null when the ride had no part without counting. */
  without_counting: Share | null;
  with_counting: Share;
}

const steered = (o: ObstacleRecord[]) => share(o.filter((x) => x.outcome === "avoided").length, o.filter((x) => x.outcome !== "jumped").length);
const collected = (t: TokenTally[]) => share(t.reduce((s, x) => s + x.collected, 0), t.reduce((s, x) => s + x.in_reach, 0));
const counts = (s: SprintRecord[]): CountSummary => {
  const answered = s.filter((x) => x.answer !== null);
  return {
    asked: s.length,
    answered: answered.length,
    correct: answered.filter((x) => x.answer === x.correct).length,
    off_by: answered.length ? answered.reduce((n, x) => n + Math.abs(x.answer! - x.correct), 0) / answered.length : null,
  };
};
const shape = (t: Thing) => t.split(".")[0];

export function summarise(r: Pick<RideRecord, "obstacles" | "tokens" | "sprints">): RideSummary {
  const where = <T extends "left" | "right" | PathPart>(key: "part" | "side", v: T) => ({
    avoided: steered(r.obstacles.filter((o) => o[key] === v)),
    tokens: collected(r.tokens.filter((t) => t[key] === v)),
  });
  const reactions = r.obstacles.flatMap((o) => (o.reaction_ms === null ? [] : [o.reaction_ms]));
  const same = (s: SprintRecord) => s.distractors.every((d) => shape(d) === shape(s.object));
  const other = (s: SprintRecord) => s.distractors.every((d) => shape(d) !== shape(s.object));
  const n = r.sprints.map((s) => s.n);
  const inSprint = (k: number) => ({ avoided: steered(r.obstacles.filter((o) => o.sprint === k)) });
  const free = r.obstacles.filter((o) => o.sprint === 0);
  return {
    avoided: steered(r.obstacles),
    tokens: collected(r.tokens),
    by_part: { left: where("part", "left"), right: where("part", "right"), straight: where("part", "straight") },
    by_side: { left: where("side", "left"), right: where("side", "right") },
    reaction_ms: median(reactions),
    reactions: reactions.length,
    counting: counts(r.sprints),
    same_object: counts(r.sprints.filter(same)),
    other_object: counts(r.sprints.filter(other)),
    first_sprint: n.length > 1 ? inSprint(Math.min(...n)) : null,
    last_sprint: n.length > 1 ? inSprint(Math.max(...n)) : null,
    without_counting: free.length ? steered(free) : null,
    with_counting: steered(r.obstacles.filter((o) => o.sprint > 0)),
  };
}

export const sideOf = (x: number): "left" | "right" => (x < 0 ? "left" : "right");
export type { Side };

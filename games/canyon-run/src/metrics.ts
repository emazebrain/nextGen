/** Canyon Run's results: what happened at every obstacle, sign and animal, and the sums of it. Pure. */
import { median, spread } from "@emb/game-sdk/stats";
import type { AnimalKind, Obstacle, ObstacleKind, RaceEngine, Side, Sign } from "./engine.ts";

export interface ObstacleRow {
  t_ms: number;
  kind: ObstacleKind;
  side: Side;
  avoided: boolean;
  reaction_ms: number | null;
  animal: boolean;
  with_sign: boolean;
}
export interface SignRow {
  t_ms: number;
  go: boolean;
  answer_ms: number | null;
  animal: boolean;
  after_switch: boolean;
  with_obstacle: boolean;
}
export interface AnimalRow {
  t_ms: number;
  kind: AnimalKind;
  side: Side;
}
export interface RaceLog {
  obstacles: ObstacleRow[];
  signs: SignRow[];
  animals: AnimalRow[];
}
export const obstacleRow = (o: Obstacle): ObstacleRow => ({ t_ms: Math.round(o.shownAt * 1000), kind: o.kind, side: o.side, avoided: o.hitAt === null, reaction_ms: o.reactionMs, animal: o.animal, with_sign: o.withSign });
export const signRow = (s: Sign): SignRow => ({ t_ms: Math.round(s.shownAt! * 1000), go: s.go, answer_ms: s.answerMs, animal: s.animal, after_switch: s.afterSwitch, with_obstacle: s.withObstacle });

/** How many of how many. Counts, because one race has few of some things. */
export interface Count {
  n: number;
  of: number;
}
export interface Part {
  obstacles: Count;
  go: Count;
  no_go: Count;
  /** The middle one of the times to the first steering move. Null with fewer than three. */
  reaction_ms: number | null;
}
export function partOf(log: Pick<RaceLog, "obstacles" | "signs">, of: (row: ObstacleRow | SignRow) => boolean = () => true): Part {
  const obstacles = log.obstacles.filter(of), signs = log.signs.filter(of), go = signs.filter((s) => s.go), no = signs.filter((s) => !s.go);
  const times = obstacles.flatMap((o) => (o.reaction_ms === null ? [] : [o.reaction_ms]));
  return {
    obstacles: { n: obstacles.filter((o) => o.avoided).length, of: obstacles.length },
    go: { n: go.filter((s) => s.answer_ms !== null).length, of: go.length },
    no_go: { n: no.filter((s) => s.answer_ms === null).length, of: no.length },
    reaction_ms: times.length >= 3 ? Math.round(median(times)) : null,
  };
}
export interface RaceResult {
  log: RaceLog;
  all: Part;
  left: Part;
  right: Part;
  animal: Part;
  no_animal: Part;
  first_half: Part;
  second_half: Part;
  after_switch: Part | null;
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const share = (c: Count) => (c.of ? r3(c.n / c.of) : null);

export function summarise(log: RaceLog, e: RaceEngine): Record<string, number | object | null> {
  const all = partOf(log), side = (x: Side) => partOf({ obstacles: log.obstacles.filter((o) => o.side === x), signs: [] }), half = (e.time * 1000) / 2;
  const times = log.obstacles.flatMap((o) => (o.reaction_ms === null ? [] : [o.reaction_ms])), goTimes = log.signs.flatMap((s) => (s.go && s.answer_ms !== null ? [s.answer_ms] : []));
  const race: RaceResult = {
    log, all, left: side("L"), right: side("R"), // physical-ok: a side of the screen
    animal: partOf(log, (r) => r.animal), no_animal: partOf(log, (r) => !r.animal),
    first_half: partOf(log, (r) => r.t_ms < half), second_half: partOf(log, (r) => r.t_ms >= half),
    after_switch: e.switchedAt === null ? null : partOf({ obstacles: [], signs: log.signs.filter((s) => s.after_switch) }),
  };
  const sway = (w: { m: number; s: number }) => (w.s >= 3 ? r3(w.m / w.s) : null), driven = e.onRoadS + e.offRoadS;
  return {
    obstacles_avoided: share(all.obstacles),
    obstacle_reaction_ms: all.reaction_ms,
    // How much the times differ from one another, next to their size. Needs eight to mean anything.
    reaction_variability: times.length >= 8 ? r3(spread(times) / (times.reduce((a, b) => a + b, 0) / times.length)) : null,
    on_road: driven > 0 ? r3(e.onRoadS / driven) : null,
    go_caught: share(all.go),
    no_go_held: share(all.no_go),
    go_time_ms: goTimes.length >= 3 ? Math.round(median(goTimes)) : null,
    animals: log.animals.length,
    sway_with_animal: sway(e.sway.with),
    sway_without_animal: sway(e.sway.without),
    stray_presses: e.strayPresses,
    place: e.place,
    top_speed: e.topSpeed,
    best_streak: e.bestStreak,
    race,
  };
}

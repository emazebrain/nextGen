/**
 * What appears in Down They Go: the two references and the stream of pictures (spec 2026-12-08). Pure; seeded rng.
 *
 * A "set" is one pair of references with the way of travel that goes with it. Both references and every picture in
 * the lane come from one category, so telling them apart takes recognition and not just category.
 */
import type { RegionCompass, RegionDirection, RegionParam } from "@emb/game-sdk";
import { HUE_SHIFTS, type Picture } from "@emb/game-sdk/objects";
import { LEAN, levelSettings } from "./config.ts";
import type { Item, Kind } from "./engine.ts";
import { travelFor, vertical, type Travel } from "./layout.ts";

export const MOVEMENT_TYPES = ["continuous", "intervals", "continuous-continuous", "continuous-intervals", "intervals-continuous", "intervals-intervals"] as const;

/** For each movement type, whether pictures with an even and an odd place in the stream move in intervals. */
const STEPPED: [boolean, boolean][] = [
  [false, false],
  [true, true],
  [false, false],
  [false, true],
  [true, false],
  [true, true],
];

export interface PlanContext {
  /** The pictures the session may show (already narrowed by hemisphere, language and the therapist's category). */
  pool: Picture[];
  /** Pictures that can be shown in another colour: recolourable, colourful enough, and not in black and white. */
  canVary: (p: Picture) => boolean;
  rng: () => number;
  hemisphere: "left" | "right";
  motion?: RegionParam["motion"] | undefined;
  targetLocations?: RegionCompass[] | undefined;
  rotation?: "cw" | "ccw" | undefined;
  /** The therapist's fixed movement type (0–5), or null to follow the region. */
  movementType?: number | null;
  /** Therapist settings: pictures that match neither side, and colour variants among them. */
  noMatch?: boolean;
  colourVariants?: boolean;
  speedScale?: number;
}

export interface RefSet {
  no: number;
  category: string;
  a: Picture;
  b: Picture;
  /** The other pictures of the category: the different-picture mismatches. */
  others: Picture[];
  direction: RegionDirection;
  travel: Travel;
  slant: -1 | 0 | 1;
  movementType: number;
  /** The share of matches that belong to reference A. */
  shareA: number;
}

const pick = <T>(list: readonly T[], rng: () => number): T => list[Math.min(list.length - 1, Math.floor(rng() * list.length))]!;
const validType = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 5;

const WEST: RegionCompass[] = ["W", "NW", "SW"];
const EAST: RegionCompass[] = ["E", "NE", "SE"];
const NORTH: RegionCompass[] = ["N", "NW", "NE"];
const SOUTH: RegionCompass[] = ["S", "SW", "SE"];

/**
 * The share of matches for reference A (the left or upper one): two thirds when the target location is on A's side,
 * one third when it is on B's, half when it is neither. With no brain region the lean follows the table's own
 * pattern: west for the right hemisphere, east for the left.
 */
export function shareForA(travel: Travel, location: RegionCompass | undefined, hemisphere: "left" | "right"): number {
  const loc = location ?? (hemisphere === "right" ? "W" : "E");
  const [towardA, towardB] = vertical(travel) ? [WEST, EAST] : [NORTH, SOUTH];
  return towardA.includes(loc) ? LEAN : towardB.includes(loc) ? 1 - LEAN : 0.5;
}

export class Planner {
  private setNo = 0;
  private lastCategory: string | null = null;
  current!: RefSet;

  constructor(private readonly ctx: PlanContext) {
    this.newSet();
  }

  /** Categories that can make a set: at least two pictures (the references). */
  private categories(): string[] {
    const byCat = new Map<string, number>();
    for (const p of this.ctx.pool) byCat.set(p.category, (byCat.get(p.category) ?? 0) + 1);
    return [...byCat].filter(([, n]) => n >= 2).map(([c]) => c);
  }

  /** A new pair of references, with the way of travel and the movement type that go with it. */
  newSet(): RefSet {
    const { rng } = this.ctx;
    const cats = this.categories();
    if (!cats.length) throw new Error("no category with two pictures");
    // Not the same category twice running, when there is a choice.
    const choice = cats.length > 1 ? cats.filter((c) => c !== this.lastCategory) : cats;
    const category = pick(choice, rng);
    this.lastCategory = category;
    const pictures = this.ctx.pool.filter((p) => p.category === category);
    const a = pick(pictures, rng);
    const b = pick(pictures.filter((p) => p !== a), rng);

    // Direction and movement type come as a pair from the brain region, as in the other games; a movement type the
    // therapist fixed keeps to the directions of the pairs that list that kind of movement.
    const pairs = (this.ctx.motion ?? []).filter((m) => m.directions.length > 0);
    const fixed = validType(this.ctx.movementType);
    const fitting = fixed ? pairs.filter((m) => m.movement_types.includes(this.ctx.movementType as number)) : pairs;
    const pair = (fitting.length ? fitting : pairs).length ? pick(fitting.length ? fitting : pairs, rng) : null;
    const types = (pair?.movement_types ?? []).filter(validType);
    const movementType = fixed ? (this.ctx.movementType as number) : types.length ? pick(types, rng) : 0;
    // No brain region: down they go.
    const direction: RegionDirection = pair ? pick(pair.directions, rng) : "ttb";
    const { travel, slant } = travelFor(direction);
    const location = this.ctx.targetLocations?.length ? pick(this.ctx.targetLocations, rng) : undefined;

    this.current = {
      no: ++this.setNo,
      category,
      a,
      b,
      others: pictures.filter((p) => p !== a && p !== b),
      direction,
      travel,
      slant,
      movementType,
      shareA: shareForA(travel, location, this.ctx.hemisphere),
    };
    return this.current;
  }

  /** The next picture for the lane, at a level. `index` is its place in the stream (0-based). */
  next(level: number, index: number, opts: { matchesOnly?: boolean } = {}): Omit<Item, "id" | "spawnAt" | "crossMs" | "level"> {
    const { rng } = this.ctx;
    const set = this.current;
    const s = levelSettings(level, this.ctx.speedScale);
    const variable = this.ctx.colourVariants === false ? [] : [set.a, set.b].filter((p) => this.ctx.canVary(p));

    let kind: Kind;
    if (!opts.matchesOnly && this.ctx.noMatch !== false && rng() < s.noMatch) {
      const wantColour = variable.length > 0 && rng() < s.colourShare;
      // Whichever kind of mismatch the category can make; a category with neither gives a match.
      kind = wantColour ? "colour" : set.others.length ? "other" : variable.length ? "colour" : rng() < set.shareA ? "a" : "b";
    } else {
      kind = rng() < set.shareA ? "a" : "b";
    }

    let picture = kind === "a" ? set.a : set.b;
    let hue = 0;
    if (kind === "other") picture = pick(set.others, rng);
    if (kind === "colour") {
      picture = pick(variable, rng);
      hue = pick(HUE_SHIFTS, rng);
    }
    const stepped = STEPPED[set.movementType]?.[index % 2] ?? false;
    const cw = (this.ctx.rotation ?? (this.ctx.hemisphere === "right" ? "cw" : "ccw")) === "cw";
    return { kind, picture: picture.id, category: picture.category, hue, steps: stepped ? s.steps : 0, spin: s.rotation && !opts.matchesOnly ? (cw ? 1 : -1) : 0, set: set.no };
  }
}

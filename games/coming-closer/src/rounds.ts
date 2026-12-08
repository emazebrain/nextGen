/** Plans one round: picture, direction, movement type, rotation, where the contour sits, and the timing. Pure; seeded rng. */
import type { RegionCompass, RegionDirection, RegionParam } from "@emb/game-sdk";
import type { Picture } from "@emb/game-sdk/objects";
import { NEAR_DEPTH, START_SIZE, TURN, TURN_REDUCED, approachSpeed, clamp, levelSettings } from "./config.ts";
import type { RoundPlan } from "./engine.ts";
import { DIRECTION_LIST, directionsForType, driftFor, legsFor, placeContour, type Avoid, type Field, type Point } from "./motion.ts";

export interface RoundContext {
  level: number;
  picture: Picture;
  field: Field;
  rng: () => number;
  /** The brain-region row's motion pairs; absent when the step has no region filter. */
  motion?: RegionParam["motion"] | undefined;
  targetLocations?: RegionCompass[] | undefined;
  /** The brain-region row's rotation; absent when the step has no region filter. */
  rotation?: "cw" | "ccw" | undefined;
  /** The hemisphere the step runs as; decides direction, lean and rotation when there is no brain region (default right). */
  hemisphere?: "left" | "right";
  /** The therapist's fixed movement type (0–5), or null to follow the region. */
  movementType?: number | null;
  speedScale?: number;
  /** Practice rounds never rotate. */
  noRotation?: boolean;
  reducedMotion?: boolean;
  /** A circle the contour must stay clear of (the Stop button). */
  avoid?: Avoid | undefined;
}

export type Rotation = "none" | "cw" | "ccw";

export interface RoundSpec {
  picture: Picture;
  level: number;
  direction: RegionDirection;
  movementType: number;
  rotation: Rotation;
  /** Contour size in px. */
  size: number;
  /** The contour's centre. */
  centre: Point;
  /** Px the picture's centre moves per unit of size (see `driftFor`). */
  drift: number;
  /** The size the picture starts an approach at, as a share of the contour's. */
  startSize: number;
  plan: RoundPlan;
}

const pick = <T>(list: readonly T[], rng: () => number): T => list[Math.min(list.length - 1, Math.floor(rng() * list.length))]!;
const validType = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 5;

export function planRound(ctx: RoundContext): RoundSpec {
  const { rng, field } = ctx;
  const hemisphere = ctx.hemisphere ?? "right";
  // The movement type first, then a direction that goes with it, exactly as In My Skin pairs them: a fixed type
  // (the therapist's choice, or practice) never borrows a direction the table lists for another kind of movement.
  const pairs = (ctx.motion ?? []).filter((m) => m.directions.length > 0);
  const pair = pairs.length ? pick(pairs, rng) : null;
  const types = (pair?.movement_types ?? []).filter(validType);
  const fixed = validType(ctx.movementType);
  const movementType = fixed ? (ctx.movementType as number) : types.length ? pick(types, rng) : 0;
  const drawn = pair && !fixed ? pick(pair.directions, rng) : pick(directionsForType(movementType, pairs, hemisphere), rng);
  const direction: RegionDirection = DIRECTION_LIST.includes(drawn) ? drawn : "ltr";

  const settings = levelSettings(ctx.level);
  const size = settings.size * Math.min(field.w, field.h);

  // The contour leans toward the region's target location; with no region, to the hemisphere's own side, which in the
  // table is west for the right hemisphere and east for the left.
  const location = ctx.targetLocations?.length ? pick(ctx.targetLocations, rng) : hemisphere === "right" ? "W" : "E";
  const centre = placeContour(field, size, location, [rng(), rng()], ctx.avoid);
  const drift = driftFor(direction, field, centre, size);

  const startSize = START_SIZE[0] + rng() * (START_SIZE[1] - START_SIZE[0]);
  const far = 1 / startSize;
  const near = NEAR_DEPTH;
  const steps = settings.steps;
  const stepDepth = (far - near) / steps;
  const targetStep = clamp(Math.round((far - 1) / stepDepth), 1, steps - 2);

  // Clockwise or counter-clockwise from the region; without one, the table's pattern: clockwise for the right
  // hemisphere, counter-clockwise for the left. Upright exactly on the contour.
  const rotation: Rotation = settings.rotation && !ctx.noRotation ? (ctx.rotation ?? (hemisphere === "right" ? "cw" : "ccw")) : "none";
  const total = ctx.reducedMotion ? TURN_REDUCED : TURN;
  // Depth falls as the picture comes; a clockwise turn (angle growing, y down) therefore needs a negative rate.
  const turn = rotation === "none" ? 0 : ((rotation === "cw" ? -1 : 1) * total) / (far - near);

  const scale = clamp(ctx.speedScale ?? 1, 0.5, 1);
  return {
    picture: ctx.picture,
    level: ctx.level,
    direction,
    movementType,
    rotation,
    size,
    centre,
    drift,
    startSize,
    plan: {
      legs: legsFor(movementType),
      far,
      near,
      speed: approachSpeed(ctx.level, scale),
      steps,
      dwellMs: Math.round(settings.dwellMs / scale),
      targetStep,
      stepDepth,
      turn,
    },
  };
}

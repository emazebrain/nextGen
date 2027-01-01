/** Who and what is in the sea channel. */
import type { Cast } from "@emb/game-sdk/race/engine";

export const OBSTACLE_KINDS = ["ice", "buoy", "log"] as const;
export type ObstacleKind = (typeof OBSTACLE_KINDS)[number];
export const ANIMAL_KINDS = ["dolphin", "turtle", "gull"] as const;
export type AnimalKind = (typeof ANIMAL_KINDS)[number];
/** A boat answers a little later than a car. */
export const CAST: Cast = { obstacles: OBSTACLE_KINDS, animals: ANIMAL_KINDS, grip: 3.6 };

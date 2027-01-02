/** Who and what is in the desert. */
import type { Cast } from "@emb/game-sdk/race/engine";

export const OBSTACLE_KINDS = ["rock", "barrel", "wheel"] as const;
export type ObstacleKind = (typeof OBSTACLE_KINDS)[number];
export const ANIMAL_KINDS = ["coyote", "horse", "vulture", "fox"] as const;
export type AnimalKind = (typeof ANIMAL_KINDS)[number];
export const CAST: Cast = { obstacles: OBSTACLE_KINDS, animals: ANIMAL_KINDS, grip: 4.4 };

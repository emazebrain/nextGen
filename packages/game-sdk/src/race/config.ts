/** The racing games: levels and settings (ADR 0072, 0074). Pure data, the same for every world. */
import type { Bends } from "./road.ts";

export type Difficulty = 1 | 2 | 3 | 4 | 5;
export const PRACTICE_S = 20;
/** No second life lost within a second of a crash, as in the other games that never stop (design doc §8.1). */
export const LIFE_LOSS_GRACE_MS = 1000;
/** An animal stays this long, so that the eyes have time to go there and come back. */
export const ANIMAL_S = 4;
/** A "go" sign that is caught gives a boost this long; a press on a "no-go" sign costs speed this long. */
export const BOOST_S = 1.7, SPUTTER_S = 1.2;
/** The frame of a sign stands by the road this long before its picture shows. */
export const FRAME_S = 2.2;
/** After the signs change their meaning, nothing else comes for this long. */
export const SWITCH_S = 4;

export interface Level {
  /** Metres a second with a free road. */
  speed: number;
  /** Seconds from one event to the next. */
  gap: number;
  /** How long an obstacle and a sign's picture can be seen before the car reaches them, in seconds. */
  obstacle: number;
  sign: number;
  /** Share of the signs that come together with an obstacle. */
  both: number;
  road: RoadWidth;
  help: Help;
  obstacles: "few" | "many";
  animals: "none" | "few";
}
export type RoadWidth = "wide" | "medium" | "narrow";
export type Help = "off" | "some" | "lot";
export const LEVELS: Record<Difficulty, Level> = {
  1: { speed: 24, gap: 4.6, obstacle: 3.2, sign: 3, both: 0, road: "wide", help: "lot", obstacles: "few", animals: "none" },
  2: { speed: 29, gap: 4, obstacle: 2.9, sign: 2.7, both: 0, road: "wide", help: "some", obstacles: "few", animals: "none" },
  3: { speed: 34, gap: 3.4, obstacle: 2.6, sign: 2.4, both: 0, road: "medium", help: "some", obstacles: "many", animals: "few" },
  4: { speed: 38, gap: 3, obstacle: 2.4, sign: 2.2, both: 0.25, road: "medium", help: "some", obstacles: "many", animals: "few" },
  5: { speed: 43, gap: 2.6, obstacle: 2.1, sign: 1.9, both: 0.4, road: "narrow", help: "some", obstacles: "many", animals: "few" },
};
/**
 * With no speed limit, good driving makes the car faster for as long as the race lasts: twice as fast after three
 * minutes, and there is no top. A crash takes away this share of what was gained.
 */
export const pace = (goodS: number): number => Math.sqrt(1 + goodS / 60);
export const CRASH_KEEPS = 0.6;
/** Nothing is shown from further away than this many metres, where it would be too small to see, but always for this many seconds. */
export const SEEN_M = { obstacle: 125, sign: 115 } as const, SEEN_AT_LEAST_S = { obstacle: 1.4, sign: 1.3 } as const;
export const SPEEDS = { slow: 24, medium: 34, fast: 43 } as const;
/** Half the width of the road, in metres. */
export const HALF_WIDTH: Record<RoadWidth, number> = { wide: 9, medium: 7.5, narrow: 6 };
/** Seconds from one animal to the next, before waiting for a straight stretch. */
export const ANIMAL_EVERY_S = { few: 20, many: 10 } as const;

export type Scenery = "low" | "medium" | "high";
export interface RaceSettings {
  difficulty: Difficulty;
  /** Metres a second: all the way, or at the start when there is no limit. */
  speed: number;
  noLimit: boolean;
  road: RoadWidth;
  bends: Bends;
  rivals: number;
  obstacles: "none" | "few" | "many";
  /** "main": three of four from the side opposite the trained hemisphere. */
  obstacleSide: "main" | "equal";
  signs: boolean;
  /** One of the sets of pictures that the game offers. */
  signPictures: string;
  noGo: number;
  ruleSwitch: boolean;
  gas: "auto" | "player";
  help: Help;
  animals: "none" | "few" | "many";
  animalSide: Bends;
  scenery: Scenery;
  shake: "off" | "low" | "normal";
  /** The side most things come from: 1 = right, -1 = left. */
  main: 1 | -1;
  /** Null when the race has no clock. */
  durationS: number | null;
}

/**
 * What the therapist chose, with what the level says for everything left on "auto". `game` is the name in front of the
 * game's own settings, `pictures` the sets of sign pictures it offers, the first one unless another is chosen.
 */
export function raceSettings(p: Record<string, unknown>, game: string, pictures: readonly string[]): RaceSettings {
  const PREFIX = `${game}.`;
  const d = ([1, 2, 3, 4, 5].includes(Number(p.difficulty)) ? Number(p.difficulty) : 1) as Difficulty, level = LEVELS[d];
  const pick = <T extends string>(key: string, allowed: readonly T[], other: T): T => (allowed.includes(p[PREFIX + key] as T) ? (p[PREFIX + key] as T) : other);
  const num = (key: string, lo: number, hi: number, other: number) => (typeof p[PREFIX + key] === "number" ? Math.max(lo, Math.min(hi, p[PREFIX + key] as number)) : other);
  const speed = pick("speed", ["slow", "medium", "fast", "auto"] as const, "auto");
  const scale = typeof p.speed_scale === "number" ? Math.max(0.5, Math.min(1, p.speed_scale)) : 1;
  const signs = p[PREFIX + "signs"] !== false, obstacles = pick("obstacles", ["none", "few", "many"] as const, level.obstacles);
  return {
    difficulty: d,
    speed: (speed === "auto" ? level.speed : SPEEDS[speed]) * scale,
    noLimit: p[PREFIX + "no_speed_limit"] !== false,
    road: pick("road", ["wide", "medium", "narrow"] as const, level.road),
    bends: pick("bends", ["right", "left", "equal"] as const, "equal"), // physical-ok: the way the road turns
    rivals: Math.round(num("rivals", 0, 5, 5)),
    // A race with neither would have nothing to do.
    obstacles: obstacles === "none" && !signs ? "few" : obstacles,
    obstacleSide: pick("obstacle_side", ["main", "equal"] as const, "main"),
    signs,
    signPictures: pick("sign_pictures", pictures, pictures[0]!),
    noGo: num("no_go_percent", 10, 50, 25) / 100,
    ruleSwitch: signs && p[PREFIX + "rule_switch"] === true,
    gas: pick("gas", ["auto", "player"] as const, "auto"),
    help: pick("help", ["off", "some", "lot"] as const, level.help),
    animals: pick("animals", ["none", "few", "many"] as const, level.animals),
    animalSide: pick("animal_side", ["right", "left", "equal"] as const, "equal"), // physical-ok: a side of the screen
    scenery: pick("scenery", ["low", "medium", "high"] as const, "medium"),
    shake: pick("shake", ["off", "low", "normal"] as const, "low"),
    main: p.hemisphere === "right" ? -1 : 1, // physical-ok: the trained hemisphere
    durationS: p.session_mode === "lives" ? null : typeof p.duration_s === "number" ? p.duration_s : 180,
  };
}

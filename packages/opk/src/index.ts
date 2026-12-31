/**
 * OPK activities (OPK design, 2026-12-15, revised 2026-12-22; ADR 0044).
 *
 * An OPK (optokinetic) step fills the screen with objects moving steadily in one direction. Which way they move, how
 * many fit across the screen and what the background looks like come from the product owner's OPK table, one row per
 * side and brain region. How fast they move and whether a fixation object sits in the middle come from the patient.
 * What the objects are is chosen by whoever builds the protocol, per step.
 *
 * Pure: no clock, no I/O. Everything here is used by the API (validation, the launch package), the web player and
 * the tests, so they cannot disagree.
 */

export type Side = "left" | "right";
export type Direction = "ltr" | "rtl" | "ttb" | "btt" | "tldbr" | "trdbl" | "bldtr" | "brdtl";
export type BgTemperature = "warm" | "cold";
export type BgType = "solid" | "textured";

/** One row of the product owner's OPK table. */
export interface OpkSetting {
  bg_temperature: BgTemperature;
  /** One entry: that is the background. Two: the step says which. */
  bg_types: BgType[];
  /** How many objects fit across the screen along the direction of movement. */
  objects_across: number;
  /** Played in turn, in equal parts of the step. */
  directions: Direction[];
}

/** The twelve regions of the table, by the code of their sub-lobe in the brain-region tree. */
export const OPK_REGIONS = [
  "frontal.dlpfc",
  "frontal.orbitofrontal",
  "parietal.parietal_main",
  // The tree's code predates the rename: this is "Inferior parietal" (migration 0044).
  "parietal.superior_parietal",
  "temporal.superior_temporal",
  "temporal.middle_temporal",
  "temporal.inferior_temporal",
  "subcortical.pons",
  "subcortical.basal_ganglia_direct",
  "subcortical.basal_ganglia_indirect",
  "subcortical.mesencephalon",
  "subcortical.cerebellum",
] as const;
export type OpkRegion = (typeof OPK_REGIONS)[number];

const either: BgType[] = ["solid", "textured"];
const row = (bg_temperature: BgTemperature, bg_types: BgType[], directions: Direction[]): OpkSetting => ({
  bg_temperature,
  bg_types,
  // In the table every cold row has 5 objects across and every warm row has 10.
  objects_across: bg_temperature === "cold" ? 5 : 10,
  directions,
});

/**
 * The product owner's table of 2026-12-22 (docs/superpowers/specs/assets/opk-settings-2026-12-22.csv), keyed by the
 * region's path in the brain-region tree. A test reads the CSV and checks this against it, row by row.
 */
export const OPK_SETTINGS: Record<`${Side}.${OpkRegion}`, OpkSetting> = {
  "left.subcortical.cerebellum": row("cold", either, ["tldbr"]),
  "right.frontal.dlpfc": row("cold", ["textured"], ["ltr", "tldbr"]),
  "right.frontal.orbitofrontal": row("cold", ["solid"], ["ltr", "tldbr"]),
  "right.parietal.parietal_main": row("cold", ["textured"], ["ltr", "tldbr"]),
  "right.parietal.superior_parietal": row("cold", ["textured"], ["ltr", "tldbr"]),
  "right.temporal.superior_temporal": row("cold", ["solid"], ["ltr", "tldbr"]),
  "right.temporal.middle_temporal": row("cold", ["solid"], ["ltr", "tldbr"]),
  "right.temporal.inferior_temporal": row("cold", ["solid"], ["ltr", "tldbr"]),
  "right.subcortical.pons": row("cold", either, ["ltr"]),
  "right.subcortical.basal_ganglia_direct": row("cold", either, ["ltr", "tldbr", "ttb"]),
  "right.subcortical.basal_ganglia_indirect": row("cold", either, ["ltr", "tldbr", "ttb"]),
  "right.subcortical.mesencephalon": row("cold", either, ["ttb"]),
  "right.subcortical.cerebellum": row("warm", either, ["trdbl"]),
  "left.frontal.dlpfc": row("warm", ["textured"], ["rtl"]),
  "left.frontal.orbitofrontal": row("warm", ["solid"], ["rtl"]),
  "left.parietal.parietal_main": row("warm", ["textured"], ["rtl", "trdbl"]),
  "left.parietal.superior_parietal": row("warm", ["textured"], ["rtl", "trdbl"]),
  "left.temporal.superior_temporal": row("warm", ["solid"], ["rtl", "trdbl"]),
  "left.temporal.middle_temporal": row("warm", ["solid"], ["rtl", "trdbl"]),
  "left.temporal.inferior_temporal": row("warm", ["solid"], ["rtl", "trdbl"]),
  "left.subcortical.pons": row("warm", either, ["rtl"]),
  "left.subcortical.basal_ganglia_direct": row("warm", either, ["rtl", "bldtr", "btt"]),
  "left.subcortical.basal_ganglia_indirect": row("warm", either, ["rtl", "bldtr", "btt"]),
  "left.subcortical.mesencephalon": row("warm", either, ["btt"]),
};

/** The row for a region path ("left.frontal.dlpfc"), or null when the path is not an OPK region. */
export const opkSettingFor = (path: string): OpkSetting | null => (OPK_SETTINGS as Record<string, OpkSetting>)[path] ?? null;

// ------------------------------------------------------------------------------------------------ object types

/** Patterns: the objects are the bands (or arms, or rings) of one continuous pattern. */
export const PATTERNS = ["stripes", "broad_bars", "checkerboard", "rings", "petals", "spiral", "chevrons", "waves", "widening_stripes", "twisting_squares", "diamonds", "zigzag"] as const;
export type Pattern = (typeof PATTERNS)[number];

/** How a pattern moves: along the row's direction, around the centre, or outwards from the centre. */
export const PATTERN_MOTION: Record<Pattern, "drift" | "turn" | "grow"> = {
  stripes: "drift",
  broad_bars: "drift",
  checkerboard: "drift",
  chevrons: "drift",
  waves: "drift",
  widening_stripes: "drift",
  diamonds: "drift",
  zigzag: "drift",
  petals: "turn",
  spiral: "turn",
  twisting_squares: "turn",
  rings: "grow",
};

/**
 * Picture categories by side: the product owner's "game objects selection by hemisphere". Kept equal to
 * CATEGORY_HEMISPHERE in @emb/game-sdk/objects by a test in the web app (this package imports nothing).
 */
export const PICTURE_CATEGORIES: Record<Side, readonly string[]> = {
  left: ["flat_objects", "cartoon_faces", "letters", "numbers", "operations", "cartoons", "everyday"],
  right: ["objects_3d", "shapes", "sports", "road_signs", "arrows"],
};

/**
 * What moves in an OPK step: "pattern:stripes", "pictures:letters", "shape:disc" (a line of dots) or "shape:dots"
 * (dots all over the screen).
 */
export type OpkObject = `pattern:${Pattern}` | `pictures:${string}` | "shape:disc" | "shape:dots";

/** The object types offered for a side, in the order they are shown: patterns, that side's pictures, the dots. */
export function objectTypesFor(side: Side): OpkObject[] {
  return [...PATTERNS.map((p) => `pattern:${p}` as const), ...PICTURE_CATEGORIES[side].map((c) => `pictures:${c}` as const), "shape:disc", "shape:dots"];
}

/** May this object type be used on this side? Pictures belong to one side; patterns and dots to both. */
export const objectAllowed = (side: Side, object: string): object is OpkObject => (objectTypesFor(side) as string[]).includes(object);

export function parseObject(object: OpkObject): { kind: "pattern"; pattern: Pattern } | { kind: "pictures"; category: string } | { kind: "shape"; fillsScreen: boolean } {
  const [kind, name] = object.split(":") as [string, string];
  if (kind === "pattern") return { kind: "pattern", pattern: name as Pattern };
  if (kind === "pictures") return { kind: "pictures", category: name };
  return { kind: "shape", fillsScreen: name === "dots" };
}

/**
 * Each region's own pattern: the one preselected when the region is chosen. The builder's choice, only so regions
 * look different; no claim is made that a shape acts on an area (design, "What the ten are").
 */
export const REGION_PATTERN: Record<OpkRegion, Pattern> = {
  "frontal.dlpfc": "stripes",
  "frontal.orbitofrontal": "broad_bars",
  "parietal.parietal_main": "checkerboard",
  "parietal.superior_parietal": "twisting_squares",
  "temporal.superior_temporal": "rings",
  "temporal.middle_temporal": "petals",
  "temporal.inferior_temporal": "spiral",
  "subcortical.pons": "widening_stripes",
  "subcortical.basal_ganglia_direct": "diamonds",
  "subcortical.basal_ganglia_indirect": "zigzag",
  "subcortical.mesencephalon": "chevrons",
  "subcortical.cerebellum": "waves",
};

/** The object type preselected for a region path; null when the path is not an OPK region. */
export function defaultObjectFor(path: string): OpkObject | null {
  const region = path.split(".").slice(1).join(".") as OpkRegion;
  return opkSettingFor(path) && REGION_PATTERN[region] ? `pattern:${REGION_PATTERN[region]}` : null;
}

// ------------------------------------------------------------------------------------------------ the step and the patient

/** Seconds an OPK step may run. */
export const OPK_DURATION = { min: 15, max: 180, default: 60 } as const;
/**
 * The patient's OPK speed in Hz: objects crossing the centre of the screen each second. Above `confirmAbove` the
 * therapist confirms. Speeds up to `storedMax` were offered before ADR 0071: one set then still plays until changed.
 */
export const OPK_SPEED = { min: 0.5, max: 4, step: 0.5, confirmAbove: 3, storedMax: 10 } as const;
/** The speeds a therapist can choose: 0.5, 1, 1.5 … 4 Hz. */
export const OPK_SPEEDS: readonly number[] = Array.from({ length: (OPK_SPEED.max - OPK_SPEED.min) / OPK_SPEED.step + 1 }, (_, i) => OPK_SPEED.min + i * OPK_SPEED.step);

export const speedNeedsConfirmation = (hz: number | null | undefined): boolean => typeof hz === "number" && hz > OPK_SPEED.confirmAbove;
/** Can this speed be chosen now? */
export const speedOffered = (hz: number): boolean => OPK_SPEEDS.includes(hz);
/** Can this stored speed be played? Includes the faster speeds set before ADR 0071. */
export const validSpeed = (hz: unknown): hz is number => typeof hz === "number" && Number.isInteger(hz / OPK_SPEED.step) && hz >= OPK_SPEED.min && hz <= OPK_SPEED.storedMax;

/** The background of a step: the row's only type, or the step's choice when the row allows both (textured when unset). */
export function bgTypeFor(setting: OpkSetting, chosen: string | null | undefined): BgType {
  if (setting.bg_types.length === 1) return setting.bg_types[0]!;
  return chosen === "solid" || chosen === "textured" ? chosen : "textured";
}

// ------------------------------------------------------------------------------------------------ movement

/** Where a direction points on the screen (x to the right, y downwards), as a unit vector. */
export function directionVector(d: Direction): { x: number; y: number } {
  const s = Math.SQRT1_2;
  switch (d) {
    case "ltr": return { x: 1, y: 0 };
    case "rtl": return { x: -1, y: 0 };
    case "ttb": return { x: 0, y: 1 };
    case "btt": return { x: 0, y: -1 };
    case "tldbr": return { x: s, y: s };
    case "trdbl": return { x: -s, y: s };
    case "bldtr": return { x: s, y: -s };
    case "brdtl": return { x: -s, y: -s };
  }
}

/** A row's directions play in turn, in equal parts of the step: the direction at a moment, and when its part began. */
export function directionAt(directions: readonly Direction[], durationS: number, t: number): { direction: Direction; index: number; partStart: number } {
  const n = Math.max(1, directions.length);
  const part = durationS / n;
  const index = Math.min(n - 1, Math.max(0, Math.floor(t / part)));
  return { direction: directions[index] ?? "ltr", index, partStart: index * part };
}

/**
 * The screen's extent along a direction: its width for sideways movement, its height for up and down, and for a
 * diagonal the length of the screen's projection on that diagonal. "N objects across" divides this length.
 */
export function extentAlong(d: Direction, width: number, height: number): number {
  const v = directionVector(d);
  return Math.abs(v.x) * width + Math.abs(v.y) * height;
}

/** The distance from one object to the next: N of them fit across the screen along the direction. */
export const objectSpacing = (d: Direction, width: number, height: number, across: number): number => extentAlong(d, width, height) / across;

/** The length of the line through the centre of the screen, from edge to edge along the direction. */
export function centreLineLength(d: Direction, width: number, height: number): number {
  const v = directionVector(d);
  return Math.min(v.x === 0 ? Infinity : width / Math.abs(v.x), v.y === 0 ? Infinity : height / Math.abs(v.y));
}

/**
 * Objects (every picture type of both sides, and the line of dots) move in ONE line through the centre of the screen
 * (the product owner's decision, 2026-12-23); patterns and the dotted screen fill it. N objects fit on that line, from edge to edge.
 */
export const lineSpacing = (d: Direction, width: number, height: number, across: number): number => centreLineLength(d, width, height) / across;

/**
 * Drifting objects: pixels per second so that `hz` objects cross the centre each second. One object passes each
 * time the picture moves by one spacing, on any screen.
 */
export const driftSpeed = (spacing: number, hz: number): number => spacing * hz;

/** Turning patterns: radians per second so that `hz` arms pass a fixed point each second. */
export const turnSpeed = (arms: number, hz: number): number => (2 * Math.PI * hz) / arms;

/** A turning pattern turns clockwise on a cold row and counter-clockwise on a warm one (the system's region table). */
export const turnSign = (bg: BgTemperature): 1 | -1 => (bg === "cold" ? 1 : -1);

/** How long the picture takes to cross the whole screen: N objects at `hz` a second. */
export const crossingSeconds = (across: number, hz: number): number => across / hz;

// ------------------------------------------------------------------------------------------------ fixation

/**
 * The fixation object's size. The product owner's rule: 1 cm for the left hemisphere and 2 cm for the right, as
 * measured on an iPad 10 (10th generation: 1640 × 2360 pixels at 264 per inch, so 15.78 cm on its shorter side),
 * keeping the same proportion on every screen. A web page cannot learn a screen's physical size, so the size is a
 * share of the play area's shorter side: the same on an iPad 10 turned either way, and independent of resolution.
 */
export const IPAD_10_SHORT_SIDE_CM = (1640 / 264) * 2.54;
export const FIXATION_CM: Record<Side, number> = { left: 1, right: 2 };
export const fixationShare = (side: Side): number => FIXATION_CM[side] / IPAD_10_SHORT_SIDE_CM;
/** Diameter in the same units as the play area's width and height. */
export const fixationSize = (side: Side, width: number, height: number): number => Math.min(width, height) * fixationShare(side);

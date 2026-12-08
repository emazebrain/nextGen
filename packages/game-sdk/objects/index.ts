/**
 * Game objects selection by hemisphere (product owner, 2026-11-23; made the standard for every game 2026-12-08, ADR 0040).
 *
 * The pictures games show, the category each belongs to, and the hemisphere each category is used for. A game takes
 * its pictures from here, by the hemisphere its step runs as, so every game follows one table.
 * Cartoons, letters and numbers are the product owner's pictures and the other 3D-style pictures are placeholders, all
 * files in ./assets; flat ones are inline SVG (flat.generated.ts); the rest are drawn in code (drawn.ts).
 * Real-life faces and real-life photographs are not here yet: they need licensed photographs.
 */
import type { Locale } from "../src/index.ts";
import { ARROW_IDS, OPERATIONS, SHAPE_IDS, SIGN_IDS, drawnSvg } from "./drawn.ts";
import { FLAT_SVG } from "./flat.generated.ts";

/** The 26 Latin letters and the 22 Hebrew letters (no final forms), as the ids of their picture files. */
export const LATIN = "abcdefghijklmnopqrstuvwxyz".split("");
export const HEBREW = ["alef", "bet", "gimel", "dalet", "he", "vav", "zayin", "chet", "tet", "yod", "kaf", "lamed", "mem", "nun", "samech", "ayin", "pe", "tsadi", "qof", "resh", "shin", "tav"];
export const DIGITS = "0123456789".split("");

export const CATEGORIES = ["flat_objects", "objects_3d", "cartoon_faces", "letters", "numbers", "operations", "shapes", "cartoons", "sports", "road_signs", "arrows", "everyday"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Hemisphere = "left" | "right";

export const CATEGORY_HEMISPHERE: Record<Category, Hemisphere> = {
  flat_objects: "left",
  objects_3d: "right",
  cartoon_faces: "left",
  letters: "left",
  numbers: "left",
  operations: "left",
  shapes: "right",
  cartoons: "left",
  sports: "right",
  road_signs: "right",
  arrows: "right",
  everyday: "left",
};

export interface Picture {
  id: string;
  category: Category;
  /** Which way the picture looks as drawn; it is mirrored to face its travel. Null = never mirrored. */
  faces: "left" | "right" | null;
  source: "file" | "flat" | "drawn";
  /** Letters only: the alphabet it belongs to. */
  script?: "latin" | "hebrew";
}

const files = (category: Category, faces: Picture["faces"], ids: string[]): Picture[] => ids.map((id) => ({ id, category, faces, source: "file" }));
const drawn = (category: Category, ids: string[]): Picture[] => ids.map((id) => ({ id, category, faces: null, source: "drawn" }));

export const PICTURES: Picture[] = [
  ...["guitar", "trophy", "crown", "gem", "compass", "telescope", "microscope", "camera", "hourglass", "anchor", "magnet", "globe"].map(
    (id): Picture => ({ id, category: "flat_objects", faces: null, source: "flat" }),
  ),
  ...files("objects_3d", "left", ["helicopter", "racing-car", "locomotive", "tractor", "fire-engine", "motorcycle"]),
  ...files("objects_3d", "right", ["rocket", "airplane"]),
  ...files("objects_3d", null, ["flying-saucer", "sailboat", "bus", "speedboat"]),
  ...files("cartoon_faces", null, ["lion-face", "tiger-face", "robot-face", "alien-face", "fox-face", "dragon-face", "frog-face", "bear-face"]),
  // Supplied by the product owner (2026-11-24); see NOTICE.md.
  ...LATIN.map((ch): Picture => ({ id: `letter-en-${ch}`, category: "letters", faces: null, source: "file", script: "latin" })),
  ...HEBREW.map((name): Picture => ({ id: `letter-he-${name}`, category: "letters", faces: null, source: "file", script: "hebrew" })),
  // Supplied by the product owner (2026-11-24); see NOTICE.md.
  ...files("numbers", null, DIGITS.map((d) => `number-${d}`)),
  ...drawn("operations", Object.keys(OPERATIONS).map((k) => `op-${k}`)),
  ...drawn("shapes", SHAPE_IDS.map((s) => `shape-${s}`)),
  // Supplied by the product owner (2026-11-23); see NOTICE.md.
  ...files("cartoons", null, ["monster-pink", "monster-green-torch", "monster-blue", "troll-blue-hair", "troll-walking", "troll-bicycle", "giraffe-laughing", "dog-pink", "gorilla-rocker", "chicken-hero", "koala-skateboard", "groovy-dancer", "troll-green-hair"]),
  ...files("cartoons", "right", ["monster-orange", "dog-tongue", "boy-elephant-skateboard", "elephant-skateboard"]),
  ...files("cartoons", "left", ["boy-balloons", "dinosaur-pink", "dinosaur-green"]),
  ...files("sports", null, ["soccer-ball", "basketball", "tennis", "boxing-glove", "ping-pong", "curling-stone", "softball", "dartboard", "flying-disc", "ice-hockey", "badminton", "roller-skate"]),
  ...drawn("road_signs", SIGN_IDS),
  ...drawn("arrows", ARROW_IDS),
  ...files("everyday", null, ["key", "glasses", "backpack", "watch", "light-bulb", "book", "umbrella", "alarm-clock", "scissors", "purse", "teapot", "pencil"]),
];

/**
 * The pictures a session draws from: the chosen category, or every category that belongs to the hemisphere.
 * Letters follow the patient's language: Hebrew letters in Hebrew, Latin letters otherwise.
 */
export function poolFor(hemisphere: Hemisphere, lang: Locale | string, category: Category | null): Picture[] {
  const script = lang === "he" ? "hebrew" : "latin";
  return PICTURES.filter((p) => (category ? p.category === category : CATEGORY_HEMISPHERE[p.category] === hemisphere) && (!p.script || p.script === script));
}

/** Hands out pictures in a shuffled order and reshuffles when all have been shown, never repeating back to back. */
export class PictureBag {
  private queue: Picture[] = [];
  private last: Picture | null = null;
  constructor(
    private readonly pool: Picture[],
    private readonly rng: () => number,
  ) {
    if (pool.length === 0) throw new Error("no pictures");
  }
  next(): Picture {
    if (this.queue.length === 0) {
      this.queue = [...this.pool];
      for (let i = this.queue.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [this.queue[i], this.queue[j]] = [this.queue[j]!, this.queue[i]!];
      }
      if (this.queue.length > 1 && this.queue[this.queue.length - 1] === this.last) this.queue.reverse();
    }
    this.last = this.queue.pop()!;
    return this.last;
  }
}

/** A picture stored as a file: its address, for an <img> or a texture loader. Null for pictures drawn as SVG. */
export function pictureFileUrl(p: Picture): string | null {
  return p.source === "file" ? new URL(`./assets/${p.id}.webp`, import.meta.url).href : null;
}

/** A picture drawn as SVG (flat or drawn in code): its markup. Null for pictures stored as files. */
export function pictureSvg(p: Picture): string | null {
  return p.source === "flat" ? (FLAT_SVG[p.id] ?? null) : p.source === "drawn" ? drawnSvg(p.id) : null;
}

export { drawnSvg, FLAT_SVG };

// ---------------------------------------------------------------- colour variants (ADR 0041)

/**
 * Categories whose pictures still read as the same picture in another colour, so a game may show "the same picture,
 * different colour" (product owner, 2026-12-08). Cartoons, cartoon faces, 3D objects, sports and everyday objects
 * are never recoloured: a blue bear is not a recognisable variant of a bear.
 */
export const RECOLOURABLE: readonly Category[] = ["flat_objects", "letters", "numbers", "operations", "shapes", "road_signs", "arrows"];
export const canRecolour = (p: Picture): boolean => RECOLOURABLE.includes(p.category);

/** The colour variants: the picture's hues turned by this many degrees. Far enough apart to tell at a glance. */
export const HUE_SHIFTS = [120, 240, 180] as const;

/** A picture needs at least this much colour (mean saturation of its solid pixels, 0–1) for a variant to show. */
export const MIN_COLOURFULNESS = 0.25;

function toHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function channel(p: number, q: number, t: number): number {
  const k = ((t % 1) + 1) % 1;
  if (k < 1 / 6) return p + (q - p) * 6 * k;
  if (k < 1 / 2) return q;
  if (k < 2 / 3) return p + (q - p) * (2 / 3 - k) * 6;
  return p;
}

/** Turns the hue of every pixel of an RGBA buffer by `degrees`, in place. Greys and transparency are untouched. */
export function shiftHue(rgba: Uint8ClampedArray | Uint8Array, degrees: number): void {
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    const [h, s, l] = toHsl(rgba[i]! / 255, rgba[i + 1]! / 255, rgba[i + 2]! / 255);
    if (s === 0) continue;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const t = (h + degrees) / 360;
    rgba[i] = Math.round(channel(p, q, t + 1 / 3) * 255);
    rgba[i + 1] = Math.round(channel(p, q, t) * 255);
    rgba[i + 2] = Math.round(channel(p, q, t - 1 / 3) * 255);
  }
}

/** How colourful a picture is: the mean saturation of its solid pixels (0 = greys only, 1 = pure colours). */
export function colourfulness(rgba: Uint8ClampedArray | Uint8Array): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue;
    sum += toHsl(rgba[i]! / 255, rgba[i + 1]! / 255, rgba[i + 2]! / 255)[1];
    n++;
  }
  return n ? sum / n : 0;
}

/**
 * An Xbox-style controller as presses and one steering value (ADR 0075). The runtime reads it for every game and the
 * app for its own buttons, so a push means the same everywhere. No drawing and no clock: the caller says when to look.
 */
export type PadButton = "a" | "b" | "x" | "y" | "lb" | "rb" | "start" | "left" | "right" | "up" | "down";

/** What a game gets from the runtime. It hears nothing while a card is open or the game is frozen. */
export interface Pad {
  /** Called once for each new press. A push of the left stick counts as the arrow of the same direction. */
  onPress(fn: (button: PadButton) => void): void;
  /** The left stick from -1 (left) to 1, or the full -1 or 1 for the arrows. 0 at rest is for the game to decide. */
  x(): number;
  /** The newest press, on a card or in the game, was made with the controller. */
  used(): boolean;
}

/** The arrows and the stick are under the left thumb, the four round buttons under the right one. */
export const LEFT_THUMB: ReadonlySet<PadButton> = new Set(["left", "right", "up", "down"]);
export const RIGHT_THUMB: ReadonlySet<PadButton> = new Set(["a", "b", "x", "y"]);
/** Left or right as an answer: the arrows and the stick, or the round or the front button of that side. */
export const sideOf = (b: PadButton): "left" | "right" | null => (b === "left" || b === "x" || b === "lb" ? "left" : b === "right" || b === "b" || b === "rb" ? "right" : null);

/** Places in the standard mapping of browsers. */
const BUTTONS: ReadonlyArray<readonly [number, PadButton]> = [[0, "a"], [1, "b"], [2, "x"], [3, "y"], [4, "lb"], [5, "rb"], [9, "start"], [12, "up"], [13, "down"], [14, "left"], [15, "right"]];
/** A stick counts as pushed from the first value and as let go below the second, so a shaky thumb presses once. */
const PUSHED = 0.55, LET_GO = 0.35;

/** How much longer choosing a thing takes when a frame has to jump to it first, in seconds: an estimate, not a measurement (ADR 0076). */
export const PICK_S = 0.6;
export type Spot = readonly [x: number, y: number];
/**
 * The thing a push leads to from a place on the screen: the nearest one in that direction, where a step to the side
 * counts double. Directions are the screen's own, so nothing is mirrored. Null when there is none that way.
 */
export function nextSpot(spots: ReadonlyArray<Spot>, from: Spot, push: PadButton): number | null {
  const ways: Partial<Record<PadButton, Spot>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }, way = ways[push];
  if (!way) return null;
  let best: number | null = null, least = Infinity;
  spots.forEach(([x, y], i) => {
    const dx = x - from[0], dy = y - from[1], along = dx * way[0] + dy * way[1];
    if (along < 1) return;
    const cost = along + 2 * Math.abs(dx * way[1] - dy * way[0]);
    if (cost < least) [best, least] = [i, cost];
  });
  return best;
}

type Reading = Pick<Gamepad, "connected" | "axes"> & { buttons: ReadonlyArray<{ pressed: boolean }> };

export class PadReader {
  private held: Set<PadButton> | null = null;
  private stick: PadButton | null = null;
  connected = false;
  x = 0;

  // Written out: the API reads this file through the games' settings, with Node's own type stripping.
  private readonly nav: { getGamepads?: () => ArrayLike<Reading | null> };
  constructor(nav: PadReader["nav"]) {
    this.nav = nav;
  }

  /** Looks at the controller and returns what was pressed since the last look. What was held at the first look is not new. */
  poll(): PadButton[] {
    let pad: Reading | null = null;
    try {
      pad = Array.from(this.nav.getGamepads?.() ?? []).find((p) => p?.connected) ?? null;
    } catch {
      /* this browser or frame has no controllers */
    }
    this.connected = pad !== null;
    const down = new Set<PadButton>();
    if (pad) for (const [i, name] of BUTTONS) if (pad.buttons[i]?.pressed) down.add(name);
    const sx = pad?.axes[0] ?? 0, sy = pad?.axes[1] ?? 0;
    this.x = down.has("left") ? -1 : down.has("right") ? 1 : sx;
    this.stick = direction(sx, sy, this.stick);
    if (this.stick) down.add(this.stick);
    const fresh = this.held ? [...down].filter((b) => !this.held!.has(b)) : [];
    this.held = down;
    return fresh;
  }
}

function direction(x: number, y: number, was: PadButton | null): PadButton | null {
  const along = { left: -x, right: x, up: -y, down: y } as Partial<Record<PadButton, number>>;
  if (was && along[was]! > LET_GO && along[was]! >= Math.max(Math.abs(x), Math.abs(y)) * 0.7) return was;
  if (Math.max(Math.abs(x), Math.abs(y)) < PUSHED) return null;
  return Math.abs(x) >= Math.abs(y) ? (x < 0 ? "left" : "right") : y < 0 ? "up" : "down";
}

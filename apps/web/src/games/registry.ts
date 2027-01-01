/**
 * Games the app knows about. Each game's manifest drives the Library and,
 * later, the protocol step editor (design doc §8.3); its frame bundle is
 * loaded only when someone plays, so the app's own bundle stays small.
 */
import type { GameManifest, LocalText, PlatformParams } from "@emb/game-sdk";
import { timerPositionFor } from "@emb/session-rules";
import { manifest as beepBeep } from "@emb/game-beep-beep/manifest";
import { manifest as blockCrasher } from "@emb/game-block-crasher/manifest";
import { manifest as canyonRun } from "@emb/game-canyon-run/manifest";
import { manifest as catchMe } from "@emb/game-catch-me/manifest";
import { manifest as echoKeys } from "@emb/game-echo-keys/manifest";
import { manifest as inMySkin } from "@emb/game-in-my-skin/manifest";
import { manifest as comingCloser } from "@emb/game-coming-closer/manifest";
import { manifest as downTheyGo } from "@emb/game-down-they-go/manifest";
import { manifest as itsLeftItsRight } from "@emb/game-its-left-its-right/manifest";
import { manifest as orbitalOrder } from "@emb/game-orbital-order/manifest";
import { manifest as peekPeek } from "@emb/game-peek-peek/manifest";
import { manifest as pictureTrail } from "@emb/game-picture-trail/manifest";
import { manifest as reefRun } from "@emb/game-reef-run/manifest";
import { manifest as tunnelRush } from "@emb/game-tunnel-rush/manifest";

export interface GameEntry {
  manifest: GameManifest;
  loadFrame: () => Promise<string>;
}

export const GAMES: GameEntry[] = [
  { manifest: catchMe, loadFrame: () => import("@emb/game-runtime/frames/catch-me-if-you-can.js?raw").then((m) => m.default) },
  { manifest: peekPeek, loadFrame: () => import("@emb/game-runtime/frames/peek-peek.js?raw").then((m) => m.default) },
  { manifest: pictureTrail, loadFrame: () => import("@emb/game-runtime/frames/picture-trail.js?raw").then((m) => m.default) },
  { manifest: orbitalOrder, loadFrame: () => import("@emb/game-runtime/frames/orbital-order.js?raw").then((m) => m.default) },
  { manifest: tunnelRush, loadFrame: () => import("@emb/game-runtime/frames/tunnel-rush.js?raw").then((m) => m.default) },
  { manifest: beepBeep, loadFrame: () => import("@emb/game-runtime/frames/beep-beep.js?raw").then((m) => m.default) },
  { manifest: echoKeys, loadFrame: () => import("@emb/game-runtime/frames/echo-keys.js?raw").then((m) => m.default) },
  { manifest: blockCrasher, loadFrame: () => import("@emb/game-runtime/frames/block-crasher.js?raw").then((m) => m.default) },
  { manifest: itsLeftItsRight, loadFrame: () => import("@emb/game-runtime/frames/its-left-its-right.js?raw").then((m) => m.default) },
  { manifest: inMySkin, loadFrame: () => import("@emb/game-runtime/frames/in-my-skin.js?raw").then((m) => m.default) },
  { manifest: comingCloser, loadFrame: () => import("@emb/game-runtime/frames/coming-closer.js?raw").then((m) => m.default) },
  { manifest: downTheyGo, loadFrame: () => import("@emb/game-runtime/frames/down-they-go.js?raw").then((m) => m.default) },
];

/**
 * Games still being built (ADR 0072). Only platform admins see them, in the Library and nowhere else: no protocol can
 * hold one, the API doesn't know them, and nothing they measure is saved.
 */
export const DRAFT_GAMES: GameEntry[] = [
  { manifest: canyonRun, loadFrame: () => import("@emb/game-runtime/frames/canyon-run.js?raw").then((m) => m.default) },
  { manifest: reefRun, loadFrame: () => import("@emb/game-runtime/frames/reef-run.js?raw").then((m) => m.default) },
];
export const findDraft = (id: string) => DRAFT_GAMES.find((g) => g.manifest.id === id);

/** v1 games still being rebuilt on the SDK (design doc §8.4). All seven are native now. */
export const UPCOMING: Array<{ id: string; name: LocalText }> = [];

export const findGame = (id: string) => GAMES.find((g) => g.manifest.id === id);

export function localText(t: LocalText, locale: string): string {
  return (t as Record<string, string | undefined>)[locale] ?? t.en;
}

/** Platform defaults (design doc §8.2) with overrides. */
export function launchParams(overrides: Partial<PlatformParams> & Record<string, unknown> = {}): PlatformParams & Record<string, unknown> {
  const hemisphere = (overrides.hemisphere as PlatformParams["hemisphere"]) ?? "left";
  return {
    session_mode: "timed_lives",
    duration_s: 300,
    lives: 3,
    difficulty: 3,
    start_level: "from_difficulty",
    hemisphere,
    timer_position: timerPositionFor(hemisphere, true),
    trial_window_ms: null,
    practice: "auto",
    instructions: "auto",
    lang: "he",
    sound: "off",
    reduce_motion: "os",
    high_contrast: false,
    show_score: true,
    context: "clinic",
    seed: Math.floor(Math.random() * 2 ** 31),
    input_assist: "none",
    speed_scale: 1,
    ...overrides,
  };
}

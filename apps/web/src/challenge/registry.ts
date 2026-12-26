/** The Challenge Games the app can play (ADR 0047). Apart from the library's: they are never in a protocol. */
import type { ChallengeGameId } from "@emb/challenge";
import { manifest as riderOnAStorm } from "@emb/game-rider-on-a-storm/manifest";
import type { GameEntry } from "../games/registry.ts";

export const CHALLENGE_ENTRIES: Record<ChallengeGameId, GameEntry> = {
  "rider-on-a-storm": { manifest: riderOnAStorm, loadFrame: () => import("@emb/game-runtime/frames/rider-on-a-storm.js?raw").then((m) => m.default) },
};

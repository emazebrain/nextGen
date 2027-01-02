/** The SDK manifest of Signal Keeper (ADR 0051). A Challenge Game: not in the library and not in protocols. No renderer imports here. */
import type { GameManifest } from "@emb/game-sdk";

export const GAME_ID = "signal-keeper";
/** Where the host puts the approved settings (`SignalSettings`) and the calm switch in the launch parameters. */
export const SETTINGS_PARAM = "signal_keeper.settings";
export const CALM_PARAM = "signal_keeper.calm";

export const manifest: GameManifest = {
  id: GAME_ID,
  name: { en: "Signal Keeper", he: "שומר האותות" },
  summary: {
    en: "A lost ship sends its route as lights: repeat the stars in the same order.",
    he: "ספינה אבודה שולחת את המסלול שלה באורות: חוזרים על הכוכבים באותו סדר.",
  },
  version: "1.1.0",
  sdkVersion: "^2.0.0",
  entry: "index.js",
  renderer: "canvas2d",
  orientation: ["landscape", "portrait"],
  inputs: ["touch", "mouse", "gamepad"],
  maxLevel: 1,
  ageRange: [8, 99],
  minutes: 5,
  capabilities: { modes: ["timed"], livesAuto: false, trialWindow: false, practice: true, rng: "seeded", ownHud: true },
  recommendedMode: "timed",
  recommendedDurationS: 240,
  lifeLossEvents: [],
  qualifyingInteraction: "The tap that begins the game after practice",
  paramsSchema: { type: "object", additionalProperties: false, properties: {} },
  metrics: [],
  assetPacks: { shared: "code", warm: "code", cold: "code" },
  taxonomy: { skills: [], regions: [] },
  sizeBytes: { core: 0, warm: 0, cold: 0 },
};

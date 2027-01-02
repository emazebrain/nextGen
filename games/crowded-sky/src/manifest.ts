/** The SDK manifest of Crowded Sky (ADR 0053). A Challenge Game: not in the library and not in protocols. No renderer imports here. */
import type { GameManifest } from "@emb/game-sdk";

export const GAME_ID = "crowded-sky";
/** Where the host puts the approved settings (`CrowdedSettings`) and the calm switch in the launch parameters. */
export const SETTINGS_PARAM = "crowded_sky.settings";
export const CALM_PARAM = "crowded_sky.calm";

export const manifest: GameManifest = {
  id: GAME_ID,
  name: { en: "Crowded Sky", he: "שמיים עמוסים" },
  summary: {
    en: "The sky is full of satellites: find and tap the ones that need repair.",
    he: "השמיים מלאים לוויינים: מוצאים את אלה שצריכים תיקון ומקישים עליהם.",
  },
  version: "1.3.0",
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
  recommendedDurationS: 205,
  lifeLossEvents: [],
  qualifyingInteraction: "The press that begins the game after practice",
  paramsSchema: { type: "object", additionalProperties: false, properties: {} },
  metrics: [],
  assetPacks: { shared: "code", warm: "code", cold: "code" },
  taxonomy: { skills: [], regions: [] },
  sizeBytes: { core: 0, warm: 0, cold: 0 },
};

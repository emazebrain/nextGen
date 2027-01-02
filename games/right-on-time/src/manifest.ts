/** The SDK manifest of Right on Time (ADR 0054). A Challenge Game: not in the library and not in protocols. No renderer imports here. */
import type { GameManifest } from "@emb/game-sdk";

export const GAME_ID = "right-on-time";
/** Where the host puts the approved settings (`OnTimeSettings`) and the calm switch in the launch parameters. */
export const SETTINGS_PARAM = "right_on_time.settings";
export const CALM_PARAM = "right_on_time.calm";

export const manifest: GameManifest = {
  id: GAME_ID,
  name: { en: "Right on Time", he: "בדיוק בזמן" },
  summary: {
    en: "Pilot a supply ship: stay on the light trail, then open the shield at the right moment.",
    he: "מטיסים ספינת אספקה: נשארים על שביל האור, ואז פותחים את המגן בדיוק בזמן.",
  },
  version: "1.0.0",
  sdkVersion: "^2.0.0",
  entry: "index.js",
  renderer: "canvas2d",
  orientation: ["landscape", "portrait"],
  inputs: ["touch", "mouse", "keyboard", "gamepad"],
  maxLevel: 1,
  ageRange: [8, 99],
  minutes: 5,
  capabilities: { modes: ["timed"], livesAuto: false, trialWindow: false, practice: true, rng: "seeded", ownHud: true },
  recommendedMode: "timed",
  recommendedDurationS: 240,
  lifeLossEvents: [],
  qualifyingInteraction: "The press that begins the game after practice",
  paramsSchema: { type: "object", additionalProperties: false, properties: {} },
  metrics: [],
  assetPacks: { shared: "code", warm: "code", cold: "code" },
  taxonomy: { skills: [], regions: [] },
  sizeBytes: { core: 0, warm: 0, cold: 0 },
};

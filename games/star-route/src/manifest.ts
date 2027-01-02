/** The SDK manifest of Star Route (ADR 0055). A Challenge Game: not in the library and not in protocols. No renderer imports here. */
import type { GameManifest } from "@emb/game-sdk";

export const GAME_ID = "star-route";
/** Where the host puts the approved settings (`StarSettings`) and the calm switch in the launch parameters. */
export const SETTINGS_PARAM = "star_route.settings";
export const CALM_PARAM = "star_route.calm";

export const manifest: GameManifest = {
  id: GAME_ID,
  name: { en: "Star Route", he: "מסלול הכוכבים" },
  summary: {
    en: "Read the star charts, then search the stars for hidden fuel.",
    he: "קוראים את מפות הכוכבים, ואז מחפשים דלק שמוסתר בכוכבים.",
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
  qualifyingInteraction: "The press that begins the game after practice",
  paramsSchema: { type: "object", additionalProperties: false, properties: {} },
  metrics: [],
  assetPacks: { shared: "code", warm: "code", cold: "code" },
  taxonomy: { skills: [], regions: [] },
  sizeBytes: { core: 0, warm: 0, cold: 0 },
};

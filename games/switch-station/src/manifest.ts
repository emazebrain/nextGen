/** The SDK manifest of Switch Station (ADR 0052). A Challenge Game: not in the library and not in protocols. No renderer imports here. */
import type { GameManifest } from "@emb/game-sdk";

export const GAME_ID = "switch-station";
/** Where the host puts the approved settings (`SwitchSettings`) and the calm switch in the launch parameters. */
export const SETTINGS_PARAM = "switch_station.settings";
export const CALM_PARAM = "switch_station.calm";

export const manifest: GameManifest = {
  id: GAME_ID,
  name: { en: "Switch Station", he: "תחנת המיון" },
  summary: {
    en: "Sort cargo at a space dock: the sign says how, and the rule keeps changing.",
    he: "ממיינים מטען ברציף חלל: השלט אומר לפי מה, והכלל משתנה כל הזמן.",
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
  recommendedDurationS: 230,
  lifeLossEvents: [],
  qualifyingInteraction: "The press that begins the game after practice",
  paramsSchema: { type: "object", additionalProperties: false, properties: {} },
  metrics: [],
  assetPacks: { shared: "code", warm: "code", cold: "code" },
  taxonomy: { skills: [], regions: [] },
  sizeBytes: { core: 0, warm: 0, cold: 0 },
};

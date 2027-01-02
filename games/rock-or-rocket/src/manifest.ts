/** The SDK manifest of Rock or Rocket (ADR 0050). A Challenge Game: not in the library and not in protocols. No renderer imports here. */
import type { GameManifest } from "@emb/game-sdk";

export const GAME_ID = "rock-or-rocket";
/** Where the host puts the approved settings (`RockSettings`) and the calm switch in the launch parameters. */
export const SETTINGS_PARAM = "rock_or_rocket.settings";
export const CALM_PARAM = "rock_or_rocket.calm";

export const manifest: GameManifest = {
  id: GAME_ID,
  name: { en: "Rock or Rocket", he: "סלע או רקטה" },
  summary: {
    en: "Guard a space station: press for rocks, and hold back for rescue rockets.",
    he: "שומרים על תחנת חלל: לוחצים כשמופיע סלע, ולא לוחצים כשמופיעה רקטת הצלה.",
  },
  version: "1.2.0",
  sdkVersion: "^2.0.0",
  entry: "index.js",
  renderer: "three",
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

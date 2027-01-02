/** The SDK manifest of Rider on a Storm (ADR 0047). A Challenge Game: not in the library and not in protocols. No renderer imports here. */
import type { GameManifest } from "@emb/game-sdk";

export const GAME_ID = "rider-on-a-storm";
/** Where the host puts the approved settings (`RiderSettings`) and the calm switch in the launch parameters. */
export const SETTINGS_PARAM = "rider_on_a_storm.settings";
export const CALM_PARAM = "rider_on_a_storm.calm";

export const manifest: GameManifest = {
  id: GAME_ID,
  name: { en: "Rider on a Storm", he: "רוכב בסערה" },
  summary: {
    en: "Ride a bicycle along a winding path in space, follow a line, avoid obstacles and count objects.",
    he: "רוכבים על אופניים במסלול מתפתל בחלל, עוקבים אחרי קו, מתחמקים ממכשולים וסופרים עצמים.",
  },
  version: "2.0.0",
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
  recommendedDurationS: 285,
  lifeLossEvents: [],
  qualifyingInteraction: "First steer (finger, arrow key or controller)",
  paramsSchema: { type: "object", additionalProperties: false, properties: {} },
  metrics: [],
  assetPacks: { shared: "code", warm: "code", cold: "code" },
  taxonomy: { skills: [], regions: [] },
  sizeBytes: { core: 0, warm: 0, cold: 0 },
};

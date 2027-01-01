/** What the app needs to list, set up and chart Reef Run (ADR 0074). No drawing code here. */
import type { GameManifest } from "@emb/game-sdk";
import { LIFE_LOSS_GRACE_MS } from "@emb/game-sdk/race/config";

const AUTO = { en: "By the level", he: "לפי הרמה" };
const LOW = { en: "Low", he: "נמוך" }, MEDIUM = { en: "Medium", he: "בינוני" }, HIGH = { en: "High", he: "גבוה" };
// physical-ok: real sides of the course and of the screen
const SIDES = { equal: { en: "Equal", he: "שווה" }, right: { en: "More to the right", he: "יותר לימין" }, left: { en: "More to the left", he: "יותר לשמאל" } };

export const manifest: GameManifest = {
  id: "reef-run",
  name: { en: "Reef Run", he: "מרוץ השונית" },
  summary: {
    en: "Race a speed boat through an icy sea channel: steer around what drifts in, and boost only on the right sign.",
    he: "מרוץ סירות בתעלת ים קפואה: עוקפים את מה שנסחף לדרך, ומאיצים רק בשלט הנכון.",
  },
  version: "1.0.0",
  sdkVersion: "^2.0.0",
  entry: "index.js",
  renderer: "three",
  orientation: ["landscape"],
  inputs: ["keyboard", "gamepad"],
  maxLevel: 5,
  ageRange: [8, 99],
  minutes: 3,
  capabilities: { modes: ["timed", "lives", "timed_lives"], livesAuto: false, trialWindow: false, practice: true, rng: "seeded", lifeLossGraceMs: LIFE_LOSS_GRACE_MS, hemispheres: ["right"] }, // physical-ok: the trained hemisphere
  hemisphereNote: {
    left: { en: "The warm version is a game of its own: Canyon Run, with desert cars.", he: "הגרסה החמה היא משחק נפרד: מרוץ הקניון, עם מכוניות מדבר." }, // physical-ok: the trained hemisphere
    right: { en: "Speed boats in cold colors. Most obstacles drift in from the left.", he: "סירות מירוץ בצבעים קרים. רוב המכשולים נסחפים משמאל." }, // physical-ok: the trained hemisphere
  },
  recommendedMode: "timed",
  recommendedDurationS: 180,
  lifeLossEvents: [{ id: "collision", label: { en: "Ran into an obstacle", he: "התנגשות במכשול" } }],
  qualifyingInteraction: "First steering move, press or gas",
  paramsSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      speed: { type: "string", enum: ["auto", "slow", "medium", "fast"], default: "auto", "x-ui": { label: { en: "Speed at the start", he: "מהירות בהתחלה" }, widget: "select", options: { auto: AUTO, slow: { en: "Slow", he: "איטית" }, medium: { en: "Medium", he: "בינונית" }, fast: { en: "Fast", he: "מהירה" } } } },
      no_speed_limit: { type: "boolean", default: true, "x-ui": { label: { en: "No speed limit", he: "ללא הגבלת מהירות" }, help: { en: "The boat gets faster for as long as the player drives well. A crash takes some of it away. Without it, the speed stays the same.", he: "הסירה מאיצה כל עוד משיטים היטב. התנגשות מורידה חלק מהמהירות. בלי זה, המהירות נשארת קבועה." }, widget: "switch" } },
      road: { type: "string", enum: ["auto", "wide", "medium", "narrow"], default: "auto", "x-ui": { label: { en: "Width of the course", he: "רוחב המסלול" }, widget: "select", options: { auto: AUTO, wide: { en: "Wide", he: "רחב" }, medium: { en: "Medium", he: "בינוני" }, narrow: { en: "Narrow", he: "צר" } } } },
      bends: { type: "string", enum: ["equal", "right", "left"], default: "equal", "x-ui": { label: { en: "Bends in the channel", he: "פיתולי התעלה" }, help: { en: "\"More\" means three bends out of four.", he: "״יותר״ פירושו שלושה פיתולים מתוך ארבעה." }, widget: "select", options: SIDES } }, // physical-ok: the way the road turns
      obstacles: { type: "string", enum: ["auto", "none", "few", "many"], default: "auto", "x-ui": { label: { en: "Obstacles", he: "מכשולים" }, help: { en: "Ice, buoys and logs that drift into the boat's way.", he: "קרח, מצופים ובולי עץ שנסחפים אל דרכה של הסירה." }, widget: "select", options: { auto: AUTO, none: { en: "None", he: "ללא" }, few: { en: "Few", he: "מעט" }, many: { en: "Many", he: "הרבה" } } } },
      obstacle_side: { type: "string", enum: ["main", "equal"], default: "main", "x-ui": { label: { en: "Side the obstacles come from", he: "הצד שממנו מגיעים המכשולים" }, widget: "select", options: { main: { en: "Three of four from the trained side", he: "שלושה מתוך ארבעה מהצד המאומן" }, equal: SIDES.equal } } },
      signs: { type: "boolean", default: true, "x-ui": { label: { en: "Boost signs", he: "שלטי האצה" }, help: { en: "Press for one sign, hold back for the other.", he: "לוחצים על שלט אחד ומתאפקים בשני." }, widget: "switch" } },
      sign_pictures: { type: "string", enum: ["shapes", "arrows", "letters", "numbers"], default: "shapes", "x-ui": { label: { en: "Pictures on the signs", he: "התמונות בשלטים" }, widget: "select", visibleWhen: { signs: true }, options: { shapes: { en: "Shapes", he: "צורות" }, arrows: { en: "Arrows", he: "חצים" }, letters: { en: "Letters", he: "אותיות" }, numbers: { en: "Numbers", he: "מספרים" } } } },
      no_go_percent: { type: "integer", minimum: 10, maximum: 50, default: 25, "x-ui": { label: { en: "Signs not to press for (%)", he: "שלטים שלא לוחצים עליהם (%)" }, widget: "slider", step: 5, visibleWhen: { signs: true } } },
      rule_switch: { type: "boolean", default: false, "x-ui": { label: { en: "The signs change meaning half way", he: "משמעות השלטים מתחלפת באמצע" }, widget: "switch", visibleWhen: { signs: true } } },
      animals: { type: "string", enum: ["auto", "none", "few", "many"], default: "auto", "x-ui": { label: { en: "Animals beside the course", he: "בעלי חיים לצד המסלול" }, help: { en: "A dolphin, a sea turtle or a seagull draws the eyes away. They never come into the boat's way.", he: "דולפין, צב ים או שחף מושכים את העיניים. הם אף פעם לא נכנסים לדרכה של הסירה." }, widget: "select", options: { auto: AUTO, none: { en: "None", he: "ללא" }, few: { en: "Few", he: "מעט" }, many: { en: "Many", he: "הרבה" } } } },
      animal_side: { type: "string", enum: ["equal", "right", "left"], default: "equal", "x-ui": { label: { en: "Side of the animals", he: "הצד של בעלי החיים" }, widget: "select", options: SIDES } }, // physical-ok: a side of the screen
      gas: { type: "string", enum: ["auto", "player"], default: "auto", "x-ui": { label: { en: "Gas", he: "גז" }, widget: "select", options: { auto: { en: "The boat goes by itself", he: "הסירה שטה בעצמה" }, player: { en: "The player gives gas", he: "השחקן נותן גז" } } } },
      help: { type: "string", enum: ["auto", "off", "some", "lot"], default: "auto", "x-ui": { label: { en: "Steering help", he: "עזרה בניווט" }, widget: "select", options: { auto: AUTO, off: { en: "Off", he: "ללא" }, some: { en: "Some", he: "מעט" }, lot: { en: "A lot", he: "הרבה" } } } },
      rivals: { type: "integer", minimum: 0, maximum: 5, default: 5, "x-ui": { label: { en: "Other boats", he: "סירות אחרות" }, widget: "slider", step: 1 } },
      scenery: { type: "string", enum: ["low", "medium", "high"], default: "medium", "x-ui": { label: { en: "Spray and scenery", he: "רסס ונוף" }, widget: "select", options: { low: LOW, medium: MEDIUM, high: HIGH } } },
      shake: { type: "string", enum: ["off", "low", "normal"], default: "low", "x-ui": { label: { en: "Rocking on the waves", he: "נדנוד על הגלים" }, widget: "select", options: { off: { en: "Off", he: "ללא" }, low: LOW, normal: { en: "Normal", he: "רגיל" } } } },
    },
  },
  metrics: [
    { key: "obstacles_avoided", label: { en: "Obstacles avoided", he: "מכשולים שנעקפו" }, unit: "ratio", lowerIsBetter: false, skills: ["visuomotor"] },
    { key: "obstacle_reaction_ms", label: { en: "Time to the first steering move", he: "זמן עד תנועת הניווט הראשונה" }, unit: "ms", lowerIsBetter: true, skills: ["reaction_time"] },
    { key: "reaction_variability", label: { en: "How much that time varies", he: "כמה הזמן הזה משתנה" }, unit: "ratio", lowerIsBetter: true, skills: ["sustained_attention"] },
    { key: "on_road", label: { en: "Time on the course", he: "זמן על המסלול" }, unit: "ratio", lowerIsBetter: false, skills: ["visuomotor"] },
    { key: "go_caught", label: { en: "Boost signs caught", he: "שלטי האצה שנתפסו" }, unit: "ratio", lowerIsBetter: false, skills: ["sustained_attention"] },
    { key: "no_go_held", label: { en: "Held back on the other sign", he: "התאפקות בשלט השני" }, unit: "ratio", lowerIsBetter: false, skills: ["inhibition"] },
    { key: "go_time_ms", label: { en: "Time to press", he: "זמן עד הלחיצה" }, unit: "ms", lowerIsBetter: true, skills: ["reaction_time"] },
    { key: "top_speed", label: { en: "Top speed (km/h)", he: "מהירות שיא (קמ״ש)" }, unit: "count", lowerIsBetter: false },
    { key: "best_streak", label: { en: "Best streak", he: "רצף הצלחות" }, unit: "count", lowerIsBetter: false },
    { key: "place", label: { en: "Place in the race", he: "מקום במרוץ" }, unit: "count", lowerIsBetter: true },
  ],
  assetPacks: { warm: "packs/warm/pack.json", cold: "packs/cold/pack.json", shared: "packs/shared/pack.json" },
  // Not checked by the clinical lead yet, so no areas are listed (ADR 0072).
  taxonomy: { skills: ["visuomotor", "reaction_time", "inhibition", "sustained_attention", "selective_attention"], regions: [] },
  sizeBytes: { core: 0, warm: 0, cold: 0 },
};

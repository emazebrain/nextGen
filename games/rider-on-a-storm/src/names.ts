/** What each thing is called, in the plural: in the question at a pit stop and on the Clinical Rules page. */
import type { LocalText } from "@emb/game-sdk";
import type { Thing } from "./settings.ts";

export const THING_NAMES: Record<Thing, LocalText> = {
  "rocket.red": { en: "red and white rockets", he: "רקטות אדומות־לבנות" },
  "rocket.yellow": { en: "yellow and purple rockets", he: "רקטות צהובות־סגולות" },
  "rocket.blue": { en: "blue and white rockets", he: "רקטות כחולות־לבנות" },
  "satellite.gold": { en: "gold satellites", he: "לוויינים מוזהבים" },
  "satellite.purple": { en: "purple satellites", he: "לוויינים סגולים" },
  "satellite.green": { en: "green satellites", he: "לוויינים ירוקים" },
  "saucer.silver": { en: "silver and blue saucers", he: "צלחות מעופפות כסופות־כחולות" },
  "saucer.green": { en: "green saucers", he: "צלחות מעופפות ירוקות" },
  "saucer.orange": { en: "orange saucers", he: "צלחות מעופפות כתומות" },
  "planet.blue": { en: "blue planets with a ring", he: "כוכבי לכת כחולים עם טבעת" },
  "planet.orange": { en: "orange planets with a ring", he: "כוכבי לכת כתומים עם טבעת" },
  "planet.pink": { en: "pink planets with a ring", he: "כוכבי לכת ורודים עם טבעת" },
};

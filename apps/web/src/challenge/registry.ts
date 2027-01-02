/** The Challenge Games the app can play (ADR 0047). Apart from the library's: they are never in a protocol. */
import type { ChallengeGameId } from "@emb/challenge";
import * as rider from "@emb/game-rider-on-a-storm/manifest";
import { riderSettings, sessionSeconds } from "@emb/game-rider-on-a-storm/settings";
import * as rock from "@emb/game-rock-or-rocket/manifest";
import { gameFacts, rockSettings } from "@emb/game-rock-or-rocket/settings";
import * as signal from "@emb/game-signal-keeper/manifest";
import { limitSeconds, MAX_GAME_S as SIGNAL_S, signalSettings } from "@emb/game-signal-keeper/settings";
import * as sort from "@emb/game-switch-station/manifest";
import { gameFacts as switchFacts, switchSettings } from "@emb/game-switch-station/settings";
import * as crowded from "@emb/game-crowded-sky/manifest";
import { crowdedSettings, forController, gameFacts as crowdedFacts } from "@emb/game-crowded-sky/settings";
import * as ontime from "@emb/game-right-on-time/manifest";
import { gameFacts as onTimeFacts, onTimeSettings } from "@emb/game-right-on-time/settings";
import * as star from "@emb/game-star-route/manifest";
import { gameFacts as starFacts, MAX_GAME_S as STAR_S, starSettings } from "@emb/game-star-route/settings";
import type { GameEntry } from "../games/registry.ts";

export interface ChallengeEntry extends GameEntry {
  /** How long the game is, in seconds, as the pages show it. */
  seconds: (settings: unknown) => number;
  /** What the game is started with: how long Session Rules lets it run, its settings and the calm option. */
  launch: (settings: unknown, calm: boolean) => { duration_s: number } & Record<string, unknown>;
  /** What the camera can measure in this game. looks: also where the eyes go. facing: only whether the face points at the screen (ADR 0062). */
  eyes: "looks" | "facing";
  /** What the staff member picks before the start goes with this game's result: results are compared only within it. */
  about: boolean;
  /** Where the names of its settings are in the message catalogue. */
  words: string;
}

/** A short game ends itself after its last part (ADR 0058). Session Rules lets it run a little longer, so its own clock
 * never cuts that part. Three games are longer with a controller (ADR 0076), and only the game knows how it is played:
 * it is always allowed the longer time. */
const SPARE_S = 5;

export const CHALLENGE_ENTRIES: Record<ChallengeGameId, ChallengeEntry> = {
  "rider-on-a-storm": {
    manifest: rider.manifest,
    loadFrame: () => import("@emb/game-runtime/frames/rider-on-a-storm.js?raw").then((m) => m.default),
    seconds: (x) => riderSettings(x).game_s,
    launch: (x, calm) => ({ duration_s: sessionSeconds(riderSettings(x)), [rider.SETTINGS_PARAM]: riderSettings(x), [rider.CALM_PARAM]: calm }),
    eyes: "looks",
    about: false,
    words: "rider",
  },
  "rock-or-rocket": {
    manifest: rock.manifest,
    loadFrame: () => import("@emb/game-runtime/frames/rock-or-rocket.js?raw").then((m) => m.default),
    seconds: (x) => gameFacts(rockSettings(x)).total_s,
    launch: (x, calm) => ({ duration_s: gameFacts(rockSettings(x)).total_s + SPARE_S, [rock.SETTINGS_PARAM]: rockSettings(x), [rock.CALM_PARAM]: calm }),
    eyes: "facing",
    about: true,
    words: "rock",
  },
  "signal-keeper": {
    manifest: signal.manifest,
    loadFrame: () => import("@emb/game-runtime/frames/signal-keeper.js?raw").then((m) => m.default),
    seconds: () => SIGNAL_S,
    launch: (x, calm) => ({ duration_s: limitSeconds(signalSettings(x), true) + SPARE_S, [signal.SETTINGS_PARAM]: signalSettings(x), [signal.CALM_PARAM]: calm }),
    eyes: "looks",
    about: true,
    words: "signal",
  },
  "switch-station": {
    manifest: sort.manifest,
    loadFrame: () => import("@emb/game-runtime/frames/switch-station.js?raw").then((m) => m.default),
    seconds: (x) => switchFacts(switchSettings(x)).total_s,
    launch: (x, calm) => ({ duration_s: switchFacts(switchSettings(x)).total_s + SPARE_S, [sort.SETTINGS_PARAM]: switchSettings(x), [sort.CALM_PARAM]: calm }),
    eyes: "facing",
    about: true,
    words: "switch",
  },
  "crowded-sky": {
    manifest: crowded.manifest,
    loadFrame: () => import("@emb/game-runtime/frames/crowded-sky.js?raw").then((m) => m.default),
    seconds: (x) => crowdedFacts(crowdedSettings(x)).total_s,
    launch: (x, calm) => ({ duration_s: crowdedFacts(forController(crowdedSettings(x))).total_s + SPARE_S, [crowded.SETTINGS_PARAM]: crowdedSettings(x), [crowded.CALM_PARAM]: calm }),
    eyes: "looks",
    about: true,
    words: "crowded",
  },
  "right-on-time": {
    manifest: ontime.manifest,
    loadFrame: () => import("@emb/game-runtime/frames/right-on-time.js?raw").then((m) => m.default),
    seconds: (x) => onTimeFacts(onTimeSettings(x)).total_s,
    launch: (x, calm) => ({ duration_s: onTimeFacts(onTimeSettings(x)).total_s + SPARE_S, [ontime.SETTINGS_PARAM]: onTimeSettings(x), [ontime.CALM_PARAM]: calm }),
    eyes: "looks",
    about: true,
    words: "ontime",
  },
  "star-route": {
    manifest: star.manifest,
    loadFrame: () => import("@emb/game-runtime/frames/star-route.js?raw").then((m) => m.default),
    seconds: () => STAR_S,
    launch: (x, calm) => ({ duration_s: starFacts(starSettings(x), true).total_s + SPARE_S, [star.SETTINGS_PARAM]: starSettings(x), [star.CALM_PARAM]: calm }),
    eyes: "looks",
    about: true,
    words: "star",
  },
};

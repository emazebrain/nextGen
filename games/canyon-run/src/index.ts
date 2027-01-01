/** Canyon Run (ADR 0072): the warm world of the racing games. The rules are in the SDK; the desert is here. */
import type { GameDefinition } from "@emb/game-sdk";
import { raceGame } from "@emb/game-sdk/race/game";
import { CAST } from "./cast.ts";
import { manifest } from "./manifest.ts";
import { PICTURE_SETS, signPicture } from "./pictures.ts";
import { DesertScene } from "./scene/scene.ts";
import { strings } from "./strings.ts";

export { manifest };
const game: GameDefinition = raceGame({
  prefix: "canyon_run",
  manifest,
  strings,
  cast: CAST,
  pictureSets: PICTURE_SETS,
  picture: signPicture,
  scene: (...a) => new DesertScene(...a),
  look: { text: "#fff1da", shadow: "rgb(40 12 0 / .9)", panel: "rgb(46 16 6 / .86)", cover: "linear-gradient(#f0c48c,#d98a4e)", coverText: "#3a1408" },
});
export default game;

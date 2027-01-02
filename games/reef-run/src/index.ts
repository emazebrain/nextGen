/** Reef Run (ADR 0074): the cold world of the racing games. The rules are in the SDK; the sea is here. */
import type { GameDefinition } from "@emb/game-sdk";
import { raceGame } from "@emb/game-sdk/race/game";
import { CAST } from "./cast.ts";
import { manifest } from "./manifest.ts";
import { PICTURE_SETS, signPicture } from "./pictures.ts";
import { SeaScene } from "./scene/scene.ts";
import { strings } from "./strings.ts";

export { manifest };
const game: GameDefinition = raceGame({
  prefix: "reef_run",
  manifest,
  strings,
  cast: CAST,
  pictureSets: PICTURE_SETS,
  picture: signPicture,
  scene: (...a) => new SeaScene(...a),
  look: { text: "#eefaff", shadow: "rgb(0 24 44 / .9)", panel: "rgb(3 36 58 / .88)", cover: "linear-gradient(#cfeaf6,#4f9dbd)", coverText: "#04273d" },
});
export default game;

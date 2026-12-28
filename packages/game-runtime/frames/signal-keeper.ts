// Frame bundle for Signal Keeper: runtime + game, nothing else.
import game from "@emb/game-signal-keeper";
import { boot } from "../src/runtime.ts";

boot(game);

/** The two pictures of the signs, drawn once for the board on the road and once for the card with the rules. */
import { board, write } from "@emb/game-sdk/race/board";

export const PICTURE_SETS = ["objects", "letters", "numbers"] as const;
const LOOK = { edge: "#3a1508", face: "#ffe2ab", ink: "#35120a" };
export function signPicture(set: string, which: 0 | 1, letters: string): HTMLCanvasElement {
  const { c, x } = board(LOOK);
  if (set !== "objects") {
    write(x, set === "letters" ? (letters[which] ?? "?") : "37"[which]!);
    return c;
  }
  if (which === 0) {
    // A fuel can: wide, with a handle, a spout and a cross pressed into its side.
    x.beginPath();
    x.roundRect(-130, -95, 260, 270, 30);
    x.fill();
    x.lineWidth = 26;
    x.beginPath();
    x.moveTo(-70, -95);
    x.lineTo(-70, -160);
    x.lineTo(50, -160);
    x.lineTo(50, -95);
    x.stroke();
    x.lineWidth = 46;
    x.beginPath();
    x.moveTo(98, -92);
    x.lineTo(150, -160);
    x.stroke();
    x.strokeStyle = LOOK.face;
    x.lineWidth = 18;
    x.beginPath();
    x.moveTo(-80, -45);
    x.lineTo(80, 125);
    x.moveTo(80, -45);
    x.lineTo(-80, 125);
    x.stroke();
  } else {
    // A wrench: long and thin, lying across the board.
    x.rotate(-0.5);
    x.lineWidth = 62;
    x.beginPath();
    x.moveTo(-130, 0);
    x.lineTo(130, 0);
    x.stroke();
    for (const k of [-1, 1]) {
      x.beginPath();
      x.arc(k * 165, 0, 84, 0, 7);
      x.fill();
      x.save();
      x.translate(k * 165, 0);
      x.rotate(k > 0 ? 0.35 : Math.PI + 0.35);
      x.fillStyle = LOOK.face;
      x.fillRect(4, -32, 110, 64);
      x.restore();
    }
  }
  return c;
}

/** The two pictures of the signs, drawn once for the board over the water and once for the card with the rules. */
import { board, write } from "@emb/game-sdk/race/board";

export const PICTURE_SETS = ["shapes", "arrows", "letters", "numbers"] as const;
const LOOK = { edge: "#052338", face: "#e4f6ff", ink: "#052f4a" };
export function signPicture(set: string, which: 0 | 1, letters: string): HTMLCanvasElement {
  const { c, x } = board(LOOK);
  if (set === "letters" || set === "numbers") write(x, set === "letters" ? (letters[which] ?? "?") : "37"[which]!);
  else if (set === "arrows") {
    // Up or down, never to a side, so that no sign looks like a place to steer to.
    if (which) x.rotate(Math.PI);
    x.beginPath();
    for (const [a, b] of [[0, -170], [150, -10], [58, -10], [58, 165], [-58, 165], [-58, -10], [-150, -10]] as const) x.lineTo(a, b);
    x.closePath();
    x.fill();
  } else if (which === 0) {
    // A star with five points.
    x.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2, r = i % 2 ? 78 : 185;
      x.lineTo(Math.cos(a) * r, Math.sin(a) * r + 14);
    }
    x.closePath();
    x.fill();
  } else {
    // A ring.
    x.lineWidth = 74;
    x.beginPath();
    x.arc(0, 0, 128, 0, 7);
    x.stroke();
  }
  return c;
}

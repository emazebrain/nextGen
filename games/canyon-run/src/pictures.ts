/** The two pictures of the signs, drawn once for the board on the road and once for the card with the rules. */
import type { SignPictures } from "./config.ts";

export const PICTURE_W = 640, PICTURE_H = 448;
/** Same board, same colours: only the picture itself tells the two apart. */
export function signPicture(kind: SignPictures, which: 0 | 1, letters: string): HTMLCanvasElement {
  const c = document.createElement("canvas"), x = c.getContext("2d")!, w = (c.width = PICTURE_W), h = (c.height = PICTURE_H);
  x.fillStyle = "#3a1508";
  x.fillRect(0, 0, w, h);
  x.fillStyle = "#ffe2ab";
  x.beginPath();
  x.roundRect(16, 16, w - 32, h - 32, 26);
  x.fill();
  x.fillStyle = x.strokeStyle = "#35120a";
  x.lineJoin = x.lineCap = "round";
  if (kind !== "objects") {
    x.font = "900 400px Arial, 'Helvetica Neue', sans-serif";
    x.textAlign = "center";
    const s = kind === "letters" ? (letters[which] ?? "?") : "37"[which]!, m = x.measureText(s);
    x.fillText(s, w / 2, h / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    return c;
  }
  x.translate(w / 2, h / 2);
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
    x.strokeStyle = "#ffe2ab";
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
      x.fillStyle = "#ffe2ab";
      x.fillRect(4, -32, 110, 64);
      x.restore();
    }
  }
  return c;
}

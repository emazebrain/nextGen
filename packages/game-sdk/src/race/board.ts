/** The blank board of a sign, and big letters on it. Same board, same colours: only the picture itself tells two signs apart. */
export const PICTURE_W = 640, PICTURE_H = 448;
export interface BoardLook {
  edge: string;
  face: string;
  ink: string;
}
/** An empty board, ready to draw on in ink from its middle. */
export function board(look: BoardLook): { c: HTMLCanvasElement; x: CanvasRenderingContext2D } {
  const c = document.createElement("canvas"), x = c.getContext("2d")!, w = (c.width = PICTURE_W), h = (c.height = PICTURE_H);
  x.fillStyle = look.edge;
  x.fillRect(0, 0, w, h);
  x.fillStyle = look.face;
  x.beginPath();
  x.roundRect(16, 16, w - 32, h - 32, 26);
  x.fill();
  x.fillStyle = x.strokeStyle = look.ink;
  x.lineJoin = x.lineCap = "round";
  x.translate(w / 2, h / 2);
  return { c, x };
}
export function write(x: CanvasRenderingContext2D, s: string): void {
  x.font = "900 400px Arial, 'Helvetica Neue', sans-serif";
  x.textAlign = "center";
  const m = x.measureText(s);
  x.fillText(s, 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
}

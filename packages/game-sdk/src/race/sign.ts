/** The sign over the course. */
import * as THREE from "three";
import { join } from "./solids.ts";

const BOARD_W = 10.5, BOARD_H = 7.35, CLEAR = 4.6;
/** A tall frame with a blank board. `show` puts a picture on it from one drawn frame to the next. `feet`: more metal, for posts `post` metres from the middle. */
export function buildSign(metal: THREE.Material, board: THREE.Material, pictures: [HTMLCanvasElement, HTMLCanvasElement], half: number, feet: (post: number) => THREE.BufferGeometry[] = () => []) {
  const g = new THREE.Group(), post = half + 2.2, parts = feet(post), top = CLEAR + BOARD_H;
  const bar = (w: number, h: number, d: number, x: number, y: number, z: number, r = 0) => parts.push(new THREE.BoxGeometry(w, h, d).rotateZ(r).translate(x, y, z));
  for (const k of [-1, 1]) {
    bar(0.34, top + 1.6, 0.34, k * post, (top + 1.6) / 2 - 1, 0);
    bar(0.2, 4.6, 0.2, k * (post - 1.5), 1.2, 0, k * 0.75);
  }
  bar(post * 2, 0.28, 0.28, 0, CLEAR - 0.1, -0.25);
  bar(post * 2, 0.28, 0.28, 0, top + 0.1, -0.25);
  for (let i = -3; i <= 3; i++) bar(0.14, BOARD_H, 0.14, (i * BOARD_W) / 6, CLEAR + BOARD_H / 2, -0.25);
  const frame = new THREE.Mesh(join(parts), metal);
  const plate = new THREE.PlaneGeometry(BOARD_W, BOARD_H).translate(0, CLEAR + BOARD_H / 2, 0.02);
  const blank = new THREE.Mesh(plate, board);
  const faces = pictures.map((c) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    // Lit by itself, so that it reads the same in the sun and in the shade, and not lost in the haze.
    const m = new THREE.Mesh(plate, new THREE.MeshBasicMaterial({ map: t, fog: false, color: new THREE.Color(0.92, 0.92, 0.92) }));
    m.visible = false;
    return m;
  });
  frame.castShadow = blank.castShadow = true;
  g.add(frame, blank, ...faces);
  g.visible = false;
  return {
    group: g,
    show(picture: 0 | 1 | null) {
      blank.visible = picture === null;
      faces.forEach((f, i) => (f.visible = i === picture));
    },
  };
}

export type BoardSign = ReturnType<typeof buildSign>;

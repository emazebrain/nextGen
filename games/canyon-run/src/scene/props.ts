/** What the race puts on the road: the sign over it, and the things that roll into the way. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { ObstacleKind } from "../engine.ts";
import { join, wheel } from "./car.ts";
import type { Materials } from "./surfaces.ts";
import { boulder } from "./world.ts";

const BOARD_W = 10.5, BOARD_H = 7.35, CLEAR = 4.6;
/** A tall frame with a blank board. `show` puts a picture on it from one drawn frame to the next. */
export function buildSign(mat: Materials, pictures: [HTMLCanvasElement, HTMLCanvasElement], half: number) {
  const g = new THREE.Group(), rusty = mat.metal(new THREE.Color(0.16, 0.07, 0.04), { wear: 0.8, rough: 0.8, metalness: 0.5, dusty: 0 }), parts: THREE.BufferGeometry[] = [], post = half + 2.2, top = CLEAR + BOARD_H;
  const bar = (w: number, h: number, d: number, x: number, y: number, z: number, r = 0) => parts.push(new THREE.BoxGeometry(w, h, d).rotateZ(r).translate(x, y, z));
  for (const k of [-1, 1]) {
    bar(0.34, top + 1.6, 0.34, k * post, (top + 1.6) / 2 - 1, 0);
    bar(0.2, 4.6, 0.2, k * (post - 1.5), 1.2, 0, k * 0.75);
  }
  bar(post * 2, 0.28, 0.28, 0, CLEAR - 0.1, -0.25);
  bar(post * 2, 0.28, 0.28, 0, top + 0.1, -0.25);
  for (let i = -3; i <= 3; i++) bar(0.14, BOARD_H, 0.14, (i * BOARD_W) / 6, CLEAR + BOARD_H / 2, -0.25);
  const frame = new THREE.Mesh(join(parts), rusty);
  const plate = new THREE.PlaneGeometry(BOARD_W, BOARD_H).translate(0, CLEAR + BOARD_H / 2, 0.02);
  const blank = new THREE.Mesh(plate, mat.metal(new THREE.Color(0.24, 0.12, 0.07), { wear: 0.55, rough: 0.85, metalness: 0.3, dusty: 0 }));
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

/** One of each kind, about one metre in radius, ready to be drawn again and again. */
export function buildObstacles(mat: Materials, rand: () => number): Record<ObstacleKind, () => THREE.Object3D> {
  const solid = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const x = new THREE.Mesh(g, m);
    x.castShadow = x.receiveShadow = true;
    return x;
  };
  const rockG = boulder(rand, 4), pale = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.52, 0.34, 0.2), roughness: 0.95 });
  // A drum on its side, with two pale bands.
  const ribs = new THREE.LatheGeometry([[0, -1.05], [0.86, -1.05], [0.94, -1.1], [0.94, -1.02], [0.88, -0.98], [0.88, -0.4], [0.95, -0.34], [0.88, -0.28], [0.88, 0.28], [0.95, 0.34], [0.88, 0.4], [0.88, 0.98], [0.94, 1.02], [0.94, 1.1], [0.86, 1.05], [0, 1.05]].map(([a, b]) => new THREE.Vector2(a, b)), 28);
  const drum = ribs.rotateX(Math.PI / 2), bands = mergeGeometries([-0.68, 0.68].map((z) => new THREE.CylinderGeometry(0.9, 0.9, 0.3, 28, 1, true).rotateX(Math.PI / 2).translate(0, 0, z)));
  const red = mat.metal(new THREE.Color(0.62, 0.07, 0.02), { wear: 0.35, rough: 0.55, metalness: 0.3, dusty: 0 }), cream = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.86, 0.62, 0.34), roughness: 0.7 });
  const tyre = { rubber: new THREE.MeshStandardMaterial({ color: new THREE.Color(0.035, 0.027, 0.022), roughness: 0.95 }), rim: new THREE.MeshStandardMaterial({ color: new THREE.Color(0.85, 0.5, 0.2), roughness: 0.5, metalness: 0.3 }) };
  return {
    rock: () => solid(rockG, pale),
    barrel: () => new THREE.Group().add(solid(drum, red), solid(bands, cream)),
    wheel: () => new THREE.Group().add(wheel(1, 0.75, tyre).rotateY(Math.PI / 2)),
  };
}

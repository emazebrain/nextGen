/** The sea channel: cliffs with snow, far mountains, rocks, ice, sunken ruins, and the buoys that mark the course. */
import * as THREE from "three";
import { seeded } from "@emb/game-sdk/random";
import { fbm, LENGTH, N, noise, STEP, type Road } from "@emb/game-sdk/race/road";
import { join } from "@emb/game-sdk/race/solids";
import { boulder, cliffs, courseside, rod, type Rand, type World } from "@emb/game-sdk/race/terrain";
import type { Materials } from "./surfaces.ts";
import { surf } from "./water.ts";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A mountain with ridges that run down from its top. */
function mountain(rand: Rand, R: number, H: number) {
  const g = new THREE.ConeGeometry(R, H, 120, 44, true), p = g.getAttribute("position"), o = rand() * 400;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = y / H + 0.5, a = Math.hypot(x, z) / R, n = 1 - Math.abs(noise(x * 0.012 + o, 1, z * 0.012)) * 2.2, f = fbm(x * 0.03 + o, 5, z * 0.03, 5);
    p.setXYZ(i, x + 26 * f, y - H * 0.2 * (1 - n) * (1 - k * 0.5) * Math.min(1, a * 4) + H * 0.16 * f, z + 26 * noise(z * 0.03, o, x * 0.03));
  }
  g.computeVertexNormals();
  return g;
}
/** An old column with grooves, standing in the water or broken off at `h`. */
function column(r: number, h: number, whole: boolean, rand: Rand): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r * 0.86, r, h, 60, 10), p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), k = 1 - 0.06 * Math.abs(Math.sin(a * 9)) - 0.05 * Math.max(0, noise(x * 1.3, y * 0.5, z * 1.3 + h));
    p.setXYZ(i, x * k, y > h * 0.49 && !whole ? y - r * (0.5 + 1.2 * noise(x * 0.9, h, z * 0.9) + 0.5 * (x / r)) : y, z * k);
  }
  g.computeVertexNormals();
  const parts: THREE.BufferGeometry[] = [g.translate(0, h / 2 - 2.5, 0)], ring = (y: number, w: number, t: number) => parts.push(new THREE.CylinderGeometry(w, w * 0.94, t, 30).translate(0, y, 0));
  if (whole) {
    ring(h - 2.5 + 0.1, r * 1.12, 0.35);
    parts.push(new THREE.BoxGeometry(r * 2.6, 0.5, r * 2.6).rotateY(rand() * 0.06).translate(0, h - 2.5 + 0.5, 0));
  }
  return join(parts);
}
/** Blocks side by side in an arch over `w` metres. */
function arch(w: number, y: number, thick: number, missing: number): THREE.BufferGeometry[] {
  const n = 15, R = w / 2;
  return Array.from({ length: n }, (_, i) => i).filter((i) => i < n - missing).map((i) => {
    const a = ((i + 0.5) / n) * Math.PI;
    return new THREE.BoxGeometry(thick, (Math.PI * (R + thick)) / n - 0.06, thick * 1.5).rotateZ(a).translate(Math.cos(a) * (R + thick / 2), y + Math.sin(a) * (R + thick / 2), 0);
  });
}
/** `rich`: how much stands around, 0 to 1. `half`: half the width of the course. */
export function buildWorld(scene: THREE.Scene, road: Road, mat: Materials, time: { value: number }, rich: number, half: number): World {
  const { add, addSet, follow } = courseside(scene, road), distant = new THREE.Group(), rand = seeded(7), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3();
  scene.add(distant);
  cliffs(add, road, mat.cliff, -1, -2.6);
  cliffs(add, road, mat.cliff, 1, -2.6);
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * 6.283 + rand() * 0.3, d = 800 + rand() * 700, H = 210 + rand() * 260, m = new THREE.Mesh(mountain(rand, 260 + rand() * 200, H), mat.far);
    m.position.set(Math.cos(a) * d, H * 0.42, Math.sin(a) * d);
    distant.add(m);
  }
  // White water along both walls.
  const foam = surf(mat.foam, time);
  for (const sg of [-1, 1]) for (let from = 0; from < N; from += 96) {
    const p: number[] = [], k: number[] = [], ix: number[] = [];
    for (let i = from; i <= from + 96; i++) {
      const s = i * STEP, w = road.floorWidth(s % LENGTH, sg), c = road.at(s);
      for (const [j, out] of [1.5, -2.5, -7].entries()) {
        const u = sg * (w + out);
        p.push(c.x - c.tz * u, 0, c.z + c.tx * u);
        k.push([0, 0.45, 1][j]!, 0);
        if (i < from + 96 && j < 2) ix.push((i - from) * 3 + j, (i - from) * 3 + j + 1, (i - from) * 3 + j + 3, (i - from) * 3 + j + 1, (i - from) * 3 + j + 4, (i - from) * 3 + j + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute("k", new THREE.Float32BufferAttribute(k, 2));
    g.setIndex(ix);
    const m = new THREE.Mesh(g, foam);
    m.renderOrder = 1;
    m.userData.water = true;
    add(m, (from + 48) * STEP);
  }
  // Rocks at the walls and ice beside the course. Nothing that stays is ever on the course.
  const put = (list: Array<[number, THREE.Matrix4]>, s: number, u: number, y: number, x1: number, y1: number, z1: number, tilt: number) => {
    const p = road.beside(s, u);
    M.compose(V(p.x, y, p.z), Q.setFromEuler(E.set((rand() - 0.5) * tilt, rand() * 6.3, (rand() - 0.5) * tilt)), S.set(x1, y1, z1));
    list.push([s, M.clone()]);
  };
  const sets = [0, 1, 2].map((i) => ({ g: boulder(rand, i === 0 ? 4 : 3), m: [] as Array<[number, THREE.Matrix4]> }));
  for (let i = 0; i < 300 * (0.35 + 0.65 * rich); i++) {
    const s = rand() * LENGTH, sg = rand() < 0.5 ? -1 : 1, w = road.floorWidth(s, sg), size = 0.8 + 3.6 * rand() ** 2.5;
    put(sets[Math.floor(rand() * 3)]!.m, s, sg * (w - 6 * rand() ** 2 + 1), size * 0.05, size * (0.8 + rand() * 0.6), size * (0.7 + rand() * 0.6), size * (0.8 + rand() * 0.6), 0.5);
  }
  for (const x of sets) addSet(x.g, x.m, mat.rock);
  const floes: Array<[number, THREE.Matrix4]> = [];
  for (let i = 0; i < 420 * rich; i++) {
    const s = rand() * LENGTH, sg = rand() < 0.5 ? -1 : 1, w = road.floorWidth(s, sg), size = 0.25 + 1.5 * rand() ** 3;
    put(floes, s, sg * (half + 6 + (w - half - 8) * rand()), 0.05, size * (1 + rand()), size * 0.42, size * (1 + rand()), 0.25);
  }
  addSet(boulder(rand, 2), floes, mat.ice);

  // Ruins that the sea has taken: rows of columns, arches and a round temple, further out than the animals swim.
  const shapes = [column(0.95, 10.5, true, rand), column(0.95, 7, false, rand), column(0.95, 4.4, false, rand), column(0.95, 9, false, rand)];
  const stand = (g: THREE.BufferGeometry, s: number, u: number, turn: number, lean = 0) => {
    const c = road.at(s), p = road.beside(s, u), m = new THREE.Mesh(g, mat.stone);
    m.castShadow = m.receiveShadow = true;
    m.position.set(p.x, 0, p.z);
    m.rotation.set(0, Math.atan2(-c.tx, -c.tz) + turn, lean);
    add(m, s);
  };
  const spots = Math.round(18 * (0.4 + 0.6 * rich));
  for (let i = 0; i < spots; i++) {
    const s = 70 + (i * LENGTH) / spots, sg = i % 2 ? 1 : -1, u = sg * (half + 14 + rand() * 3), kind = i % 3;
    if (kind === 0) for (let k = 0; k < 5; k++) stand(shapes[(k * 3 + i) % 4]!, s + k * 6.2, u, 0, k === 3 ? sg * -0.16 : 0);
    else if (kind === 1) stand(join([column(1.15, 8, true, rand).translate(-4.6, 0, 0), column(1.15, 8, true, rand).translate(4.6, 0, 0), ...arch(7.8, 6, 1.5, i % 2 ? 0 : 5)]), s, sg * (half + 18), 0.5 * sg, 0.03 * sg);
    else {
      const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(6.2, 6.8, 2.2, 48).translate(0, -0.4, 0), new THREE.CylinderGeometry(5.5, 5.9, 0.6, 48).translate(0, 0.95, 0)];
      for (let k = 0; k < 9; k++) parts.push((k === 2 || k === 3 ? column(0.55, k === 2 ? 4.6 : 6, false, rand) : column(0.55, 9, true, rand)).rotateY(k).translate(Math.cos(k * 0.698) * 4.7, 1, Math.sin(k * 0.698) * 4.7));
      parts.push(new THREE.SphereGeometry(5.6, 40, 14, 2.9, 4.5, 0, 1.45).scale(1, 0.72, 1).translate(0, 8.2, 0), new THREE.TorusGeometry(5.15, 0.55, 8, 44, 4.5).rotateX(-Math.PI / 2).rotateY(0.2).translate(0, 8.15, 0));
      stand(join(parts), s, sg * (half + 20), rand() * 6, 0.07 * sg);
    }
  }

  // Small buoys along both edges of the course.
  const light = mat.plain(new THREE.Color(0.82, 0.9, 0.94), 0.4), blue = mat.plain(new THREE.Color(0.01, 0.09, 0.3), 0.35), posts: Array<[number, THREE.Matrix4]> = [];
  for (let i = 0; i < LENGTH / 14; i++) for (const sg of [-1, 1]) {
    const s = 7 + i * 14, p = road.beside(s, sg * (half + 1.6));
    posts.push([s, new THREE.Matrix4().makeTranslation(p.x, 0, p.z)]);
  }
  addSet(join([new THREE.CylinderGeometry(0.3, 0.36, 0.7, 16).translate(0, 0.1, 0), new THREE.CylinderGeometry(0.15, 0.2, 0.4, 14).translate(0, 0.98, 0)]), posts, light);
  addSet(join([new THREE.CylinderGeometry(0.2, 0.3, 0.36, 16).translate(0, 0.62, 0), new THREE.SphereGeometry(0.17, 14, 10).translate(0, 1.26, 0)]), posts, blue);

  // The gate at the line: two towers of old stone with a beam and our own wave mark.
  const W = 12.5, gate: THREE.BufferGeometry[] = [], metal: THREE.BufferGeometry[] = [];
  for (const sg of [-1, 1]) {
    gate.push(column(1.35, 11.6, true, rand).translate(sg * W, 0, 0), new THREE.BoxGeometry(5, 2.4, 5).translate(sg * W, -0.5, 0), new THREE.BoxGeometry(4, 0.7, 4).translate(sg * W, 0.95, 0));
    metal.push(rod(V(sg * (W - 1.6), 8.9, 0.4), V(sg * (W - 5), 9.7, 0.4), 0.09));
  }
  gate.push(new THREE.BoxGeometry(W * 2 + 4.4, 1.7, 2.5).translate(0, 10.7, 0), new THREE.BoxGeometry(W * 2 + 5.4, 0.45, 3.1).translate(0, 11.75, 0));
  for (let i = 0; i < 9; i++) metal.push(new THREE.TorusGeometry(0.5, 0.11, 8, 20, Math.PI * 1.45).rotateZ(-0.5).translate((i - 4) * 2.5, 10.65, 1.3));
  const p0 = road.at(0), G = new THREE.Group().add(new THREE.Mesh(join(gate), mat.stone), new THREE.Mesh(join(metal), mat.plain(new THREE.Color(0.03, 0.34, 0.42), 0.3, 0.6)));
  G.traverse((o) => (o.castShadow = o.receiveShadow = true));
  G.position.set(p0.x, 0, p0.z);
  G.rotation.y = Math.atan2(-p0.tx, -p0.tz);
  add(G, 0);
  const finish = G.clone();
  finish.visible = false;
  scene.add(finish);
  return {
    finish,
    follow(s, x, z) {
      distant.position.set(x, 0, z);
      follow(s);
    },
  };
}

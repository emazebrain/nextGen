/** Canyon floor, cliffs, far mesas, rocks, dry bushes, the scrap gate and the flag poles. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { seeded } from "@emb/game-sdk/random";
import { fbm, LENGTH, N, noise, smooth, STEP, type Road } from "../road.ts";
import { cloth, type Materials } from "./surfaces.ts";

type Rand = () => number;
/** Adds something that stands by the road, near `s`. */
type Place = (o: THREE.Object3D, s: number) => void;
const CHUNK = 48;
/** Cuts a long strip (rows × cols) into pieces the camera can skip when they are out of sight. */
function strips(add: Place, rows: number, cols: number, pos: Float32Array, side: Float32Array, material: THREE.Material, flip: boolean) {
  const ix: number[] = [];
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + cols;
      flip ? ix.push(a, b, a + 1, b, b + 1, a + 1) : ix.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const all = new THREE.BufferGeometry();
  all.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  all.setIndex(ix);
  all.computeVertexNormals();
  const nor = all.getAttribute("normal").array as Float32Array;
  // The road comes back: the first and last rows share one normal.
  for (let c = 0; c < cols * 3; c++) nor[c] = nor[(rows - 1) * cols * 3 + c] = (nor[c]! + nor[(rows - 1) * cols * 3 + c]!) / 2;
  const small: number[] = [];
  for (let r = 0; r < CHUNK; r++) for (let c = 0; c < cols - 1; c++) for (let k = 0; k < 6; k++) small.push(ix[c * 6 + k]! + r * cols);
  for (let r = 0; r < rows - 1; r += CHUNK) {
    const g = new THREE.BufferGeometry(), from = r * cols * 3, to = (r + CHUNK + 1) * cols * 3;
    g.setAttribute("position", new THREE.BufferAttribute(pos.slice(from, to), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nor.slice(from, to), 3));
    g.setAttribute("side", new THREE.BufferAttribute(side.slice(from, to), 3));
    g.setIndex(small);
    const m = new THREE.Mesh(g, material);
    m.receiveShadow = m.castShadow = true;
    add(m, (r + CHUNK / 2) * STEP);
  }
}

function floor(add: Place, road: Road, material: THREE.Material) {
  const cols = 65, rows = N + 1, pos = new Float32Array(rows * cols * 3), side = new Float32Array(rows * cols * 3);
  for (let r = 0; r < rows; r++) {
    const s = r * STEP, p = road.at(s), l = road.floorWidth(s, -1) + 7, w = road.floorWidth(s, 1) + 7;
    for (let c = 0; c < cols; c++) {
      const k = (c / (cols - 1)) * 2 - 1, e = Math.sign(k) * Math.abs(k) ** 1.35, u = e < 0 ? e * l : e * w, i = (r * cols + c) * 3, edge = (u < 0 ? l : w) - Math.abs(u);
      pos[i] = p.x - p.tz * u;
      pos[i + 1] = road.ground(s, u);
      pos[i + 2] = p.z + p.tx * u;
      side[i] = u;
      side[i + 1] = r * STEP;
      side[i + 2] = 0.5 + 0.5 * smooth(5, 15, edge);
    }
  }
  strips(add, rows, cols, pos, side, material, false);
}

const STAIR = 6.5;
/** Ledges: rock steps back a little at each layer. */
const ledge = (h: number, x: number, z: number) => {
  const q = h / STAIR + 0.5 * noise(x * 0.02, 2, z * 0.02), i = Math.floor(q);
  return (i + smooth(0.62, 1, q - i)) * STAIR;
};
function cliffs(add: Place, road: Road, material: THREE.Material, sgn: 1 | -1) {
  const cols = 58, rows = N + 1, pos = new Float32Array(rows * cols * 3), side = new Float32Array(rows * cols * 3);
  for (let r = 0; r < rows; r++) {
    const s = r * STEP, p = road.at(s), w = road.floorWidth(s, sgn), gx = p.x - p.tz * sgn * w, gz = p.z + p.tx * sgn * w;
    const gap = smooth(-0.06, -0.3, noise(gx * 0.0062, sgn * 3, gz * 0.0062));
    const H = (30 + 34 * (0.5 + noise(gx * 0.009, sgn * 7, gz * 0.009)) + 8 * noise(gx * 0.05, 4, gz * 0.05)) * (1 - 0.86 * gap);
    const foot = road.ground(s, sgn * (w + 2)) - 2.2, talus = Math.min(8, H * 0.24) * (0.7 + 0.9 * (0.5 + noise(gx * 0.035, 12, gz * 0.035)));
    for (let c = 0; c < cols; c++) {
      const t = c / (cols - 1), i = (r * cols + c) * 3;
      let h: number, d: number, ao = 1;
      if (t < 0.16) {
        const k = t / 0.16;
        h = talus * k ** 1.25;
        d = k * talus * 1.35;
        ao = 0.62 + 0.3 * k;
      } else if (t < 0.84) {
        const k = (t - 0.16) / 0.68;
        h = talus + (H - talus) * k;
        d = talus * 1.35 + 0.16 * ledge(h, gx, gz) * 1.5 + 0.04 * h;
      } else {
        const k = (t - 0.84) / 0.16;
        h = H - 1.2 * k - (k > 0.8 ? 30 * (k - 0.8) : 0);
        d = talus * 1.35 + 0.16 * ledge(H, gx, gz) * 1.5 + 0.04 * H + 1 + 46 * k ** 1.4;
      }
      // Buttresses and gullies run up the face; smaller blocks break it up.
      const x = p.x - p.tz * sgn * (w + d), z = p.z + p.tx * sgn * (w + d), face = smooth(0.04, 0.22, t) * (1 - 0.6 * smooth(0.84, 0.95, t));
      const butt = 1 - Math.abs(noise(x * 0.045, h * 0.007, z * 0.045)) * 2.6, block = fbm(x * 0.16, h * 0.11, z * 0.16, 4);
      const push = face * (Math.min(1, H / 30) * 6 * butt + 4.6 * block);
      if (face > 0.5) ao = 0.52 + 0.34 * smooth(-0.25, 0.9, butt) + 0.5 * smooth(-0.35, 0.3, block) * 0.5;
      pos[i] = x + p.tz * sgn * push;
      pos[i + 1] = foot + h + (t < 0.16 ? 1.2 * fbm(x * 0.3, 0, z * 0.3, 3) : 1.1 * face * noise(x * 0.12, h * 0.1, z * 0.12));
      pos[i + 2] = z - p.tx * sgn * push;
      side[i] = sgn * (w + d);
      side[i + 1] = r * STEP;
      side[i + 2] = Math.min(1.1, ao);
    }
  }
  strips(add, rows, cols, pos, side, material, sgn < 0);
}

function mesa(rand: Rand, R: number, H: number) {
  const g = new THREE.CylinderGeometry(R * 0.76, R * 1.12, H, 110, 48, false), p = g.getAttribute("position"), sx = 0.7 + rand() * 0.6, o = rand() * 400;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), rr = Math.hypot(x, z);
    if (rr < R * 0.3) continue;
    const cx = x / rr, cz = z / rr, b = 1 - Math.abs(noise(cx * 4 + o, y * 0.006, cz * 4)) * 1.3 + 0.7 * fbm(cx * 9 + o, y * 0.02, cz * 9, 4), k = 0.74 + 0.24 * b - 0.0011 * ledge(y, x, z) * (60 / R) + 0.1 * fbm(x * 0.05, y * 0.06, z * 0.05, 3);
    p.setXYZ(i, x * k * sx, y + (y > H * 0.49 ? 7 * noise(x * 0.02 + o, 0, z * 0.02) : 0), z * k);
  }
  g.computeVertexNormals();
  return g;
}

export function boulder(rand: Rand, detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute("position"), o = rand() * 300, v = new THREE.Vector3(), cuts = Array.from({ length: 9 }, (): [THREE.Vector3, number] => [new THREE.Vector3(rand() - 0.5, rand() - 0.4, rand() - 0.5).normalize(), 0.55 + rand() * 0.3]);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    for (const [n, d] of cuts) {
      const e = v.dot(n) - d;
      if (e > 0) v.addScaledVector(n, -e * 0.9);
    }
    v.multiplyScalar(1 + 0.16 * fbm(v.x * 2 + o, v.y * 2, v.z * 2, 3));
    p.setXYZ(i, v.x, v.y * 0.8, v.z);
  }
  return mergeSmooth(g);
}
/** Icosahedra come as loose triangles; this gives shared corners shared normals. */
function mergeSmooth(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position"), n = new Map<string, THREE.Vector3>(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), key = (i: number) => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    const f = b.sub(a).cross(c.sub(a)).clone();
    for (let k = 0; k < 3; k++) n.set(key(i + k), (n.get(key(i + k)) ?? new THREE.Vector3()).add(f));
  }
  for (let i = 0; i < p.count; i++) {
    a.copy(n.get(key(i))!).normalize();
    g.getAttribute("normal").setXYZ(i, a.x, a.y, a.z);
  }
  return g;
}

export function flagPicture(seed: number): THREE.Texture {
  const c = document.createElement("canvas"), w = (c.width = 256), h = (c.height = 160), x = c.getContext("2d")!, r = seeded(seed);
  x.fillStyle = "#fff";
  x.beginPath();
  x.moveTo(0, 4);
  for (let i = 0; i <= 20; i++) x.lineTo(20 + i * 10.5, 4 + r() * 7);
  for (let i = 0; i <= 9; i++) x.lineTo(i % 2 ? 205 - r() * 60 : 236 + r() * 18, 8 + i * 16);
  for (let i = 20; i >= 0; i--) x.lineTo(8 + i * 10, 148 + r() * 8);
  x.fill();
  // A painted wheel: our own mark.
  x.globalCompositeOperation = "source-atop";
  x.strokeStyle = "rgba(35,16,8,.72)";
  x.lineWidth = 9;
  x.beginPath();
  x.arc(92, 80, 40, 0, 7);
  x.stroke();
  x.lineWidth = 6;
  for (let i = 0; i < 6; i++) {
    x.beginPath();
    x.moveTo(92, 80);
    x.lineTo(92 + 40 * Math.cos(i * 1.047), 80 + 40 * Math.sin(i * 1.047));
    x.stroke();
  }
  for (let i = 0; i < 500; i++) {
    x.fillStyle = `rgba(${r() > 0.5 ? "60,25,10" : "255,210,160"},${r() * 0.16})`;
    x.fillRect(r() * w, r() * h, r() * 26, 1 + r() * 2);
  }
  x.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 5; i++) {
    x.beginPath();
    x.ellipse(110 + r() * 110, 24 + r() * 110, 4 + r() * 10, 3 + r() * 7, r() * 3, 0, 7);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number, n = 8): THREE.BufferGeometry => {
  const d = new THREE.Vector3().subVectors(b, a), g = new THREE.CylinderGeometry(r, r, d.length(), n);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
};

export interface World {
  /** Brings every stretch of canyon to the round of the road that the player is on. */
  follow: (s: number, x: number, z: number) => void;
  /** The gate of scrap metal again, for the finish. */
  finish: THREE.Object3D;
}
/** `rich`: how much stands around, 0 to 1. */
export function buildWorld(scene: THREE.Scene, road: Road, mat: Materials, time: { value: number }, rich: number): World {
  const placed: Array<{ o: THREE.Object3D; s: number; x: number; z: number }> = [], add: Place = (o, s) => {
    placed.push({ o, s, x: o.position.x, z: o.position.z });
    scene.add(o);
  };
  const distant = new THREE.Group();
  scene.add(distant);
  const rand = seeded(7), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3(), V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  floor(add, road, mat.ground);
  cliffs(add, road, mat.cliff, -1);
  cliffs(add, road, mat.cliff, 1);
  // Open desert behind the gaps, and mesas far away. They stay as far away as they are, like hills on the skyline.
  const plain = new THREE.Mesh(new THREE.CircleGeometry(2400, 64).rotateX(-Math.PI / 2), mat.far);
  plain.position.y = -4.5;
  distant.add(plain);
  for (let i = 0; i < 15; i++) {
    const a = (i / 15) * 6.283 + rand() * 0.3, d = 640 + rand() * 620, H = 110 + rand() * 120, m = new THREE.Mesh(mesa(rand, 90 + rand() * 110, H), mat.far);
    m.position.set(Math.cos(a) * d, H / 2 - 8, Math.sin(a) * d);
    distant.add(m);
  }
  // Rocks: at the foot of the cliffs and along the edges. Nothing that stays is ever on the road.
  const sets = [0, 1, 2].map((i) => ({ g: boulder(rand, i === 0 ? 3 : 2), m: [] as Array<[number, THREE.Matrix4]> }));
  const put = (s: number, u: number, size: number, set: number, sink = 0.25) => {
    const p = road.at(s), x = p.x - p.tz * u, z = p.z + p.tx * u;
    M.compose(V(x, road.ground(s, u) + size * (0.5 - sink), z), Q.setFromEuler(E.set(rand() * 0.6, rand() * 6.3, rand() * 0.6)), S.set(size * (0.8 + rand() * 0.5), size * (0.7 + rand() * 0.5), size * (0.8 + rand() * 0.5)));
    sets[set]!.m.push([s, M.clone()]);
  };
  for (let i = 0; i < 1200 * (0.35 + 0.65 * rich); i++) {
    const s = rand() * LENGTH, sg = rand() < 0.5 ? -1 : 1, w = road.floorWidth(s, sg), k = rand(), u = sg * (k < 0.65 ? w - 5 * rand() ** 2 + 2 : 13 + (w - 13) * rand());
    put(s, u, k < 0.65 ? 0.4 + 2.5 * rand() ** 3 : 0.15 + 0.5 * rand() ** 3, Math.floor(rand() * 3));
  }
  const addSet = (g: THREE.BufferGeometry, list: Array<[number, THREE.Matrix4]>, material: THREE.Material, shadow = true) => {
    // Grouped by stretch of road, so what is behind you costs nothing.
    const groups = new Map<number, THREE.Matrix4[]>(), size = LENGTH / 16;
    for (const [s, m] of list) {
      const k = Math.floor(s / size);
      groups.set(k, [...(groups.get(k) ?? []), m]);
    }
    for (const [k, l] of groups) {
      const im = new THREE.InstancedMesh(g, material, l.length);
      l.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = shadow;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      add(im, (k + 0.5) * size);
    }
  };
  for (const x of sets) addSet(x.g, x.m, mat.rock);
  // Small stones and dry bushes.
  const stones: Array<[number, THREE.Matrix4]> = [], bushes: Array<[number, THREE.Matrix4]> = [];
  for (let i = 0; i < 3600 * rich; i++) {
    const s = rand() * LENGTH, u = (rand() < 0.5 ? -1 : 1) * (2 + 24 * rand() ** 0.7), p = road.at(s), k = 0.03 + 0.09 * rand() ** 2;
    M.compose(V(p.x - p.tz * u, road.ground(s, u) + k * 0.3, p.z + p.tx * u), Q.setFromEuler(E.set(rand() * 6, rand() * 6, rand() * 6)), S.set(k * 1.4, k, k * 1.2));
    stones.push([s, M.clone()]);
  }
  addSet(boulder(rand, 1), stones, mat.rock, false);
  const blades: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 46; i++) {
    const a = rand() * 6.283, l = 0.35 + rand() * 0.6, lean = 0.25 + rand() * 0.9, g = new THREE.ConeGeometry(0.009 + rand() * 0.008, l, 3, 1, true).translate(0, l / 2, 0).rotateZ(lean).rotateY(a);
    blades.push(g);
  }
  const bush = mergeGeometries(blades);
  for (let i = 0; i < 640 * rich; i++) {
    const s = rand() * LENGTH, sg = rand() < 0.5 ? -1 : 1, w = road.floorWidth(s, sg), u = sg * (11 + (w - 12) * rand()), p = road.at(s), k = 0.7 + rand() * 1.1;
    M.compose(V(p.x - p.tz * u, road.ground(s, u) - 0.03, p.z + p.tx * u), Q.setFromEuler(E.set(0, rand() * 6, 0)), S.set(k, k * (0.7 + rand() * 0.5), k));
    bushes.push([s, M.clone()]);
  }
  addSet(bush, bushes, new THREE.MeshStandardMaterial({ color: new THREE.Color(0.42, 0.24, 0.1), roughness: 1, side: THREE.DoubleSide }));

  // Flag poles by the road, and a gate of scrap metal at the line.
  const rusty = mat.metal(new THREE.Color(0.2, 0.09, 0.05), { wear: 0.9, rough: 0.8, metalness: 0.5, dusty: 0 }), flagG = new THREE.PlaneGeometry(2.5, 1.5, 18, 8).translate(1.25, 0, 0), flags = [cloth(new THREE.Color(0.62, 0.05, 0.02), flagPicture(3), time), cloth(new THREE.Color(0.75, 0.3, 0.05), flagPicture(8), time)];
  for (let i = 0; i < 22; i++) {
    const s = 60 + (i * LENGTH) / 22, sg = i % 2 ? 1 : -1, u = sg * 12.6, p = road.at(s), g = new THREE.Group(), h = 4.4 + rand(), pole = new THREE.Mesh(mergeGeometries([tube(V(0, -0.4, 0), V(0.1, h, 0), 0.05), tube(V(-0.35, 0.05, 0.1), V(0.06, 1.3, 0), 0.035), tube(V(0.2, 0.05, -0.3), V(0.06, 1.3, 0), 0.035)]), rusty), f = new THREE.Mesh(flagG, flags[i % 2]!);
    f.position.set(0.1, h - 0.85, 0);
    pole.castShadow = f.castShadow = true;
    g.add(pole, f);
    g.position.set(p.x - p.tz * u, road.ground(s, u), p.z + p.tx * u);
    g.rotation.y = -0.6 + rand() * 0.5;
    add(g, s);
  }
  const gate: THREE.BufferGeometry[] = [], W = 12.5, top = 8.2;
  for (const sg of [-1, 1]) {
    for (const [dx, dz] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]] as const) gate.push(tube(V(sg * W + dx, -1, dz), V(sg * W + dx * 0.7, top + 0.8, dz * 0.7), 0.11));
    for (let y = 0; y < 8; y++) for (const dz of [-0.55, 0.55]) gate.push(tube(V(sg * W - 0.58, y * 1.05, dz), V(sg * W + 0.58, y * 1.05 + 1.05, dz), 0.05), tube(V(sg * W - 0.58, y * 1.05 + 1.05, dz), V(sg * W + 0.58, y * 1.05 + 1.05, dz), 0.05));
    for (let k = 0; k < 4; k++) gate.push(new THREE.TorusGeometry(0.42, 0.19, 10, 22).rotateX(Math.PI / 2).rotateZ((rand() - 0.5) * 0.15).translate(sg * (W - 1.5), 0.2 + k * 0.37, 0.2 * (rand() - 0.5)));
  }
  for (const dz of [-0.45, 0.45]) for (const y of [top - 0.5, top + 0.5]) gate.push(tube(V(-W, y, dz), V(W, y, dz), 0.1));
  for (let i = 0; i < 20; i++) for (const dz of [-0.45, 0.45]) gate.push(tube(V(-W + i * 1.25, top + (i % 2 ? 0.5 : -0.5), dz), V(-W + (i + 1) * 1.25, top + (i % 2 ? -0.5 : 0.5), dz), 0.05));
  for (let i = 0; i < 26; i++) gate.push(new THREE.ConeGeometry(0.07, 0.7 + rand() * 0.9, 6).rotateZ((rand() - 0.5) * 0.5).translate(-W + i, top + 0.95, 0));
  for (let i = 0; i < 9; i++) gate.push(new THREE.BoxGeometry(1.5 + rand(), 0.9 + rand() * 0.5, 0.05).rotateZ((rand() - 0.5) * 0.16).translate(-W + 2.5 + i * 2.5, top + (rand() - 0.5) * 0.4, 0.55));
  const p0 = road.at(0), G = new THREE.Mesh(mergeGeometries(gate.map((g) => (g.index ? g.toNonIndexed() : g))), rusty);
  G.castShadow = G.receiveShadow = true;
  G.position.set(p0.x, p0.y, p0.z);
  G.rotation.y = Math.atan2(-p0.tx, -p0.tz);
  add(G, 0);
  const finish = G.clone(), at = { x: 0, z: 0 };
  finish.visible = false;
  scene.add(finish);
  return {
    finish,
    follow(s, x, z) {
      distant.position.set(x, 0, z);
      for (const q of placed) {
        const k = Math.round((s - q.s) / LENGTH);
        at.x = q.x + k * road.shift.x;
        at.z = q.z + k * road.shift.z;
        if (q.o.position.x !== at.x || q.o.position.z !== at.z) q.o.position.set(at.x, q.o.position.y, at.z);
      }
    },
  };
}

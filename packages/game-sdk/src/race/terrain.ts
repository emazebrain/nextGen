/** Rock walls, far hills and boulders, and what stands beside the course and comes back with every round. */
import * as THREE from "three";
import { fbm, LENGTH, N, noise, smooth, STEP, type Road } from "./road.ts";

export type Rand = () => number;
/** Adds something that stands by the road, near `s`. */
export type Place = (o: THREE.Object3D, s: number) => void;
const CHUNK = 48;
/** Cuts a long strip (rows × cols) into pieces the camera can skip when they are out of sight. */
export function strips(add: Place, rows: number, cols: number, pos: Float32Array, side: Float32Array, material: THREE.Material, flip: boolean) {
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

const STAIR = 6.5;
/** Ledges: rock steps back a little at each layer. */
const ledge = (h: number, x: number, z: number) => {
  const q = h / STAIR + 0.5 * noise(x * 0.02, 2, z * 0.02), i = Math.floor(q);
  return (i + smooth(0.62, 1, q - i)) * STAIR;
};
/** The wall on one side. `base`: how high its foot is all the way, when it does not follow the ground. */
export function cliffs(add: Place, road: Road, material: THREE.Material, sgn: 1 | -1, base?: number) {
  const cols = 58, rows = N + 1, pos = new Float32Array(rows * cols * 3), side = new Float32Array(rows * cols * 3);
  for (let r = 0; r < rows; r++) {
    const s = r * STEP, p = road.at(s), w = road.floorWidth(s, sgn), gx = p.x - p.tz * sgn * w, gz = p.z + p.tx * sgn * w;
    const gap = smooth(-0.06, -0.3, noise(gx * 0.0062, sgn * 3, gz * 0.0062));
    const H = (30 + 34 * (0.5 + noise(gx * 0.009, sgn * 7, gz * 0.009)) + 8 * noise(gx * 0.05, 4, gz * 0.05)) * (1 - 0.86 * gap);
    const foot = base ?? road.ground(s, sgn * (w + 2)) - 2.2, talus = Math.min(8, H * 0.24) * (0.7 + 0.9 * (0.5 + noise(gx * 0.035, 12, gz * 0.035)));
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

export function mesa(rand: Rand, R: number, H: number) {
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

/** A straight rod. */
export const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number, n = 8): THREE.BufferGeometry => {
  const d = new THREE.Vector3().subVectors(b, a), g = new THREE.CylinderGeometry(r, r, d.length(), n);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
};


export interface World {
  /** Brings every stretch to the round of the course that the player is on. */
  follow: (s: number, x: number, z: number) => void;
  /** The gate again, for the finish. */
  finish: THREE.Object3D;
}
/** Keeps what stands beside the course. */
export function courseside(scene: THREE.Scene, road: Road) {
  const placed: Array<{ o: THREE.Object3D; s: number; x: number; z: number }> = [], at = { x: 0, z: 0 };
  const add: Place = (o, s) => {
    placed.push({ o, s, x: o.position.x, z: o.position.z });
    scene.add(o);
  };
  return {
    add,
    /** Many of the same, grouped by stretch of road, so what is behind you costs nothing. */
    addSet(g: THREE.BufferGeometry, list: Array<[number, THREE.Matrix4]>, material: THREE.Material, shadow = true) {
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
    },
    follow(s: number) {
      for (const q of placed) {
        const k = Math.round((s - q.s) / LENGTH);
        at.x = q.x + k * road.shift.x;
        at.z = q.z + k * road.shift.z;
        if (q.o.position.x !== at.x || q.o.position.z !== at.z) q.o.position.set(at.x, q.o.position.y, at.z);
      }
    },
  };
}

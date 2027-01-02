/** What drifts into the way, and the sea animals beside the channel. */
import * as THREE from "three";
import { limb, skin, solid, type Creature } from "@emb/game-sdk/race/creature";
import { join } from "@emb/game-sdk/race/solids";
import { boulder } from "@emb/game-sdk/race/terrain";
import type { AnimalKind, ObstacleKind } from "../cast.ts";
import type { Materials } from "./surfaces.ts";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** One of each kind, about one metre in radius, ready to be drawn again and again. */
export function buildObstacles(mat: Materials, rand: () => number): Record<ObstacleKind, () => THREE.Object3D> {
  const ball = (r: number, from: number, to: number) => new THREE.SphereGeometry(r, 30, 10, 0, 7, from, to - from);
  const ice = boulder(rand, 4).scale(1.2, 1.5, 1.1);
  const white = mat.gloss(new THREE.Color(0.8, 0.88, 0.92), 0.4), violet = mat.gloss(new THREE.Color(0.2, 0.035, 0.5), 0.4), steel = mat.plain(new THREE.Color(0.5, 0.6, 0.66), 0.35, 0.8);
  const buoy = { white: join([ball(1, 0.9, 1.6)]), violet: join([ball(1, 0, 0.9), ball(1, 1.6, Math.PI), new THREE.CylinderGeometry(0.16, 0.34, 0.75, 18).translate(0, 1.25, 0)]), steel: join([new THREE.TorusGeometry(1.03, 0.07, 8, 36).rotateX(Math.PI / 2).translate(0, -0.03, 0), new THREE.TorusGeometry(0.2, 0.05, 8, 20).translate(0, 1.78, 0)]) };
  const bark: THREE.BufferGeometry[] = [limb(V(-1.2, 0, 0), V(1.15, 0.05, 0), 0.78, 0.66), limb(V(0.35, 0.2, 0), V(1.0, 1.55, 0.25), 0.22, 0.09), limb(V(-0.5, 0.2, 0.1), V(-0.95, 1.4, -0.2), 0.19, 0.07), limb(V(0.1, 0.1, 0.2), V(0.3, 0.45, 0.75), 0.11, 0.05)], core = mat.plain(new THREE.Color(0.66, 0.71, 0.72), 0.9);
  const ends = join([new THREE.CircleGeometry(0.44, 20).rotateY(-Math.PI / 2).translate(-1.9, 0, 0), new THREE.CircleGeometry(0.36, 20).rotateY(Math.PI / 2).translate(1.77, 0.05, 0)]), log = join(bark), lp = log.getAttribute("position");
  // Not quite round, and a little bent.
  for (let i = 0; i < lp.count; i++) {
    const x = lp.getX(i), y = lp.getY(i), z = lp.getZ(i), k = 1 + 0.1 * Math.sin(Math.atan2(z, y) * 5 + x * 0.8) + 0.05 * Math.sin(x * 4 + 1);
    lp.setXYZ(i, x, y * k + 0.07 * Math.sin(x * 1.4), z * k);
  }
  log.computeVertexNormals();
  return {
    ice: () => solid(ice, mat.ice),
    buoy: () => new THREE.Group().add(solid(buoy.white, white), solid(buoy.violet, violet), solid(buoy.steel, steel)),
    log: () => new THREE.Group().add(solid(log, mat.wood), solid(ends, core)),
  };
}

function dolphin(): Creature {
  const group = new THREE.Group(), back = skin(0.27, 0.42, 0.53), belly = skin(0.85, 0.93, 0.97), dark = skin(0.03, 0.06, 0.09), tail = new THREE.Group(), fluke = new THREE.Group();
  (back as THREE.MeshStandardMaterial).roughness = 0.25;
  const fin = (pts: Array<[number, number]>, d = 0.05) => new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth: d, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2 }).translate(0, 0, -d / 2);
  group.add(
    solid(join([limb(V(0, 0.02, -0.75), V(0, 0.06, 0.05), 0.27, 0.34), limb(V(0, 0.06, 0.05), V(0, 0.03, 0.75), 0.34, 0.24), limb(V(0, 0, -0.95), V(0, -0.03, -1.32), 0.17, 0.06), fin([[-0.2, 0.3], [0.1, 0.34], [0.34, 0.78], [0.3, 0.3]]).rotateY(-Math.PI / 2)]), back),
    solid(join([limb(V(0, -0.1, -0.8), V(0, -0.11, 0.4), 0.2, 0.26), limb(V(0, -0.06, -1.0), V(0, -0.07, -1.28), 0.1, 0.045)]), belly),
    solid(join([-1, 1].map((k) => new THREE.SphereGeometry(0.035, 8, 6).translate(k * 0.22, 0.05, -0.86))), dark),
    solid(join([-1, 1].map((k) => fin([[0, 0], [0.5, -0.12], [0.56, -0.24], [0.02, -0.26]], 0.04).rotateX(Math.PI / 2).scale(k, 1, 1).translate(k * 0.24, -0.14, -0.35))), back),
  );
  (group.children[3] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material = Object.assign(back.clone(), { side: THREE.DoubleSide });
  tail.position.set(0, 0.03, 0.75);
  tail.add(solid(limb(V(0, 0, 0), V(0, 0.02, 0.72), 0.235, 0.08), back), fluke);
  fluke.position.z = 0.74;
  fluke.add(solid(new THREE.ExtrudeGeometry(new THREE.Shape([[0, -0.08], [0.5, 0.2], [0.55, 0.36], [0, 0.14], [-0.55, 0.36], [-0.5, 0.2]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 0.04, bevelEnabled: false }).rotateX(Math.PI / 2), back));
  group.add(tail);
  group.scale.setScalar(3.3);
  return {
    group,
    run(t) {
      tail.rotation.x = 0.28 * Math.sin(t * 7);
      fluke.rotation.x = 0.35 * Math.sin(t * 7 - 1);
    },
  };
}
function turtle(): Creature {
  const group = new THREE.Group(), shell = skin(0.03, 0.3, 0.3), plate = skin(0.2, 0.68, 0.64), hide = skin(0.55, 0.78, 0.74), dark = skin(0.02, 0.05, 0.06);
  shell.roughness = plate.roughness = 0.35;
  const dome = new THREE.SphereGeometry(1, 30, 14, 0, 7, 0, 1.75).scale(0.82, 0.46, 1), plates: THREE.BufferGeometry[] = [];
  const on = (x: number, z: number, r: number) => plates.push(new THREE.SphereGeometry(r, 6, 4).scale(1, 0.28, 1).translate(x * 0.82, 0.455 * Math.sqrt(Math.max(0, 1 - x * x - z * z)), z));
  for (const z of [-0.6, -0.2, 0.2, 0.58]) on(0, z, 0.2);
  for (const k of [-1, 1]) for (const z of [-0.45, 0, 0.42]) on(k * 0.5, z, 0.22);
  group.add(solid(dome, shell), solid(join(plates), plate), solid(join([new THREE.SphereGeometry(0.9, 20, 8).scale(0.78, 0.16, 1), limb(V(0, 0.02, -0.9), V(0, 0.22, -1.28), 0.17, 0.15), new THREE.SphereGeometry(0.2, 14, 10).scale(0.9, 0.85, 1.25).translate(0, 0.28, -1.4)]), hide), solid(join([-1, 1].map((k) => new THREE.SphereGeometry(0.045, 8, 6).translate(k * 0.16, 0.34, -1.48))), dark));
  const limbs = ([[-1, -0.55, 1.15], [1, -0.55, 1.15], [-1, 0.72, 0.5], [1, 0.72, 0.5]] as const).map(([k, z, l]) => {
    const a = new THREE.Group();
    a.position.set(k * 0.62, 0.02, z);
    a.add(solid(new THREE.SphereGeometry(1, 14, 8).scale(l * 0.55, 0.05, 0.2).rotateY(-k * 0.55).translate(k * l * 0.45, 0, l * 0.25), hide));
    group.add(a);
    return { a, k, l };
  });
  group.scale.setScalar(2.9);
  return {
    group,
    run(t) {
      for (const { a, k, l } of limbs) a.rotation.z = k * (0.15 + 0.5 * l * Math.sin(t * 5 + (l < 1 ? 2 : 0)));
    },
  };
}
function gull(): Creature {
  const group = new THREE.Group(), white = skin(0.86, 0.92, 0.95), grey = skin(0.62, 0.73, 0.8), black = skin(0.03, 0.04, 0.05), beak = skin(0.45, 0.55, 0.55);
  for (const m of [white, grey, black]) m.side = THREE.DoubleSide;
  group.add(solid(join([limb(V(0, 0, -0.35), V(0, 0.02, 0.3), 0.17, 0.12), limb(V(0, 0.05, -0.42), V(0, 0.1, -0.62), 0.12, 0.115), new THREE.ConeGeometry(0.2, 0.5, 8).scale(1, 1, 0.25).rotateX(-Math.PI / 2).translate(0, 0.02, 0.58)]), white), solid(new THREE.ConeGeometry(0.045, 0.22, 8).rotateX(-Math.PI / 2).translate(0, 0.08, -0.82), beak), solid(join([-1, 1].map((k) => new THREE.SphereGeometry(0.022, 6, 5).translate(k * 0.095, 0.14, -0.66))), black));
  const flat = (pts: number[][], k: number) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x! * k, y!)))).rotateX(Math.PI / 2);
  const wings = [-1, 1].map((k) => {
    const arm = new THREE.Group(), tip = new THREE.Group();
    arm.add(solid(flat([[0, -0.26], [0.62, -0.38], [0.72, 0.02], [0, 0.2]], k), grey), tip);
    tip.position.x = k * 0.66;
    tip.add(solid(flat([[0, -0.37], [0.55, -0.24], [0.52, 0], [0, 0.03]], k), grey), solid(flat([[0.53, -0.245], [0.95, 0.02], [0.5, 0]], k), black));
    arm.position.set(k * 0.08, 0.08, -0.05);
    group.add(arm);
    return { arm, tip, k };
  });
  group.scale.setScalar(4);
  return {
    group,
    run(t) {
      const a = t * 1.5 * Math.PI * 2;
      for (const w of wings) {
        w.arm.rotation.z = w.k * (0.14 + 0.5 * Math.sin(a));
        w.tip.rotation.z = w.k * (-0.12 + 0.4 * Math.sin(a - 0.9));
      }
    },
  };
}
export const buildAnimals = (): Record<AnimalKind, Creature> => ({ dolphin: dolphin(), turtle: turtle(), gull: gull() });

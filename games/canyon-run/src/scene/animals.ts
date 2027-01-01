/** The animals beside the road, built from simple shapes and larger than life, so that they are seen. Forward is -z. */
import * as THREE from "three";
import type { AnimalKind } from "../engine.ts";
import { join } from "./car.ts";

export interface Creature {
  group: THREE.Group;
  /** Moves legs, tail or wings. `t`: seconds. */
  run: (t: number) => void;
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A limb that gets thinner from `a` to `b`. */
function limb(a: THREE.Vector3, b: THREE.Vector3, r1: number, r2: number): THREE.BufferGeometry {
  const d = b.clone().sub(a), turn = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.clone().normalize());
  return join([new THREE.CylinderGeometry(r2, r1, d.length(), 10).applyQuaternion(turn).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), new THREE.SphereGeometry(r1, 10, 8).translate(a.x, a.y, a.z), new THREE.SphereGeometry(r2, 10, 8).translate(b.x, b.y, b.z)]);
}
const skin = (r: number, g: number, b: number) => new THREE.MeshStandardMaterial({ color: new THREE.Color(r, g, b), roughness: 1 });
const solid = (g: THREE.BufferGeometry, m: THREE.Material) => {
  const x = new THREE.Mesh(g, m);
  x.castShadow = true;
  return x;
};

interface Shape {
  size: number;
  coat: THREE.Material;
  pale: THREE.Material;
  dark: THREE.Material;
  body: [chest: number, hip: number, length: number];
  leg: number;
  neck: [up: number, forward: number, thick: number];
  head: [length: number, thick: number];
  ears: number;
  tail: [length: number, thick: number, drop: number];
  /** Gallops a second. */
  pace: number;
  horse?: boolean;
}
function fourLegs(s: Shape): Creature {
  const group = new THREE.Group(), body = new THREE.Group(), [chest, hip, long] = s.body, h = s.leg, front = -long / 2, back = long / 2;
  const coat = [limb(V(0, 0, front), V(0, 0, 0), chest, chest * 0.86), limb(V(0, 0, 0), V(0, 0.02, back), chest * 0.84, hip)], pale: THREE.BufferGeometry[] = [], dark: THREE.BufferGeometry[] = [];
  const top = V(0, s.neck[0], front - s.neck[1]), nose = V(0, top.y - s.head[0] * (s.horse ? 0.62 : 0.28), top.z - s.head[0] * (s.horse ? 0.72 : 0.95));
  coat.push(limb(V(0, chest * 0.35, front), top, s.neck[2] * 1.35, s.neck[2]), limb(top, nose, s.head[1], s.head[1] * (s.horse ? 0.62 : 0.34)));
  for (const k of [-1, 1]) coat.push(new THREE.ConeGeometry(s.ears * 0.36, s.ears, 6).rotateZ(-k * 0.16).translate(k * s.head[1] * 0.62, top.y + s.head[1] * 0.8 + s.ears * 0.4, top.z));
  dark.push(new THREE.SphereGeometry(s.head[1] * (s.horse ? 0.5 : 0.32), 8, 6).translate(nose.x, nose.y, nose.z));
  if (s.horse) for (let i = 0; i < 7; i++) dark.push(new THREE.SphereGeometry(0.11, 7, 6).scale(0.5, 1.5, 1).translate(0, chest * 0.5 + (top.y - chest * 0.3) * (i / 6), front + 0.14 - (s.neck[1] - 0.05) * (i / 6)));
  else pale.push(limb(V(0, -chest * 0.35, front), V(0, -chest * 0.3, back * 0.4), chest * 0.74, chest * 0.6), limb(top.clone().add(V(0, -s.head[1] * 0.4, -s.head[0] * 0.3)), nose.clone().add(V(0, -0.02, 0.03)), s.head[1] * 0.62, s.head[1] * 0.3));
  body.add(solid(join(coat), s.coat), solid(join(dark), s.dark));
  if (pale.length) body.add(solid(join(pale), s.pale));
  const tail = new THREE.Group();
  tail.position.set(0, hip * 0.5, back + hip * 0.5);
  tail.add(solid(join([limb(V(0, 0, 0), V(0, -s.tail[2] * 0.5, s.tail[0] * 0.5), s.tail[1] * 0.6, s.tail[1]), limb(V(0, -s.tail[2] * 0.5, s.tail[0] * 0.5), V(0, -s.tail[2], s.tail[0]), s.tail[1], s.tail[1] * 0.35)]), s.horse ? s.dark : s.coat));
  body.add(tail);
  const legs = ([[-1, front, 0], [1, front, 0.5], [-1, back, 2.9], [1, back, 3.4]] as const).map(([k, z, ph]) => {
    const hind = z > 0, hipAt = new THREE.Group(), knee = new THREE.Group(), r = s.neck[2] * (hind ? 0.72 : 0.58), half = h * 0.52;
    hipAt.position.set(k * chest * 0.55, -chest * 0.2, z);
    hipAt.add(solid(limb(V(0, 0, 0), V(0, -half, 0), r, r * 0.55), s.coat), knee);
    knee.position.y = -half;
    knee.add(solid(limb(V(0, 0, 0), V(0, -half, 0), r * 0.5, r * 0.36), s.dark));
    body.add(hipAt);
    return { hipAt, knee, ph, hind };
  });
  group.add(body);
  group.scale.setScalar(s.size);
  return {
    group,
    run(t) {
      const a = t * s.pace * Math.PI * 2;
      body.position.y = h + chest * 0.2 + 0.09 * h * Math.sin(a + 0.8);
      body.rotation.x = 0.075 * Math.sin(a);
      tail.rotation.x = 0.18 * Math.sin(a + 1.5);
      for (const l of legs) {
        l.hipAt.rotation.x = 0.82 * Math.sin(a + l.ph) + (l.hind ? -0.1 : 0.1);
        l.knee.rotation.x = (l.hind ? 0.5 : -0.65) * (1 + Math.cos(a + l.ph)) * 0.75;
      }
    },
  };
}
function vulture(): Creature {
  const group = new THREE.Group(), black = skin(0.07, 0.04, 0.03), grey = skin(0.5, 0.36, 0.26), bare = skin(0.72, 0.18, 0.08);
  black.side = grey.side = THREE.DoubleSide;
  group.add(solid(join([limb(V(0, 0, -0.35), V(0, 0, 0.4), 0.2, 0.13), limb(V(0, 0, 0.4), V(0, 0, 0.85), 0.13, 0.2)]), black), solid(limb(V(0, 0.02, -0.4), V(0, 0.05, -0.72), 0.09, 0.07), bare));
  const wings = [-1, 1].map((k) => {
    const arm = new THREE.Group(), inner = new THREE.Shape([[0, -0.3], [0.95, -0.42], [1, 0.28], [0, 0.38]].map(([x, y]) => new THREE.Vector2(x! * k, y))), tip = new THREE.Group();
    const edge: number[][] = [[0, -0.42]];
    for (let i = 0; i < 6; i++) edge.push([0.62 + 0.5 * Math.sin(0.5 + i * 0.36), -0.44 + i * 0.16], [0.6, -0.36 + i * 0.15]);
    edge.push([0, 0.28]);
    const outer = new THREE.Shape(edge.map(([x, y]) => new THREE.Vector2(x! * k, y)));
    arm.add(solid(new THREE.ShapeGeometry(inner).rotateX(Math.PI / 2), black), tip);
    tip.position.x = k;
    tip.add(solid(new THREE.ShapeGeometry(outer).rotateX(Math.PI / 2), grey));
    arm.position.set(k * 0.12, 0.1, -0.1);
    group.add(arm);
    return { arm, tip, k };
  });
  group.scale.setScalar(2);
  return {
    group,
    run(t) {
      const a = t * 1.15 * Math.PI * 2;
      for (const w of wings) {
        w.arm.rotation.z = w.k * (0.1 + 0.5 * Math.sin(a));
        w.tip.rotation.z = w.k * (0.1 + 0.42 * Math.sin(a - 0.9));
      }
    },
  };
}
/** Above the ground, in metres: only the vulture flies. */
export const FLIES_AT: Record<AnimalKind, number> = { coyote: 0, fox: 0, horse: 0, vulture: 4.6 };
export function buildAnimals(): Record<AnimalKind, Creature> {
  const night = skin(0.05, 0.03, 0.025), cream = skin(0.85, 0.66, 0.45);
  return {
    coyote: fourLegs({ size: 2.9, coat: skin(0.4, 0.29, 0.19), pale: cream, dark: night, body: [0.16, 0.13, 0.62], leg: 0.46, neck: [0.28, 0.2, 0.085], head: [0.27, 0.085], ears: 0.14, tail: [0.42, 0.07, 0.16], pace: 2.4 }),
    fox: fourLegs({ size: 3.6, coat: skin(0.75, 0.2, 0.03), pale: cream, dark: night, body: [0.115, 0.1, 0.46], leg: 0.3, neck: [0.2, 0.15, 0.065], head: [0.22, 0.075], ears: 0.13, tail: [0.5, 0.095, 0.05], pace: 2.7 }),
    horse: fourLegs({ size: 1.75, coat: skin(0.2, 0.065, 0.025), pale: cream, dark: night, body: [0.34, 0.31, 1.15], leg: 0.92, neck: [0.82, 0.52, 0.17], head: [0.58, 0.14], ears: 0.16, tail: [0.62, 0.1, 0.32], pace: 1.9, horse: true }),
    vulture: vulture(),
  };
}

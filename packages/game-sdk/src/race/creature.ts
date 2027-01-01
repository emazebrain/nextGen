/** Animals built from simple shapes. Forward is -z. */
import * as THREE from "three";
import { join } from "./solids.ts";

export interface Creature {
  group: THREE.Group;
  /** Moves legs, tail or wings. `t`: seconds. */
  run: (t: number) => void;
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A limb that gets thinner from `a` to `b`. */
export function limb(a: THREE.Vector3, b: THREE.Vector3, r1: number, r2: number): THREE.BufferGeometry {
  const d = b.clone().sub(a), turn = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.clone().normalize());
  return join([new THREE.CylinderGeometry(r2, r1, d.length(), 10).applyQuaternion(turn).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), new THREE.SphereGeometry(r1, 10, 8).translate(a.x, a.y, a.z), new THREE.SphereGeometry(r2, 10, 8).translate(b.x, b.y, b.z)]);
}
export const skin = (r: number, g: number, b: number) => new THREE.MeshStandardMaterial({ color: new THREE.Color(r, g, b), roughness: 1 });
export const solid = (g: THREE.BufferGeometry, m: THREE.Material) => {
  const x = new THREE.Mesh(g, m);
  x.castShadow = true;
  return x;
};


/** The things that roll into the way. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { boulder } from "@emb/game-sdk/race/terrain";
import type { ObstacleKind } from "../cast.ts";
import { wheel } from "./car.ts";
import type { Materials } from "./surfaces.ts";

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

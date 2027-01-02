/** Simple shapes that vehicles, signs and animals are built from in code. Forward is -z. */
import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

export type P3 = [number, number, number];
export type P2 = [number, number];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** A skin over cross-sections. Each station is [z, points of the right half from the bottom to the top]. */
export function loft(stations: Array<[number, P2[]]>, crease = 0.5): THREE.BufferGeometry {
  const ring = stations.map(([z, half]) => [...half.map(([x, y]) => V(x, y, z)), ...[...half].reverse().map(([x, y]) => V(-x, y, z))]), n = ring[0]!.length, p: number[] = [], tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => p.push(...a.toArray(), ...b.toArray(), ...c.toArray());
  for (let i = 0; i < ring.length - 1; i++) for (let k = 0; k < n; k++) {
    const a = ring[i]![k]!, b = ring[i]![(k + 1) % n]!, c = ring[i + 1]![k]!, d = ring[i + 1]![(k + 1) % n]!;
    tri(a, c, b); tri(b, c, d);
  }
  for (const [r, f] of [[ring[0]!, 0], [ring.at(-1)!, 1]] as const) for (let k = 1; k < n - 1; k++) f ? tri(r[0]!, r[k + 1]!, r[k]!) : tri(r[0]!, r[k]!, r[k + 1]!);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  // Stations run front (-z) to back, so turn the skin the right way out.
  const q = g.getAttribute("position");
  for (let i = 0; i < q.count; i += 3) { const a = V().fromBufferAttribute(q, i + 1), b = V().fromBufferAttribute(q, i + 2); q.setXYZ(i + 1, b.x, b.y, b.z); q.setXYZ(i + 2, a.x, a.y, a.z); }
  g.computeVertexNormals();
  return toCreasedNormals(g, crease);
}
/** One shape from many, with positions and normals only. */
export const join = (list: THREE.BufferGeometry[]) => mergeGeometries(list.map((g) => { const x = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(x.attributes)) if (k !== "position" && k !== "normal") x.deleteAttribute(k); return x; }));
/** A bent pipe through the points. */
export const tube = (pts: P3[], r: number, n = 8): THREE.BufferGeometry => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => V(...p)), false, "catmullrom", 0.15), pts.length * 6, r, n);
export const box = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
export const cyl = (r1: number, r2: number, h: number, n: number, x: number, y: number, z: number, rx = 0, rz = 0): THREE.BufferGeometry => new THREE.CylinderGeometry(r1, r2, h, n).rotateX(rx).rotateZ(rz).translate(x, y, z);


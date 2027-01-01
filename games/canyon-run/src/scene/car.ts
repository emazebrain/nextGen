/** A desert racer built from simple shapes, drawn in code: our own design, standing in until a bought model replaces it. Forward is -z. */
import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { cloth, type Materials } from "./surfaces.js";
import { flagPicture } from "./world.js";

type P3 = [number, number, number];
type P2 = [number, number];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** A skin over cross-sections. Each station is [z, points of the right half from the bottom to the top]. */
function loft(stations: Array<[number, P2[]]>, crease = 0.5): THREE.BufferGeometry {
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
export const join = (list: THREE.BufferGeometry[]) => mergeGeometries(list.map((g) => { const x = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(x.attributes)) if (k !== "position" && k !== "normal") x.deleteAttribute(k); return x; }));
const tube = (pts: P3[], r: number, n = 8): THREE.BufferGeometry => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => V(...p)), false, "catmullrom", 0.15), pts.length * 6, r, n);
const box = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
const cyl = (r1: number, r2: number, h: number, n: number, x: number, y: number, z: number, rx = 0, rz = 0): THREE.BufferGeometry => new THREE.CylinderGeometry(r1, r2, h, n).rotateX(rx).rotateZ(rz).translate(x, y, z);

export function wheel(r: number, w: number, mats: { rubber: THREE.Material; rim: THREE.Material }): THREE.Group {
  const prof = [[r * 0.58, -w / 2], [r * 0.9, -w / 2], [r * 0.985, -w * 0.4], [r, -w * 0.25], [r, w * 0.25], [r * 0.985, w * 0.4], [r * 0.9, w / 2], [r * 0.58, w / 2]].map(([x, y]) => new THREE.Vector2(x, y));
  const tyre: THREE.BufferGeometry[] = [new THREE.LatheGeometry(prof, 40).rotateZ(Math.PI / 2)];
  for (let i = 0; i < 24; i++) for (const k of [-1, 1]) {
    const a = ((i + (k > 0 ? 0.5 : 0)) / 24) * Math.PI * 2;
    tyre.push(new THREE.BoxGeometry(w * 0.46, 0.055, 0.062).rotateY(k * 0.42).translate(k * w * 0.27, r + 0.012, 0).rotateX(a), new THREE.BoxGeometry(0.03, 0.12, 0.05).translate(k * w * 0.5, r * 0.9, 0).rotateX(a));
  }
  const rim: THREE.BufferGeometry[] = [new THREE.LatheGeometry([[r * 0.18, -w * 0.18], [r * 0.5, -w * 0.3], [r * 0.58, -w * 0.5], [r * 0.62, -w * 0.5]].map(([x, y]) => new THREE.Vector2(x, y)), 32).rotateZ(Math.PI / 2), new THREE.LatheGeometry([[r * 0.18, w * 0.18], [r * 0.5, w * 0.3], [r * 0.58, w * 0.5], [r * 0.62, w * 0.5]].map(([x, y]) => new THREE.Vector2(x, y)), 32).rotateZ(Math.PI / 2), cyl(r * 0.2, r * 0.2, w * 0.7, 16, 0, 0, 0, 0, Math.PI / 2)];
  for (const k of [-1, 1]) for (let i = 0; i < 8; i++) rim.push(new THREE.BoxGeometry(0.05, r * 0.42, 0.06).translate(k * w * 0.3, r * 0.36, 0).rotateX((i / 8) * 6.283));
  const g = new THREE.Group();
  for (const [a, m] of [[join(tyre), mats.rubber], [join(rim), mats.rim]] as const) { const x = new THREE.Mesh(a, m); x.castShadow = x.receiveShadow = true; g.add(x); }
  return g;
}

export type CarParts = ReturnType<typeof buildCar>;
export function buildCar(mat: Materials, time: { value: number }, paint: THREE.Color, flagColor: THREE.Color | null, seed: number) {
  const skin = mat.metal(paint, { wear: 0.5, rough: 0.36, metalness: 0.35 }), dark = mat.metal(new THREE.Color(0.035, 0.028, 0.024), { wear: 0.25, rough: 0.6, metalness: 0.5 }), chrome = mat.metal(new THREE.Color(0.72, 0.66, 0.58), { wear: 0.28, rough: 0.2, metalness: 1, dusty: 0.6 }), glass = new THREE.MeshStandardMaterial({ color: 0x0a0705, roughness: 0.16, metalness: 0.2 });
  const rubber = mat.metal(new THREE.Color(0.022, 0.018, 0.016), { wear: 0, rough: 0.95, metalness: 0, dusty: 0.38 }), lamp = new THREE.MeshStandardMaterial({ color: 0x300300, emissive: new THREE.Color(1, 0.035, 0.01), emissiveIntensity: 1.3, roughness: 0.3 });
  const half = (w: number, lo: number, hi: number, tuck = 0.86): P2[] => [[w * 0.72, lo], [w * tuck + 0.05, lo + 0.07], [w, lo + (hi - lo) * 0.42], [w * 0.985, lo + (hi - lo) * 0.72], [w * 0.9, hi - 0.045], [w * 0.8, hi]];
  const body = loft([[-2.34, half(0.66, 0.66, 0.86)], [-2.2, half(0.8, 0.58, 0.93)], [-1.5, half(0.88, 0.52, 1.03)], [-0.8, half(0.87, 0.5, 1.08)], [0.4, half(0.88, 0.5, 1.12)], [1.1, half(0.95, 0.52, 1.17)], [1.85, half(0.95, 0.6, 1.15)], [2.13, half(0.9, 0.72, 1.1)]], 0.45);
  const cab = (w1: number, w2: number, lo: number, hi: number): P2[] => [[w1, lo], [w1 * 0.99, lo + (hi - lo) * 0.3], [w2 * 1.05, hi - 0.07], [w2 * 0.86, hi]];
  const cabin = loft([[-0.86, cab(0.72, 0.7, 1.03, 1.1)], [-0.2, cab(0.75, 0.6, 1.05, 1.56)], [0.62, cab(0.76, 0.61, 1.08, 1.6)], [1.1, cab(0.76, 0.62, 1.1, 1.47)], [1.78, cab(0.72, 0.66, 1.1, 1.17)]], 0.4);
  const painted: THREE.BufferGeometry[] = [body], darks: THREE.BufferGeometry[] = [], shiny: THREE.BufferGeometry[] = [];
  // Roof, pillars and the slatted back window.
  painted.push(loft([[-0.22, [[0.5, 1.545], [0.6, 1.55], [0.58, 1.6], [0.46, 1.625]]], [0.2, [[0.5, 1.58], [0.63, 1.58], [0.61, 1.635], [0.46, 1.665]]], [0.7, [[0.5, 1.575], [0.63, 1.575], [0.61, 1.63], [0.46, 1.655]]]], 0.4));
  for (const s of [-1, 1]) painted.push(tube([[s * 0.61, 1.6, 0.66], [s * 0.66, 1.46, 1.12], [s * 0.74, 1.14, 1.84]], 0.062), tube([[s * 0.59, 1.58, -0.2], [s * 0.7, 1.08, -0.88]], 0.04), tube([[s * 0.66, 1.58, 0.42], [s * 0.78, 1.1, 0.5]], 0.05));
  for (let i = 0; i < 8; i++) { const k = i / 7, z = 0.78 + k * 0.94, y = 1.605 - 0.05 * k - 0.4 * k ** 1.25; darks.push(box(1.16 + 0.14 * k, 0.018, 0.15, 0, y + 0.03, z, 0.05)); }
  // Flared arches, bolted on.
  for (const s of [-1, 1]) for (const [z, r, w, y] of [[1.28, 0.6, 0.44, 0.56], [-1.42, 0.55, 0.36, 0.53]] as const) {
    const arch: P2[] = []; for (let i = 0; i <= 14; i++) { const a = -0.12 + (i / 14) * (Math.PI + 0.24); arch.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const g = new THREE.BufferGeometry(), p: number[] = [], x0 = s * 0.78, x1 = s * (0.8 + w); const add = (a: P3, b: P3, c: P3, d: P3) => (s > 0 ? p.push(...a, ...c, ...b, ...b, ...c, ...d) : p.push(...a, ...b, ...c, ...b, ...d, ...c));
    for (let i = 0; i < 14; i++) { const [z1, y1] = arch[i]!, [z2, y2] = arch[i + 1]!, o = (zz: number, yy: number, xx: number, k = 1): P3 => [xx, y + yy * k, z + zz * k]; add(o(z1, y1, x0, 1.07), o(z2, y2, x0, 1.07), o(z1, y1, x1), o(z2, y2, x1)); add(o(z1, y1, x1), o(z2, y2, x1), o(z1, y1, x1 + s * 0.015, 0.93), o(z2, y2, x1 + s * 0.015, 0.93)); add(o(z1, y1, x1 + s * 0.015, 0.93), o(z2, y2, x1 + s * 0.015, 0.93), o(z1, y1, x0, 0.95), o(z2, y2, x0, 0.95)); }
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); painted.push(toCreasedNormals(g, 0.7));
    for (let i = 0; i < 7; i++) { const a = 0.25 + i * 0.44; shiny.push(new THREE.SphereGeometry(0.02, 6, 5).translate(s * (0.74 + w), y + Math.sin(a) * r * 1.01, z + Math.cos(a) * r * 1.01)); }
  }
  // Tail: dark panel, bumper, pipes. Bonnet: scoop and side pipes.
  darks.push(box(1.42, 0.2, 0.05, 0, 0.935, 2.1, 0.12), box(1.1, 0.3, 3.4, 0, 0.5, 0), box(1.3, 0.05, 0.34, 0, 1.2, 1.98, -0.1), cyl(0.09, 0.09, 1.9, 10, 0, 0.48, 1.28, 0, Math.PI / 2), cyl(0.2, 0.2, 0.26, 14, 0, 0.48, 1.28, 0, Math.PI / 2), cyl(0.07, 0.07, 1.8, 10, 0, 0.46, -1.42, 0, Math.PI / 2));
  painted.push(box(1.5, 0.035, 0.24, 0, 1.3, 2.06, -0.22), box(0.04, 0.16, 0.16, 0.58, 1.22, 2.03), box(0.04, 0.16, 0.16, -0.58, 1.22, 2.03));
  shiny.push(tube([[-0.98, 0.72, 1.98], [-0.9, 0.68, 2.24], [0, 0.66, 2.3], [0.9, 0.68, 2.24], [0.98, 0.72, 1.98]], 0.062, 10), tube([[-0.9, 0.56, 2.18], [0, 0.53, 2.25], [0.9, 0.56, 2.18]], 0.036, 8), tube([[-0.8, 0.7, -2.3], [0, 0.66, -2.46], [0.8, 0.7, -2.3]], 0.06, 10));
  for (let i = 0; i < 4; i++) { const x = -0.33 + i * 0.22; shiny.push(new THREE.LatheGeometry([[0.07, 0], [0.082, 0.02], [0.082, 0.42], [0.06, 0.42], [0.06, 0.06]].map(([a, b]) => new THREE.Vector2(a, b)), 16).rotateX(-Math.PI / 2).translate(x, 0.43, 2.42)); darks.push(cyl(0.06, 0.06, 0.02, 12, x, 0.43, 2.3, Math.PI / 2)); }
  darks.push(box(0.44, 0.2, 0.42, 0, 1.17, -1.05), box(0.36, 0.13, 0.02, 0, 1.3, -1.28));
  shiny.push(box(0.5, 0.17, 0.4, 0, 1.32, -1.04), cyl(0.1, 0.1, 0.44, 14, 0, 1.2, -0.8, Math.PI / 2));
  for (const s of [-1, 1]) { for (let i = 0; i < 4; i++) shiny.push(tube([[s * 0.5, 1.02, -1.3 + i * 0.16], [s * 0.86, 1.06, -1.28 + i * 0.16], [s * 0.96, 0.8, -1.1 + i * 0.15]], 0.032, 6)); shiny.push(tube([[s * 0.97, 0.8, -1.05], [s * 1.0, 0.56, -0.6], [s * 1.0, 0.54, 0.55]], 0.06, 8)); }
  // Roof rack with a rolled load and cans, and spikes along the sills.
  for (const s of [-1, 1]) { darks.push(tube([[s * 0.52, 1.63, -0.1], [s * 0.52, 1.76, -0.08], [s * 0.52, 1.76, 0.62], [s * 0.52, 1.63, 0.64]], 0.018, 6)); painted.push(box(0.16, 0.34, 0.42, s * 0.95, 0.83, 0.05), box(0.05, 0.08, 0.1, s * 0.95, 1.03, -0.04)); }
  for (let i = 0; i < 4; i++) darks.push(tube([[-0.52, 1.76, -0.05 + i * 0.22], [0.52, 1.76, -0.05 + i * 0.22]], 0.014, 5));
  for (let i = 0; i < 9; i++) { const x = -0.8 + i * 0.2; shiny.push(new THREE.ConeGeometry(0.022, 0.15, 6).rotateX(Math.PI / 2).translate(x, 0.67 + 0.0 * i, 2.38 - Math.abs(x) * 0.06)); }
  const g = new THREE.Group(), add = (geo: THREE.BufferGeometry, m: THREE.Material) => { const x = new THREE.Mesh(geo, m); x.castShadow = x.receiveShadow = true; g.add(x); return x; };
  add(join(painted), skin); add(join(darks), dark); add(join(shiny), chrome); add(join([cabin]), glass);
  add(join([new THREE.CapsuleGeometry(0.11, 0.7, 6, 14).rotateZ(Math.PI / 2).translate(0, 1.88, 0.38)]), new THREE.MeshStandardMaterial({ color: new THREE.Color(0.3, 0.17, 0.08), roughness: 1 }));
  const lamps: THREE.BufferGeometry[] = []; for (const s of [-1, 1]) { lamps.push(cyl(0.062, 0.062, 0.04, 18, s * 0.6, 0.94, 2.135, Math.PI / 2), cyl(0.062, 0.062, 0.04, 18, s * 0.43, 0.94, 2.135, Math.PI / 2)); }
  add(join(lamps), lamp);
  add(join([-1, 1].flatMap((s) => [new THREE.TorusGeometry(0.07, 0.014, 8, 20).translate(s * 0.6, 0.94, 2.15), new THREE.TorusGeometry(0.07, 0.014, 8, 20).translate(s * 0.43, 0.94, 2.15)])), chrome);
  // The player's own car has no flag: it would hide one side of the road.
  if (flagColor) {
    add(join([tube([[-0.72, 1.1, 1.7], [-0.76, 2.0, 1.78], [-0.78, 2.95, 1.9]], 0.017, 6)]), dark);
    const flag = add(new THREE.PlaneGeometry(1.35, 0.8, 20, 8).translate(0.675, 0, 0), cloth(flagColor, flagPicture(seed), time));
    flag.position.set(-0.78, 2.5, 1.88);
    flag.rotation.y = -Math.PI / 2 - 0.85;
  }
  const wheels = ([[0.98, 0.52, 1.28, 0.53, 0.44], [-0.98, 0.52, 1.28, 0.53, 0.44], [0.95, 0.47, -1.42, 0.48, 0.32], [-0.95, 0.47, -1.42, 0.48, 0.32]] as Array<[number, number, number, number, number]>).map(([x, y, z, r, w], i) => {
    const turn = new THREE.Group(), spin = wheel(r, w, { rubber, rim: chrome });
    turn.position.set(x, y, z); turn.add(spin); g.add(turn);
    return { turn, spin, r, y, x, z, front: i > 1 };
  });
  return { group: g, wheels, lamp };
}

/** Boost flames: four soft cones that swell slowly. They never flash. */
export function buildFlames(time: { value: number }) {
  const u = { time, power: { value: 0 } }, m = new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: "uniform float time,power; varying vec2 vUv; varying float vF; void main(){ vUv=uv; vec3 p=position; float k=uv.y; p.x+=.05*k*sin(time*7.-k*5.+p.x*3.); p.z=2.8+(p.z-2.8)*(.2+.8*power)*(1.+.06*sin(time*5.+p.x*9.)); vec4 v=modelViewMatrix*vec4(p,1.); vec3 n=normalize(normalMatrix*normal); vF=abs(dot(n,normalize(-v.xyz))); gl_Position=projectionMatrix*v; }",
    fragmentShader: "uniform float power; varying vec2 vUv; varying float vF; void main(){ float k=vUv.y; float a=pow(1.-k,1.5)*smoothstep(0.,.75,vF); vec3 c=mix(vec3(1.,.6,.26)*3.2,vec3(1.,.25,.04)*2.,smoothstep(0.,.6,k)); gl_FragColor=vec4(c*a*power,1.); }" });
  const g = mergeGeometries([0, 1, 2, 3].flatMap((i) => ([[0.11, 1.9], [0.06, 1.05]] as P2[]).map(([r, l]) => new THREE.ConeGeometry(r, l, 14, 8, true).rotateX(Math.PI / 2).translate(-0.33 + i * 0.22, 0.43, 2.8 + l / 2))));
  const mesh = new THREE.Mesh(g, m);
  mesh.userData.air = true;
  mesh.frustumCulled = false;
  return { mesh, power: u.power };
}

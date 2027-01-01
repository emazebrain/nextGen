/** A racing boat built from simple shapes, drawn in code: our own design, standing in until a bought model replaces it. Forward is -z. */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { box, cyl, join, loft, tube, type P2 } from "@emb/game-sdk/race/solids";
import type { Materials } from "./surfaces.ts";

/** A rounder outline through the same points. */
const round = (pts: P2[], n = 14): P2[] => new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, "catmullrom", 0.5).getPoints(n).map((p): P2 => [Math.max(0, p.x), p.y]);
/** More cross-sections between the given ones, along one smooth line. */
function sleek(stations: Array<[number, P2[]]>, between = 4): Array<[number, P2[]]> {
  const n = stations[0]![1].length, lines = Array.from({ length: n }, (_, k) => new THREE.CatmullRomCurve3(stations.map(([z, p]) => new THREE.Vector3(p[k]![0], p[k]![1], z)), false, "catmullrom", 0.5)), m = (stations.length - 1) * between;
  return Array.from({ length: m + 1 }, (_, i): [number, P2[]] => {
    const at = lines.map((l) => l.getPoint(i / m));
    return [at[0]!.z, at.map((p): P2 => [Math.max(0, p.x), p.y])];
  });
}
export const JETS = [-0.52, 0.52] as const;
export function buildBoat(mat: Materials, paint: THREE.Color, second: THREE.Color): THREE.Group {
  const g = new THREE.Group(), add = (list: THREE.BufferGeometry[], m: THREE.Material) => {
    const x = new THREE.Mesh(join(list), m);
    x.castShadow = x.receiveShadow = true;
    g.add(x);
  };
  const dark = mat.plain(new THREE.Color(0.02, 0.032, 0.045), 0.45, 0.3), chrome = mat.plain(new THREE.Color(0.68, 0.76, 0.82), 0.18, 1), glass = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0.008, 0.03, 0.045), roughness: 0.06, metalness: 0.3, clearcoat: 1 }), lamp = new THREE.MeshStandardMaterial({ color: 0x02161c, emissive: new THREE.Color(0.05, 0.75, 1), emissiveIntensity: 1.5 });
  // The hull: a deep V with a step along its side, from the point of the bow to the flat stern.
  const at = (keel: number, chine: P2, rail: P2, deck: P2): P2[] => [[0.015, keel], chine, [(chine[0] + rail[0]) / 2 + 0.05, (chine[1] + rail[1]) / 2], rail, [rail[0] - 0.05, rail[1] + 0.06], deck];
  const hull = loft(sleek([[-3.55, at(0.74, [0.03, 0.78], [0.06, 0.88], [0.01, 0.95])], [-3.0, at(0.46, [0.2, 0.62], [0.32, 0.9], [0.14, 1.02])], [-2.2, at(0.2, [0.48, 0.46], [0.66, 0.89], [0.3, 1.08])], [-1.2, at(0.0, [0.72, 0.3], [0.9, 0.85], [0.42, 1.08])], [0, at(-0.1, [0.84, 0.19], [1.02, 0.8], [0.5, 1.0])], [1.3, at(-0.13, [0.89, 0.14], [1.08, 0.75], [0.55, 0.88])], [2.25, at(-0.13, [0.89, 0.14], [1.06, 0.72], [0.6, 0.82])]]), 0.5);
  // Cockpit cover, engine covers and the wing.
  const cab = (w1: number, w2: number, lo: number, hi: number): P2[] => [[w1, lo], [w1 * 0.97, lo + (hi - lo) * 0.45], [w2, hi - 0.06], [w2 * 0.55, hi], [0, hi + 0.02]];
  const cabin = loft(sleek(([[-1.55, cab(0.3, 0.24, 1.02, 1.1)], [-0.95, cab(0.5, 0.36, 1.0, 1.42)], [-0.2, cab(0.56, 0.42, 0.95, 1.62)], [0.45, cab(0.54, 0.4, 0.92, 1.56)], [1.05, cab(0.44, 0.3, 0.86, 1.2)]] as Array<[number, P2[]]>).map(([z, p]) => [z, round(p)])), 1);
  const painted = [hull], stripes: THREE.BufferGeometry[] = [], darks: THREE.BufferGeometry[] = [], shiny: THREE.BufferGeometry[] = [], lamps: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    stripes.push(loft([[-2.9, [[0, 0.99], [0.05, 1.045], [0.1, 1.04], [0.1, 1.02]]], [-1.5, [[0, 1.02], [0.1, 1.13], [0.16, 1.11], [0.16, 1.05]]]], 0.6).translate(s * 0.14, 0, 0));
    stripes.push(tube([[s * 0.36, 0.84, -2.95], [s * 0.94, 0.72, -1.15], [s * 1.07, 0.66, 0.1], [s * 1.12, 0.6, 1.3], [s * 1.1, 0.58, 2.2]], 0.05, 6));
    // Air scoops beside the cockpit.
    painted.push(loft(sleek([[-0.2, [[0.1, 0.86], [0.17, 0.9], [0.16, 1.12], [0.05, 1.18]]], [0.9, [[0.14, 0.82], [0.2, 0.86], [0.19, 1.1], [0.06, 1.16]]], [1.9, [[0.1, 0.8], [0.14, 0.82], [0.12, 0.92], [0.04, 0.95]]]]), 0.9).translate(s * 0.74, 0, 0));
    darks.push(box(0.26, 0.2, 0.03, s * 0.74, 1.01, -0.21));
    // Engines on the stern.
    painted.push(loft(sleek(([[1.95, [[0.18, 0.82], [0.25, 0.9], [0.24, 1.18], [0.12, 1.28]]], [2.5, [[0.2, 0.78], [0.27, 0.86], [0.26, 1.22], [0.14, 1.34]]], [2.95, [[0.14, 0.82], [0.2, 0.88], [0.19, 1.14], [0.1, 1.22]]]] as Array<[number, P2[]]>).map(([z, p]) => [z, round([...p, [0, p[3]![1] + 0.02]])])), 1).translate(s * 0.52, 0, 0));
    stripes.push(box(0.08, 0.04, 0.9, s * 0.52, 1.345, 2.45, 0.02));
    darks.push(box(0.17, 0.95, 0.34, s * 0.52, 0.32, 2.62), box(0.3, 0.06, 0.5, s * 0.52, 0.02, 2.7), cyl(0.12, 0.1, 0.5, 14, s * 0.52, -0.16, 2.72, Math.PI / 2));
    shiny.push(cyl(0.1, 0.13, 0.34, 18, s * 0.52, 0.56, 2.9, Math.PI / 2), tube([[s * 0.98, 0.84, -1.0], [s * 0.96, 1.02, -0.9], [s * 0.98, 1.0, 0.3], [s * 1.02, 0.8, 0.5]], 0.022, 6));
    lamps.push(box(0.26, 0.05, 0.03, s * 0.8, 0.64, 2.265));
    // Wing posts, and the plates at the ends of the wing.
    darks.push(box(0.05, 0.9, 0.3, s * 0.86, 1.12, 1.85, 0.25), box(0.05, 0.34, 0.62, s * 1.14, 1.53, 2.06));
  }
  stripes.push(box(2.26, 0.05, 0.46, 0, 1.55, 2.04, -0.14));
  darks.push(box(1.7, 0.44, 0.04, 0, 0.5, 2.26), box(1.0, 0.04, 1.5, 0, 0.9, 1.4), cyl(0.014, 0.014, 0.8, 6, 0.3, 1.75, 0.6));
  shiny.push(cyl(0.05, 0.05, 0.22, 10, 0, 1.06, -2.55), tube([[-0.16, 1.02, -3.05], [0, 1.16, -3.25], [0.16, 1.02, -3.05]], 0.02, 6));
  add(painted, mat.gloss(paint));
  add(stripes, mat.gloss(second));
  add([cabin], glass);
  add(darks, dark);
  add(shiny, chrome);
  add(lamps, lamp);
  return g;
}

/** The boost: two soft blue-white jets that swell slowly. They never flash. */
export function buildJets(time: { value: number }) {
  const power = { value: 0 }, m = new THREE.ShaderMaterial({
    uniforms: { time, power }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: "uniform float time,power; varying vec2 vUv; varying float vF; void main(){ vUv=uv; vec3 p=position; float k=uv.y; p.y+=.04*k*sin(time*6.-k*5.+p.x*3.); p.z=3.05+(p.z-3.05)*(.2+.8*power)*(1.+.05*sin(time*5.+p.x*9.)); vec4 v=modelViewMatrix*vec4(p,1.); vF=abs(dot(normalize(normalMatrix*normal),normalize(-v.xyz))); gl_Position=projectionMatrix*v; }",
    fragmentShader: "uniform float power; varying vec2 vUv; varying float vF; void main(){ float k=vUv.y,a=pow(1.-k,1.5)*smoothstep(0.,.75,vF); gl_FragColor=vec4(mix(vec3(.55,.92,1.)*2.8,vec3(.03,.35,1.)*1.8,smoothstep(0.,.6,k))*a*power,1.); }",
  });
  const mesh = new THREE.Mesh(mergeGeometries(JETS.flatMap((x) => ([[0.17, 2.3], [0.09, 1.3]] as const).map(([r, l]) => new THREE.ConeGeometry(r, l, 16, 8, true).rotateX(Math.PI / 2).translate(x, 0.56, 3.05 + l / 2)))), m);
  mesh.frustumCulled = false;
  return { mesh, power };
}

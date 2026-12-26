/** Models drawn in code: the things to count, the obstacles, the helpers and the rider. No artwork files. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { seeded } from "./course.ts";
import type { Thing } from "./settings.ts";

export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- noise and textures

const rng = seeded(7);
const TABLE = Float32Array.from({ length: 65536 }, () => rng());
const cell = (x: number, y: number) => TABLE[((x & 255) << 8) | (y & 255)]!;
export const smooth = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number): number {
  const a = Math.floor(x), b = Math.floor(y), u = smooth(x - a), v = smooth(y - b);
  return (cell(a, b) * (1 - u) + cell(a + 1, b) * u) * (1 - v) + (cell(a, b + 1) * (1 - u) + cell(a + 1, b + 1) * u) * v;
}
export function fbm(x: number, y: number, octaves = 5): number {
  let s = 0, a = 0.5;
  for (let i = 0; i < octaves; i++) {
    s += a * noise(x, y);
    x = x * 2.03 + 17;
    y = y * 2.03 + 9;
    a *= 0.5;
  }
  return s;
}
type RGB = [number, number, number];
export const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function canvasOf(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!, w, h);
  return c;
}
export function texture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
/** Paints every point of a sphere's map from noise that joins up at the back. */
export function sphereMap(w: number, h: number, colour: (cx: number, cy: number, v: number) => RGB): HTMLCanvasElement {
  return canvasOf(w, h, (g) => {
    const im = g.createImageData(w, h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const a = (i / w) * Math.PI * 2, c = colour(Math.cos(a), Math.sin(a), j / h), k = (j * w + i) * 4;
        im.data[k] = c[0];
        im.data[k + 1] = c[1];
        im.data[k + 2] = c[2];
        im.data[k + 3] = 255;
      }
    g.putImageData(im, 0, 0);
  });
}

// ---------------------------------------------------------------- small builders

const std = (color: number, x: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.2, ...x });
const glow = (r: number, g: number, b: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), fog: false });
function put(g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], to: THREE.Object3D, p?: [number, number, number]): THREE.Mesh {
  const e = new THREE.Mesh(g, m);
  if (p) e.position.set(...p);
  to.add(e);
  return e;
}
const noFog = (g: THREE.Object3D) => {
  g.traverse((e) => {
    const m = (e as THREE.Mesh).material as THREE.Material & { fog?: boolean };
    if (m && !Array.isArray(m)) m.fog = false;
  });
  return g;
};

// ---------------------------------------------------------------- things to count

export function rocket(body: number, trim: number): THREE.Group {
  const g = new THREE.Group(), b = std(body, { roughness: 0.25, metalness: 0.3 }), t = std(trim, { roughness: 0.3, metalness: 0.3 }), metal = std(0x8c94a6, { metalness: 0.95, roughness: 0.25, side: THREE.DoubleSide });
  const lathe = (pts: Array<[number, number]>, m: THREE.Material) => put(new THREE.LatheGeometry(new THREE.SplineCurve(pts.map((p) => new THREE.Vector2(...p))).getPoints(20), 28), m, g);
  lathe([[0.34, -1.15], [0.46, -0.7], [0.52, -0.1], [0.5, 0.4], [0.42, 0.85]], b);
  lathe([[0.42, 0.85], [0.3, 1.25], [0.14, 1.55], [0, 1.72]], t);
  for (const y of [-0.62, 0.62]) put(new THREE.TorusGeometry(0.475, 0.035, 8, 32), metal, g, [0, y, 0]).rotation.x = Math.PI / 2;
  put(new THREE.CylinderGeometry(0.24, 0.38, 0.3, 24, 1, true), metal, g, [0, -1.28, 0]);
  const fin = new THREE.Shape();
  fin.moveTo(0, 0.45);
  fin.quadraticCurveTo(0.55, 0.1, 0.62, -0.75);
  fin.quadraticCurveTo(0.35, -0.4, 0, -0.4);
  const finShape = new THREE.ExtrudeGeometry(fin, { depth: 0.06, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2, curveSegments: 10 });
  for (let i = 0; i < 4; i++) {
    const p = new THREE.Group();
    p.rotation.y = (i * Math.PI) / 2 + 0.5;
    put(finShape, t, p, [0.42, -0.65, -0.03]);
    g.add(p);
  }
  put(new THREE.TorusGeometry(0.17, 0.045, 10, 28), metal, g, [0, 0.32, 0.5]);
  put(new THREE.SphereGeometry(0.17, 20, 12), new THREE.MeshStandardMaterial({ color: 0x2aa7e6, roughness: 0.05, emissive: 0x1a78b0, emissiveIntensity: 0.7 }), g, [0, 0.32, 0.49]).scale.z = 0.3;
  for (const [r, h, c, a] of [[0.26, 1.3, [2.2, 0.8, 0.15], 0.55], [0.15, 0.85, [2.6, 2, 0.9], 0.9]] as const) {
    const f = put(new THREE.ConeGeometry(r, h, 20, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(...c), transparent: true, opacity: a, depthWrite: false, blending: THREE.AdditiveBlending }), g, [0, -1.4 - h / 2, 0]);
    f.rotation.x = Math.PI;
  }
  g.rotation.set(0.35, -0.35, -0.45);
  return g;
}

export function satellite(body: number, panel: string, line: string): THREE.Group {
  const g = new THREE.Group(), grey = std(0xc9d0dc, { metalness: 0.8, roughness: 0.3, side: THREE.DoubleSide });
  put(new RoundedBoxGeometry(0.9, 1.1, 0.9, 3, 0.08), std(body, { metalness: 0.6, roughness: 0.35 }), g);
  const map = texture(canvasOf(256, 128, (q) => {
    q.fillStyle = panel;
    q.fillRect(0, 0, 256, 128);
    q.strokeStyle = line;
    q.lineWidth = 4;
    for (let i = 0; i <= 8; i++) q.strokeRect(i * 32, -4, 32, 140);
    for (let i = 0; i <= 4; i++) q.strokeRect(-4, i * 32, 270, 32);
  }));
  for (const k of [-1, 1]) {
    put(new THREE.BoxGeometry(1.7, 0.95, 0.06), new THREE.MeshStandardMaterial({ map, metalness: 0.3, roughness: 0.3 }), g, [k * 1.5, 0, 0]);
    put(new THREE.CylinderGeometry(0.04, 0.04, 0.4, 8), grey, g, [k * 0.58, 0, 0]).rotation.z = Math.PI / 2;
  }
  const dish = put(new THREE.SphereGeometry(0.48, 24, 12, 0, 7, 0, 1.1), grey, g, [0, -0.4, 0.6]);
  dish.rotation.x = Math.PI * 0.8;
  g.rotation.set(0.35, -0.35, -0.2);
  return g;
}

export function saucer(hull: number, dome: number): THREE.Group {
  const g = new THREE.Group();
  put(new THREE.SphereGeometry(1, 36, 20), std(hull, { metalness: 0.6, roughness: 0.28 }), g).scale.set(1.7, 0.36, 1.7);
  put(new THREE.SphereGeometry(0.72, 28, 18), new THREE.MeshStandardMaterial({ color: dome, metalness: 0.3, roughness: 0.08, emissive: dome, emissiveIntensity: 0.25 }), g, [0, 0.27, 0]).scale.y = 0.8;
  const lamp = new THREE.SphereGeometry(0.09, 8, 6), light = glow(1.4, 1.9, 2.2);
  for (let i = 0; i < 12; i++) put(lamp, light, g, [Math.cos((i * Math.PI) / 6) * 1.5, -0.06, Math.sin((i * Math.PI) / 6) * 1.5]);
  g.rotation.set(0.42, 0, 0.18);
  return g;
}

const ATMOSPHERE = {
  vertexShader: "varying vec3 n;varying vec3 v;void main(){n=normalize(normalMatrix*normal);vec4 p=modelViewMatrix*vec4(position,1.);v=normalize(-p.xyz);gl_Position=projectionMatrix*p;}",
  fragmentShader: "uniform vec3 c;varying vec3 n;varying vec3 v;void main(){float f=pow(clamp(-dot(n,v)*2.4,0.,1.),1.6);gl_FragColor=vec4(c*f*.8,f);}",
};
export function planet(a: RGB, b: RGB, halo: RGB, seed: number, ring?: RGB): THREE.Group {
  const g = new THREE.Group();
  const map = texture(sphereMap(256, 128, (cx, cy, v) => {
    const y = v * 5, f = fbm(4 + cx * 1.3 + seed * 9, 4 + cy * 1.3 + y, 4), band = ring ? 0.5 + 0.5 * Math.sin(y * 5 + f * 6) : smooth(Math.min(1, Math.max(0, (f - 0.36) * 4)));
    const c = mix(a, b, band), l = 0.75 + 0.5 * f;
    return [c[0] * l, c[1] * l, c[2] * l];
  }));
  put(new THREE.SphereGeometry(1, 40, 28), new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 }), g);
  put(new THREE.SphereGeometry(1.07, 32, 24), new THREE.ShaderMaterial({ ...ATMOSPHERE, transparent: true, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { c: { value: new THREE.Color(...halo) } } }), g);
  if (ring) {
    const rt = texture(canvasOf(256, 4, (q) => {
      for (let i = 0; i < 256; i++) {
        const f = noise(i / 7, 3) * 0.7 + noise(i / 2, 8) * 0.3, e = Math.min(1, i / 10, (255 - i) / 10);
        q.fillStyle = `rgba(${ring.map((c) => (c * (0.6 + f * 0.6)) | 0).join(",")},${(0.45 + f * 0.55) * e})`;
        q.fillRect(i, 0, 1, 4);
      }
    }));
    const rg = new THREE.RingGeometry(1.35, 2.1, 72, 1), u = rg.attributes.uv!, p = rg.attributes.position!;
    for (let i = 0; i < u.count; i++) u.setXY(i, (Math.hypot(p.getX(i), p.getY(i)) - 1.35) / 0.75, 0.5);
    put(rg, new THREE.MeshBasicMaterial({ map: rt, side: THREE.DoubleSide, transparent: true, depthWrite: false }), g).rotation.set(-1.25, 0.28, 0);
  }
  return g;
}

/** The thing to count or a distractor, about 3 units tall, facing the camera. */
export function buildThing(t: Thing): THREE.Group {
  const inner = make(t);
  const g = new THREE.Group();
  g.add(noFog(inner));
  return g;
}
function make(t: Thing): THREE.Group {
  const scaled = (g: THREE.Group, k: number) => (g.scale.setScalar(k), g);
  switch (t) {
    case "rocket.yellow": return rocket(0xf0b429, 0x4a3590);
    case "rocket.blue": return rocket(0xf4f5f8, 0x1f5fd6);
    case "satellite.gold": return scaled(satellite(0xe2b03a, "#12306e", "#9db7e8"), 0.95);
    case "satellite.purple": return scaled(satellite(0x8e4fd8, "#3a1560", "#d9b3ff"), 0.95);
    case "satellite.green": return scaled(satellite(0x3fae5a, "#0d4022", "#a6ecbb"), 0.95);
    case "saucer.silver": return saucer(0xdbe7f7, 0x2f8fe0);
    case "saucer.green": return saucer(0x4fbf62, 0xd8f56a);
    case "saucer.orange": return saucer(0xf08a2c, 0xffe08a);
    case "planet.blue": return scaled(planet([30, 92, 200], [190, 226, 250], [0.3, 0.7, 1], 1, [215, 222, 235]), 0.95);
    case "planet.orange": return scaled(planet([196, 84, 26], [250, 196, 120], [1, 0.6, 0.25], 2, [240, 214, 170]), 0.95);
    case "planet.pink": return scaled(planet([190, 50, 130], [255, 190, 226], [1, 0.45, 0.8], 3, [246, 210, 232]), 0.95);
    default: return rocket(0xf4f5f8, 0xd8322a);
  }
}

// ---------------------------------------------------------------- on the path

export function meteor(): THREE.Group {
  const ball = new THREE.IcosahedronGeometry(1, 10);
  ball.deleteAttribute("uv");
  ball.deleteAttribute("normal"); // points that meet are joined, so the surface is smooth
  const g = mergeVertices(ball), q = g.attributes.position!, v = V(0, 0, 0);
  const pits = [[0.3, 0.5, 0.8, 0.38], [-0.6, 0.1, 0.75, 0.3], [0.7, -0.1, 0.6, 0.26], [-0.1, 0.85, 0.4, 0.28], [0.1, -0.2, 0.95, 0.22]].map(([x, y, z, r]) => [V(x!, y!, z!).normalize(), r!] as const);
  for (let i = 0; i < q.count; i++) {
    v.fromBufferAttribute(q, i).normalize();
    let c = 0;
    for (const [at, r] of pits) {
      const d = v.distanceTo(at);
      if (d < r) c -= 0.16 * (1 - (d / r) ** 2);
      else if (d < r * 1.25) c += 0.04;
    }
    v.multiplyScalar(0.8 + fbm(v.x * 1.7 + 9, v.y * 1.7 + v.z * 1.9 + 5, 4) * 0.45 + c);
    q.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  const out = new THREE.Group();
  put(g, std(0x94877d, { roughness: 0.9, metalness: 0.05 }), out, [0, 1, 0]).scale.setScalar(1.15);
  return out;
}
export function roadBlock(): THREE.Group {
  const g = new THREE.Group(), w = 2.6;
  const map = texture(canvasOf(256, 64, (c) => {
    c.fillStyle = "#fff4e2";
    c.fillRect(0, 0, 256, 64);
    c.fillStyle = "#e0483a";
    for (let i = -1; i < 6; i++) {
      c.beginPath();
      c.moveTo(i * 55, 64);
      c.lineTo(i * 55 + 28, 64);
      c.lineTo(i * 55 + 58, 0);
      c.lineTo(i * 55 + 30, 0);
      c.fill();
    }
  }));
  for (const y of [0.55, 1.15]) put(new RoundedBoxGeometry(w, 0.42, 0.16, 2, 0.05), std(0xffffff, { map, roughness: 0.4 }), g, [0, y, 0]);
  for (const k of [-1, 1]) {
    put(new RoundedBoxGeometry(0.16, 1.45, 0.2, 2, 0.04), std(0x9fb4d4), g, [k * (w / 2 - 0.3), 0.7, -0.1]);
    put(new THREE.SphereGeometry(0.15, 14, 10), glow(2.4, 1.3, 0.3), g, [k * (w / 2 - 0.3), 1.52, -0.1]);
  }
  return g;
}
export function alien(): THREE.Group {
  const g = new THREE.Group(), skin = std(0x5fd08a, { roughness: 0.45, metalness: 0.05 });
  put(new THREE.SphereGeometry(0.72, 28, 20), skin, g, [0, 0.95, 0]).scale.set(1, 1.1, 0.9);
  for (const q of [-1, 0, 1]) put(new THREE.CapsuleGeometry(0.17, 0.25, 4, 10), skin, g, [q * 0.4, 0.25, 0]);
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 }), dark = new THREE.MeshBasicMaterial({ color: 0x14101e });
  for (const q of [-1, 1]) {
    put(new THREE.CapsuleGeometry(0.05, 0.4, 4, 8), skin, g, [q * 0.32, 1.85, 0]).rotation.z = -q * 0.3;
    put(new THREE.SphereGeometry(0.13, 12, 10), glow(2.2, 1.6, 0.3), g, [q * 0.4, 2.1, 0]);
    put(new THREE.SphereGeometry(0.22, 18, 12), white, g, [q * 0.27, 1.15, 0.55]).scale.z = 0.6;
    put(new THREE.SphereGeometry(0.1, 12, 10), dark, g, [q * 0.24, 1.13, 0.68]).scale.z = 0.5;
  }
  put(new THREE.TorusGeometry(0.2, 0.045, 8, 16, Math.PI), dark, g, [0, 0.68, 0.66]);
  return g;
}
export function ramp(): THREE.Group {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(2.6, 0);
  s.lineTo(2.6, 0.95);
  s.lineTo(0, 0);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 2.4, bevelEnabled: false });
  geo.translate(0, 0, -1.2);
  geo.rotateY(Math.PI / 2);
  const g = new THREE.Group();
  put(geo, std(0x2a7fe0, { roughness: 0.3 }), g);
  const arrows = texture(canvasOf(128, 192, (c) => {
    c.strokeStyle = "#d8f6ff";
    c.lineWidth = 19;
    c.lineCap = c.lineJoin = "round";
    for (const y of [55, 110, 165]) {
      c.beginPath();
      c.moveTo(25, y);
      c.lineTo(64, y - 35);
      c.lineTo(103, y);
      c.stroke();
    }
  }));
  const a = put(new THREE.PlaneGeometry(1.8, 2.3), new THREE.MeshBasicMaterial({ map: arrows, transparent: true, depthWrite: false }), g, [0, 0.52, -1.3]);
  a.rotation.x = -Math.PI / 2 + Math.atan(0.95 / 2.6);
  return g;
}
export function healingPack(): THREE.Group {
  const g = new THREE.Group();
  put(new RoundedBoxGeometry(0.95, 0.75, 0.5, 3, 0.12), std(0xffffff, { roughness: 0.25 }), g, [0, 1.1, 0]);
  const cross = glow(0.1, 0.85, 0.45);
  for (const [w, h] of [[0.46, 0.15], [0.15, 0.46]] as const) for (const z of [0.27, -0.27]) put(new THREE.BoxGeometry(w, h, 0.05), cross, g, [0, 1.1, z]);
  put(new THREE.SphereGeometry(0.85, 24, 16), new THREE.MeshBasicMaterial({ color: 0x4dffb8, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }), g, [0, 1.1, 0]);
  return g;
}
export function jetPack(): THREE.Group {
  const g = new THREE.Group(), tank = std(0xf47a1f, { roughness: 0.3, metalness: 0.4 });
  for (const k of [-1, 1]) {
    put(new THREE.CapsuleGeometry(0.2, 0.55, 6, 16), tank, g, [k * 0.26, 1.15, 0]);
    const f = put(new THREE.ConeGeometry(0.14, 0.5, 14, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.1, 0.3), transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }), g, [k * 0.26, 0.5, 0]);
    f.rotation.x = Math.PI;
  }
  put(new RoundedBoxGeometry(0.3, 0.5, 0.16, 2, 0.05), std(0x2b3350), g, [0, 1.15, 0]);
  return g;
}
export function gate(): THREE.Group {
  const g = new THREE.Group(), m = std(0xb9c9e2, { metalness: 0.7, roughness: 0.3 }), light = glow(0.4, 1.7, 2.3);
  put(new THREE.TorusGeometry(6.2, 0.5, 14, 60, Math.PI), m, g);
  put(new THREE.TorusGeometry(5.65, 0.08, 8, 60, Math.PI), light, g, [0, 0, 0.2]);
  const rib = new RoundedBoxGeometry(0.7, 1.4, 1.4, 2, 0.1), blue = std(0x2a4675, { metalness: 0.6 });
  for (let i = 0; i < 11; i++) {
    const a = (i * Math.PI) / 10, b = put(rib, blue, g, [Math.cos(a) * 6.2, Math.sin(a) * 6.2, 0]);
    b.rotation.z = a;
  }
  return g;
}

export const coinTexture = () =>
  texture(canvasOf(128, 128, (g) => {
    g.fillStyle = "#ffc93a";
    g.fillRect(0, 0, 128, 128);
    g.lineWidth = 8;
    g.strokeStyle = "#c77800";
    g.beginPath();
    g.arc(64, 64, 51, 0, 7);
    g.stroke();
    g.fillStyle = "#fff3c0";
    g.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = (k * Math.PI) / 5 - Math.PI / 2, q = k % 2 ? 13 : 31;
      g.lineTo(64 + Math.cos(a) * q, 64 + Math.sin(a) * q);
    }
    g.fill();
  }));

// ---------------------------------------------------------------- the rider

export interface Rider {
  root: THREE.Group;
  /** Turns the wheels and pedals by a distance in metres. */
  pedal(metres: number): void;
  jet(on: boolean): void;
}
const UP = V(0, 1, 0);
export function buildRider(): Rider {
  const g = new THREE.Group();
  const suit = std(0xe9f1fb), dark = std(0x1b2030, { roughness: 0.6 }), accent = std(0xf47a1f, { roughness: 0.35 }), frame = std(0x1b8fe0, { metalness: 0.7, roughness: 0.22 });
  const tube = new THREE.CylinderGeometry(1, 1, 1, 12);
  /** Stretches a rod between two points. */
  const rod = (m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const d = b.clone().sub(a), l = d.length();
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / l));
    m.scale.set(r, l, r);
    return m;
  };
  const bar = (a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material, to: THREE.Object3D = g) => rod(put(tube, m, to), a, b, r);
  const ball = (r: number, m: THREE.Material, p: THREE.Vector3) => put(new THREE.SphereGeometry(r, 16, 12), m, g, [p.x, p.y, p.z]);

  const wheels: THREE.Group[] = [];
  const rim = glow(0.35, 1.5, 2.2);
  for (const z of [-0.72, 0.72]) {
    const w = new THREE.Group();
    put(new THREE.TorusGeometry(0.5, 0.065, 10, 40), dark, w).rotation.y = Math.PI / 2;
    put(new THREE.TorusGeometry(0.42, 0.022, 6, 40), rim, w).rotation.y = Math.PI / 2;
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI) / 5, q = V(0, Math.sin(a) * 0.42, Math.cos(a) * 0.42);
      bar(q.clone().negate(), q, 0.009, accent, w);
    }
    w.position.set(0, 0.56, z);
    g.add(w);
    wheels.push(w);
  }
  const crank = V(0, 0.52, 0.06), seat = V(0, 1.1, 0.3), head = V(0, 1.1, -0.5), rear = V(0, 0.56, 0.72), front = V(0, 0.56, -0.72);
  bar(crank, seat, 0.045, frame);
  bar(seat, head, 0.045, frame);
  bar(crank, head, 0.055, frame);
  bar(rear, crank, 0.03, frame);
  bar(rear, seat, 0.03, frame);
  bar(head, front, 0.04, frame);
  bar(V(-0.36, 1.24, -0.52), V(0.36, 1.24, -0.52), 0.03, dark);
  bar(head, V(0, 1.24, -0.52), 0.035, dark);
  const saddle = put(new THREE.SphereGeometry(0.16, 16, 10), dark, g, [0, 1.2, 0.34]);
  saddle.scale.set(0.85, 0.4, 1.5);
  // Body
  const torso = put(new THREE.CapsuleGeometry(0.23, 0.5, 6, 18), suit, g, [0, 1.63, 0.12]);
  torso.rotation.x = -0.6;
  const helmet = put(new THREE.SphereGeometry(0.3, 28, 20), std(0xf4f9ff, { roughness: 0.15 }), g, [0, 2.3, -0.14]);
  helmet.scale.set(1, 1, 1.02);
  put(new THREE.SphereGeometry(0.27, 24, 16), std(0x0b2a55, { metalness: 0.9, roughness: 0.1 }), g, [0, 2.29, -0.27]).scale.set(0.95, 0.72, 0.8);
  put(new RoundedBoxGeometry(0.09, 0.1, 0.5, 2, 0.04), accent, g, [0, 2.58, -0.1]);
  const pack = put(new RoundedBoxGeometry(0.42, 0.52, 0.2, 3, 0.07), accent, g, [0, 1.74, 0.34]);
  pack.rotation.x = -0.55;
  const stripe = put(new RoundedBoxGeometry(0.22, 0.08, 0.05, 2, 0.02), glow(0.6, 1.9, 2.4), g, [0, 1.8, 0.47]);
  stripe.rotation.x = -0.55;
  for (const k of [-1, 1]) {
    const shoulder = V(k * 0.24, 1.86, -0.06), elbow = V(k * 0.42, 1.54, -0.24), hand = V(k * 0.32, 1.28, -0.5);
    bar(shoulder, elbow, 0.08, suit);
    bar(elbow, hand, 0.068, suit);
    ball(0.085, suit, elbow);
    ball(0.1, suit, shoulder);
    ball(0.095, accent, hand);
  }
  // Legs follow the pedals: the knee is where thigh and shin meet, always in front.
  const legs = [-1, 1].map((k) => ({
    k,
    thigh: put(tube, suit, g),
    shin: put(tube, suit, g),
    knee: put(new THREE.SphereGeometry(0.105, 14, 10), suit, g),
    shoe: put(new RoundedBoxGeometry(0.15, 0.12, 0.34, 2, 0.05), dark, g),
    crank: put(tube, dark, g),
  }));
  let turn = 0.6;
  const THIGH = 0.62, SHIN = 0.62;
  const pose = () => {
    for (const l of legs) {
      const a = turn + (l.k > 0 ? 0 : Math.PI), foot = V(l.k * 0.17, crank.y + Math.sin(a) * 0.2, crank.z + Math.cos(a) * 0.2);
      const hip = V(l.k * 0.13, 1.32, 0.28), ankle = foot.clone().add(V(0, 0.12, 0.05));
      const d = Math.min(THIGH + SHIN - 0.01, hip.distanceTo(ankle)), along = (THIGH ** 2 - SHIN ** 2 + d * d) / (2 * d), out = Math.sqrt(Math.max(0, THIGH ** 2 - along ** 2));
      const dir = ankle.clone().sub(hip).normalize(), forward = V(0, dir.z, -dir.y).normalize(); // in the bike's plane
      if (forward.z > 0) forward.negate();
      const knee = hip.clone().addScaledVector(dir, along).addScaledVector(forward, out);
      knee.x += l.k * 0.05;
      rod(l.thigh, hip, knee, 0.11);
      rod(l.shin, knee, ankle, 0.082);
      l.knee.position.copy(knee);
      l.shoe.position.copy(foot).add(V(0, 0.03, -0.04));
      rod(l.crank, V(l.k * 0.08, crank.y, crank.z), V(l.k * 0.08, foot.y, foot.z), 0.022);
    }
  };
  pose();
  const flames = new THREE.Group();
  for (const k of [-1, 1]) {
    const f = put(new THREE.ConeGeometry(0.13, 1.3, 14, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.2, 0.3), transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }), flames, [k * 0.14, 1.45, 1.1]);
    f.rotation.x = Math.PI / 2 + 0.3;
  }
  flames.visible = false;
  g.add(flames);
  g.scale.setScalar(1.12);
  return {
    root: g,
    pedal(metres) {
      for (const w of wheels) w.rotation.x -= metres / 0.56;
      turn -= metres / 1.7;
      pose();
    },
    jet(on) {
      flames.visible = on;
    },
  };
}

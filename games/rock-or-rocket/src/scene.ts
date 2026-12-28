/**
 * The picture of Rock or Rocket (ADR 0050): a station in the middle and one object at a time around it. Rocks and
 * rockets use the same greys and differ only in shape. Nothing here decides anything. Every effect lasts at most a
 * fifth of a second, and nothing flashes red or fills the screen.
 */
import * as THREE from "three";
import { angleOf, type Kind, type Place } from "./order.ts";

const EFFECT_MS = 200;
const FOV = 40;
/** The shorter side of the screen is this many units; an object is always RADIUS from the middle. */
const ACROSS = 19.5;
const RADIUS = 6.7;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Smooth noise from fixed numbers, so the sky and the rocks look the same everywhere. */
const TABLE = (() => {
  let s = 7;
  return Float32Array.from({ length: 65536 }, () => (s = (s * 16807) % 2147483647) / 2147483647);
})();
const at = (x: number, y: number) => TABLE[((x & 255) << 8) | (y & 255)]!;
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number): number {
  const a = Math.floor(x), b = Math.floor(y), u = smooth(x - a), v = smooth(y - b);
  return (at(a, b) * (1 - u) + at(a + 1, b) * u) * (1 - v) + (at(a, b + 1) * (1 - u) + at(a + 1, b + 1) * u) * v;
}
function layers(x: number, y: number, n: number): number {
  let sum = 0, by = 0.5;
  for (let i = 0; i < n; i++) {
    sum += by * noise(x, y);
    x = x * 2.03 + 17;
    y = y * 2.03 + 9;
    by *= 0.5;
  }
  return sum;
}
function canvasOf(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const sky = () =>
  canvasOf(640, 640, (g, w, h) => {
    const d = g.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const u = x / 72, v = y / 72, bend = layers(u + 3, v + 1, 3), a = layers(u + bend * 2.2, v + bend * 1.6, 5), b = layers(u * 1.3 + 9 + bend, v * 1.3 + 4, 4), c = layers(u * 1.1 + 31, v * 1.1 + bend * 1.5 + 12, 4);
        let rgb = [4, 7, 22];
        const mix = (to: number[], by: number) => (rgb = rgb.map((k, i) => k + (to[i]! - k) * Math.min(1, Math.max(0, by))));
        mix([18, 66, 130], (a - 0.4) * 2);
        mix([40, 150, 180], (a - 0.54) * 2.2);
        mix([150, 50, 130], (b - 0.48) * 2);
        mix([200, 105, 50], (c - 0.52) * 2);
        const i = (y * w + x) * 4, dim = 0.42;
        d.data.set([rgb[0]! * dim, rgb[1]! * dim, rgb[2]! * dim, 255], i);
      }
    g.putImageData(d, 0, 0);
  });
const glow = () =>
  canvasOf(128, 128, (g) => {
    const f = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [p, a] of [[0, 1], [0.25, 0.45], [0.6, 0.1], [1, 0]] as const) f.addColorStop(p, `rgba(255,255,255,${a})`);
    g.fillStyle = f;
    g.fillRect(0, 0, 128, 128);
  });

const HOLLOWS = [[0.3, 0.5, 0.8, 0.38], [-0.6, 0.1, 0.75, 0.3], [0.7, -0.1, 0.6, 0.26], [-0.1, 0.85, 0.4, 0.28], [0.1, -0.2, 0.95, 0.22]].map(([x, y, z, r]) => ({ at: V(x!, y!, z!).normalize(), r: r! }));
function rockShape(detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position!, v = V(0, 0, 0);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 0.8 + layers(v.x * 1.7 + 9, v.y * 1.7 + v.z * 1.9 + 5, 5) * 0.45;
    for (const c of HOLLOWS) {
      const d = v.distanceTo(c.at);
      if (d < c.r) r -= 0.16 * (1 - (d / c.r) ** 2);
      else if (d < c.r * 1.25) r += 0.04;
    }
    v.multiplyScalar(r);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

const GREY = 0xb4b7bd, DARK = 0x868c97;
function rocketShape(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: GREY, roughness: 0.4, metalness: 0.15 }), trim = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.4, metalness: 0.2, side: THREE.DoubleSide });
  const add = (s: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D = g) => {
    const e = new THREE.Mesh(s, m);
    to.add(e);
    return e;
  };
  const turned = (p: Array<[number, number]>) => new THREE.LatheGeometry(new THREE.SplineCurve(p.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(24), 40);
  add(turned([[0.34, -1.15], [0.46, -0.7], [0.52, -0.1], [0.5, 0.4], [0.42, 0.85]]), body);
  add(turned([[0.42, 0.85], [0.3, 1.25], [0.14, 1.55], [0, 1.72]]), trim);
  add(new THREE.CylinderGeometry(0.24, 0.38, 0.3, 32, 1, true), trim).position.y = -1.28;
  const fin = new THREE.Shape();
  fin.moveTo(0, 0.45);
  fin.quadraticCurveTo(0.55, 0.1, 0.62, -0.75);
  fin.quadraticCurveTo(0.35, -0.4, 0, -0.4);
  const cut = new THREE.ExtrudeGeometry(fin, { depth: 0.05, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2, curveSegments: 14 });
  for (let i = 0; i < 4; i++) {
    const turn = new THREE.Group();
    turn.rotation.y = (i * Math.PI) / 2 + 0.5;
    g.add(turn);
    add(cut, trim, turn).position.set(0.42, -0.65, -0.025);
  }
  const ring = add(new THREE.TorusGeometry(0.17, 0.045, 12, 32), trim);
  ring.position.set(0, 0.32, 0.5);
  const pane = add(new THREE.SphereGeometry(0.17, 24, 16), new THREE.MeshStandardMaterial({ color: 0x3c424e, roughness: 0.1 }));
  pane.scale.z = 0.3;
  pane.position.set(0, 0.32, 0.49);
  const flame = add(new THREE.ConeGeometry(0.2, 0.75, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xd9dde4, transparent: true, opacity: 0.75, depthWrite: false }));
  flame.rotation.x = Math.PI;
  flame.position.y = -1.75;
  return g;
}

function stationShape(halo: THREE.Texture): THREE.Group {
  const g = new THREE.Group();
  const pale = new THREE.MeshStandardMaterial({ color: 0xdfe5ee, metalness: 0.3, roughness: 0.38 }), dark = new THREE.MeshStandardMaterial({ color: 0x59627a, metalness: 0.6, roughness: 0.4 }), light = new THREE.MeshBasicMaterial({ color: 0xa9ecff, toneMapped: false });
  const add = (s: THREE.BufferGeometry, m: THREE.Material) => {
    const e = new THREE.Mesh(s, m);
    g.add(e);
    return e;
  };
  add(new THREE.TorusGeometry(1.75, 0.24, 16, 80), pale);
  add(new THREE.TorusGeometry(1.75, 0.05, 8, 80), light).position.z = 0.24;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4, b = add(new THREE.BoxGeometry(0.62, 0.42, 0.62), i % 2 ? pale : dark);
    b.position.set(Math.cos(a) * 1.75, Math.sin(a) * 1.75, 0);
    b.rotation.z = a + Math.PI / 2;
    if (i % 2) {
      const s = add(new THREE.CapsuleGeometry(0.09, 0.75, 4, 10), dark);
      s.position.set(Math.cos(a) * 1.1, Math.sin(a) * 1.1, 0);
      s.rotation.z = a + Math.PI / 2;
    }
  }
  add(new THREE.SphereGeometry(0.78, 40, 28), pale).scale.z = 0.8;
  add(new THREE.TorusGeometry(0.5, 0.07, 12, 48), dark).position.z = 0.5;
  add(new THREE.SphereGeometry(0.36, 28, 20), new THREE.MeshStandardMaterial({ color: 0x0b2a55, metalness: 0.5, roughness: 0.12 })).position.z = 0.42;
  add(new THREE.SphereGeometry(0.11, 16, 12), light).position.z = 0.78;
  const cells = canvasOf(192, 64, (c, w, h) => {
    c.fillStyle = "#173a72";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#8fb0e6";
    c.lineWidth = 1.5;
    for (let x = 0; x <= w; x += 16) c.strokeRect(x, -2, 16, h + 4);
    for (let y = 0; y <= h; y += 16) c.strokeRect(-2, y, w + 4, 16);
  });
  for (const k of [-1, 1]) {
    const arm = add(new THREE.CylinderGeometry(0.06, 0.06, 0.7, 10), dark);
    arm.rotation.z = Math.PI / 2;
    arm.position.x = k * 2.2;
    add(new THREE.BoxGeometry(1.5, 0.8, 0.05), new THREE.MeshStandardMaterial({ map: cells, metalness: 0.3, roughness: 0.35 })).position.x = k * 3.2;
  }
  const shine = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color: 0x2f8fc4, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
  shine.scale.setScalar(8);
  shine.position.z = -1.5;
  g.add(shine);
  g.rotation.set(-0.18, 0.16, 0);
  return g;
}

interface Effect {
  from: number;
  draw: (k: number) => void;
  end: () => void;
}

export class RockScene {
  private readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 200);
  private readonly back: THREE.Mesh;
  private readonly stars: THREE.Points;
  private readonly station: THREE.Group;
  private readonly rock: THREE.Mesh;
  private readonly rocket = rocketShape();
  /** The rocket on its way in, apart from the next one, which may already be there. */
  private readonly docking = this.rocket.clone();
  private readonly pieces: THREE.Mesh[];
  private readonly beam: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private effects: Effect[] = [];
  private now = 0;
  private ratio = Math.min(1.75, window.devicePixelRatio || 1);
  private slow = 0;

  constructor(private readonly mount: HTMLElement, private readonly o: { calm: boolean }) {
    this.gl = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.domElement.setAttribute("aria-hidden", "true"); // the picture; the game's own text carries the meaning
    mount.appendChild(this.gl.domElement);
    const S = this.scene;
    S.add(new THREE.HemisphereLight(0xdfe8ff, 0x26356a, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 3);
    sun.position.set(-9, 16, 14);
    S.add(sun);

    const halo = glow(), far = sky();
    this.back = new THREE.Mesh(new THREE.PlaneGeometry(150, 150), new THREE.MeshBasicMaterial({ map: far, toneMapped: false, depthWrite: false }));
    this.back.position.z = -40;
    const spots = new Float32Array(3 * 900);
    for (let i = 0; i < 900; i++) spots.set([(at(i, 3) - 0.5) * 110, (at(i, 90) - 0.5) * 110, -36], i * 3);
    const dots = new THREE.BufferGeometry();
    dots.setAttribute("position", new THREE.BufferAttribute(spots, 3));
    this.stars = new THREE.Points(dots, new THREE.PointsMaterial({ color: 0xcfe0ff, size: 0.6, map: halo, transparent: true, depthWrite: false, toneMapped: false }));
    this.station = stationShape(halo);
    S.add(this.back, this.stars, this.station);

    const stone = new THREE.MeshStandardMaterial({ color: GREY, roughness: 0.85, metalness: 0.05 });
    this.rock = new THREE.Mesh(rockShape(16), stone);
    this.rock.scale.setScalar(1.4);
    this.rocket.scale.setScalar(1.15);
    const small = rockShape(3), dust = stone.clone();
    dust.transparent = true;
    this.pieces = [[0, 0, 0.6], [0.95, 0.75, 0.42], [-0.35, 1.05, 0.36], [1.2, -0.45, 0.34], [0.1, -1.05, 0.4], [-0.95, 0.45, 0.24], [-0.8, -0.7, 0.28]].map(([x, y, k], i) => {
      const m = new THREE.Mesh(small, dust);
      m.userData = { x, y };
      m.scale.setScalar(k!);
      m.rotation.set(i, i * 1.7, i * 3);
      return m;
    });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1, 10), new THREE.MeshBasicMaterial({ color: 0xaeefff, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.06, 8, 64), new THREE.MeshBasicMaterial({ color: 0xaeefff, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
    const things = [this.rock, this.rocket, this.docking, ...this.pieces, this.beam, this.ring];
    S.add(...things);
    this.resize();
    window.addEventListener("resize", this.resize);
    // Everything is made ready now, so the first rock does not come late.
    this.gl.render(S, this.camera);
    for (const m of things) m.visible = false;
  }

  private spot(p: Place): THREE.Vector3 {
    const a = angleOf(p);
    return V(Math.sin(a) * RADIUS, Math.cos(a) * RADIUS, 0);
  }

  show(kind: Kind, place: Place): void {
    this.rock.visible = this.rocket.visible = false;
    const m = kind === "rock" ? this.rock : this.rocket, p = this.spot(place);
    m.position.copy(p);
    // The same turn for the same place, so nothing about the look says what comes next. Rockets fly home.
    if (kind === "rock") m.rotation.set(0.3 + place, 0.4 + place * 0.7, 0.2);
    else m.rotation.set(0.2, 0, Math.atan2(p.x, -p.y));
    m.scale.setScalar(kind === "rock" ? 1.4 : 1.15);
    m.visible = true;
  }

  /** The object's time is over: a rocket docks, a rock drifts on. */
  leave(kind: Kind): void {
    this.rock.visible = this.rocket.visible = false;
    if (kind !== "rocket") return;
    const m = this.docking, from = this.rocket.position.clone();
    m.position.copy(from);
    m.rotation.copy(this.rocket.rotation);
    m.visible = true;
    this.effects.push({ from: this.now, draw: (k) => (m.position.copy(from).multiplyScalar(1 - k * 0.8), m.scale.setScalar(1.15 * (1 - k * 0.8))), end: () => (m.visible = false) });
  }

  /** A press: the beam always finds the object by itself. */
  press(kind: Kind, place: Place, there: boolean): void {
    const p = this.spot(place), far = p.length() - (there ? 0.6 : 0), mat = this.beam.material as THREE.MeshBasicMaterial;
    this.beam.position.copy(p).setLength(far / 2);
    this.beam.scale.set(1, far, 1);
    this.beam.quaternion.setFromUnitVectors(V(0, 1, 0), p.clone().normalize());
    this.beam.visible = true;
    this.effects.push({ from: this.now, draw: (k) => (mat.opacity = 0.9 * (1 - k)), end: () => (this.beam.visible = false) });
    if (!there) return;
    if (kind === "rock") {
      this.rock.visible = false;
      const dust = this.pieces[0]!.material as THREE.MeshStandardMaterial;
      for (const m of this.pieces) m.visible = true;
      this.effects.push({
        from: this.now,
        draw: (k) => {
          dust.opacity = 1 - k;
          for (const m of this.pieces) m.position.set(p.x + (m.userData.x as number) * (0.7 + k), p.y + (m.userData.y as number) * (0.7 + k), 0.2);
        },
        end: () => this.pieces.forEach((m) => (m.visible = false)),
      });
    } else {
      // The rocket has a shield: nothing happens to it.
      const ring = this.ring.material as THREE.MeshBasicMaterial;
      this.ring.position.copy(p);
      this.ring.visible = true;
      this.effects.push({ from: this.now, draw: (k) => (ring.opacity = 0.7 * (1 - k)), end: () => (this.ring.visible = false) });
    }
  }

  /** A still picture of one object, for the instructions. */
  picture(kind: Kind, px: number): HTMLCanvasElement {
    const out = document.createElement("canvas"), behind = [this.back, this.stars, this.station], eye = new THREE.PerspectiveCamera(FOV, 1, 1, 50), m = kind === "rock" ? this.rock : this.rocket;
    out.width = out.height = px;
    eye.position.z = 6.4;
    this.show(kind, 0);
    m.position.set(0, 0, 0);
    if (kind === "rocket") m.rotation.set(0.2, 0, -0.7);
    for (const b of behind) b.visible = false;
    this.gl.setPixelRatio(1);
    this.gl.setSize(px, px, false);
    this.gl.setClearColor(0x0b1230);
    this.gl.render(this.scene, eye);
    out.getContext("2d")!.drawImage(this.gl.domElement, 0, 0);
    for (const b of behind) b.visible = true;
    m.visible = false;
    this.resize();
    return out;
  }

  clear(): void {
    for (const e of this.effects) e.end();
    this.effects = [];
    this.rock.visible = this.rocket.visible = false;
  }

  draw(ms: number): void {
    this.now += ms;
    const running = this.effects;
    this.effects = [];
    for (const e of running) {
      const k = (this.now - e.from) / EFFECT_MS;
      if (k >= 1) e.end();
      else {
        e.draw(Math.max(0, k));
        this.effects.push(e);
      }
    }
    if (!this.o.calm) {
      const t = this.now / 1000;
      this.back.position.x = Math.sin(t / 40) * 3;
      this.stars.position.x = Math.sin(t / 30) * 1.5;
      this.station.rotation.z = Math.sin(t / 6) * 0.03;
    }
    // Drawing resolution follows what the device manages.
    this.slow = this.slow * 0.97 + (ms > 25 ? 0.03 : 0);
    if (this.slow > 0.4 && this.ratio > 0.75) {
      this.ratio = Math.max(0.75, this.ratio * 0.8);
      this.slow = 0;
      this.resize();
    }
    this.gl.render(this.scene, this.camera);
  }

  private resize = () => {
    const w = Math.max(1, this.mount.clientWidth), h = Math.max(1, this.mount.clientHeight);
    this.gl.setPixelRatio(this.ratio);
    this.gl.setSize(w, h);
    this.camera.aspect = w / h;
    const high = ACROSS * Math.max(1, h / w);
    this.camera.position.set(0, 0, high / 2 / Math.tan((FOV * Math.PI) / 360));
    // A little below the middle, clear of the row at the top.
    this.camera.setViewOffset(w, h, 0, -Math.round(Math.min(w, h) * 0.02), w, h);
    this.back.scale.setScalar(Math.max(1, (this.camera.position.z + 40) / 90));
    this.stars.scale.setScalar(this.back.scale.x);
    this.camera.updateProjectionMatrix();
  };

  destroy(): void {
    window.removeEventListener("resize", this.resize);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const x of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
        (x as THREE.MeshStandardMaterial).map?.dispose();
        x.dispose();
      }
    });
    this.gl.dispose();
    this.gl.domElement.remove();
  }
}

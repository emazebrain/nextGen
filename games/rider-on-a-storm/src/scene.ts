/**
 * Draws the ride with Three.js. It reads the engine and never changes it. The rider stays at the origin and the path
 * is rebuilt around them every frame from the same course time the rules use, so what is seen is what counts.
 */
import * as THREE from "three";
import { HALF_WIDTH, heading, LINE_HALF_WIDTH, lineX, type Helper, type Obstacle } from "./course.ts";
import type { RideEngine } from "./engine.ts";
import type { Thing } from "./settings.ts";
import { alien, buildRider, buildThing, canvasOf, coinTexture, fbm, gate, healingPack, jetPack, meteor, mix, planet, ramp, roadBlock, smooth, sphereMap, texture, V, type Rider } from "./things.ts";

/** Cross-sections of the path: from behind the camera to where it fades out. */
const BACK = -14;
const STEP = 1.1;
const N = 108;
const FOV = 56;
const ITEM_DEPTH = 14;
/** Seconds ahead that tokens and helpers are drawn, once they may be seen at all. */
const VIEW_S = 2.5;
/** Metres a second that things come closer at each speed. */
const metresPerSecond = (kph: number) => 5 + 0.38 * kph;

const NEON: Array<[number, number, number]> = [[0.05, 0.62, 1], [0.38, 0.16, 1], [1, 0.1, 0.5], [1, 0.36, 0.04], [0.08, 0.85, 0.36]];
function neon(at: number, out: Float32Array, i: number) {
  const u = (((at / 9) % 5) + 5) % 5, k = Math.floor(u), c = mix(NEON[k]!, NEON[(k + 1) % 5]!, smooth(u - k));
  out[i] = c[0];
  out[i + 1] = c[1];
  out[i + 2] = c[2];
}

/** A ribbon along the path whose points are rewritten every frame. */
class Ribbon {
  readonly mesh: THREE.Mesh;
  private readonly pos = new Float32Array(N * 6);
  private readonly uv = new Float32Array(N * 4);
  private readonly col: Float32Array | null;
  constructor(material: THREE.Material, private readonly edge: (half: number) => [number, number, number, number], coloured: boolean, order = 0, private readonly flat = false) {
    const g = new THREE.BufferGeometry(), ix: number[] = [];
    for (let i = 0; i < N - 1; i++) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(ix);
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("uv", new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("normal", new THREE.BufferAttribute(Float32Array.from({ length: N * 6 }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    this.col = coloured ? new Float32Array(N * 6) : null;
    if (this.col) g.setAttribute("color", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
  }
  set(i: number, x: number, z: number, h: number, half: number, along: number, at: number) {
    const [o1, y1, o2, y2] = this.edge(half), c = Math.cos(h), s = Math.sin(h), p = i * 6, u = i * 4;
    this.pos[p] = x + c * o1;
    this.pos[p + 1] = y1;
    this.pos[p + 2] = z + s * o1;
    this.pos[p + 3] = x + c * o2;
    this.pos[p + 4] = y2;
    this.pos[p + 5] = z + s * o2;
    // The road's markings keep their place when the path gets narrow; only its edges move in.
    const cut = this.flat ? 0.5 - half / (2 * HALF_WIDTH) : 0;
    this.uv[u] = cut;
    this.uv[u + 1] = along;
    this.uv[u + 2] = 1 - cut;
    this.uv[u + 3] = along;
    if (this.col) {
      neon(at, this.col, p);
      neon(at, this.col, p + 3);
    }
  }
  done() {
    for (const a of ["position", "uv", "color"]) {
      const b = this.mesh.geometry.getAttribute(a) as THREE.BufferAttribute | undefined;
      if (b) b.needsUpdate = true;
    }
  }
}

/** A few copies of one model, handed out as things come into view. */
class Pool {
  private used = 0;
  private readonly all: THREE.Object3D[] = [];
  constructor(private readonly make: () => THREE.Object3D, private readonly to: THREE.Object3D) {}
  begin() {
    this.used = 0;
  }
  next(): THREE.Object3D {
    let o = this.all[this.used++];
    if (!o) {
      o = this.all.length ? this.all[0]!.clone() : this.make();
      this.all.push(o);
      this.to.add(o);
    }
    o.visible = true;
    return o;
  }
  end() {
    for (let i = this.used; i < this.all.length; i++) this.all[i]!.visible = false;
  }
}

export interface SceneOptions {
  /** Less background movement and no leaning camera. */
  calm: boolean;
}

export class RideScene {
  private readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 900);
  /** Things to count are drawn over everything else, so nothing ever hides them. */
  private readonly front = new THREE.Scene();
  private readonly frontCamera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  private readonly sky = new THREE.Group();
  private readonly ribbons: Ribbon[];
  private readonly line: Ribbon;
  private readonly pools: Record<"meteor" | "block" | "alien" | "ramp" | "pack" | "jet", Pool>;
  private readonly coins: THREE.InstancedMesh;
  private readonly shadows: THREE.InstancedMesh;
  private readonly gate = gate();
  private readonly rider: Rider = buildRider();
  private readonly things = new Map<Thing, { small: THREE.Group; big: THREE.Group }>();
  private readonly sparks: { points: THREE.Points; pos: Float32Array; vel: Float32Array; left: number };
  private readonly spinning: THREE.Object3D[] = [];
  // Per frame: where the path is, in metres from the rider
  private readonly px = new Float32Array(N);
  private readonly pz = new Float32Array(N);
  private readonly ph = new Float32Array(N);
  private pace = metresPerSecond(10);
  private along = 0;
  private lastAt = 0;
  private lean = 0;
  private camX = 0;
  private camLook = 0;
  /** 1 while there is a line to follow: the camera then stands still and shows the whole path. */
  private wide = 0;
  private time = 0;
  private shake = 0;
  // Drawing resolution follows what the device manages
  private ratio: number;
  private slow = 0;
  private slowOver = 0;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = V(0, 0, 0);
  private readonly s = V(1, 1, 1);

  constructor(private readonly mount: HTMLElement, private readonly o: SceneOptions) {
    this.ratio = Math.min(1.75, window.devicePixelRatio || 1);
    this.gl = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.gl.autoClear = false;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.08;
    this.gl.domElement.setAttribute("aria-hidden", "true"); // the picture; the game's own text carries the meaning
    mount.appendChild(this.gl.domElement);

    const S = this.scene;
    S.fog = new THREE.Fog(0x0b1030, 45, 100);
    // What shiny things reflect: a blue room with three lamps.
    const room = new THREE.Scene();
    room.background = new THREE.Color(0x1c3f78);
    for (const [c, x, y, z, k] of [[0xffffff, -6, 8, 4, 5], [0x66d8ff, 8, 3, -4, 5], [0xff9f7b, -8, -1, -6, 3]] as const) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(k * 0.6, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(4) }));
      lamp.position.set(x, y, z);
      room.add(lamp);
    }
    const pm = new THREE.PMREMGenerator(this.gl), env = pm.fromScene(room, 0.03).texture;
    pm.dispose();
    for (const x of [S, this.front]) {
      x.environment = env;
      x.environmentIntensity = 0.8;
      const sun = new THREE.DirectionalLight(0xfff4e6, 3);
      sun.position.set(-9, 16, 12);
      x.add(sun);
    }

    this.buildSky();
    S.add(this.sky);

    const road = texture(canvasOf(512, 512, (g, w, h) => {
      g.fillStyle = "#1d2136";
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 1600; i++) {
        g.fillStyle = `rgba(${i % 2 ? "140,180,230" : "0,0,20"},${((i * 37) % 70) / 1000})`;
        g.fillRect((i * 73) % w, (i * 151) % h, 2 + (i % 13), 1);
      }
      g.strokeStyle = "#0b1328";
      g.lineWidth = 5;
      g.strokeRect(0, 0, w, h);
      g.fillStyle = "#cfd6f2";
      g.fillRect(w * 0.345, 120, 7, 270);
      g.fillRect(w * 0.645, 120, 7, 270);
    }));
    road.wrapT = THREE.RepeatWrapping;
    const halo = texture(canvasOf(64, 4, (g) => {
      const f = g.createLinearGradient(0, 0, 64, 0);
      for (const [p, a] of [[0, 0], [0.25, 0.12], [0.44, 0.5], [0.5, 0.9], [0.56, 0.5], [0.75, 0.12], [1, 0]] as const) f.addColorStop(p, `rgba(255,255,255,${a})`);
      g.fillStyle = f;
      g.fillRect(0, 0, 64, 4);
    }));
    const light = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
    const haze = new THREE.MeshBasicMaterial({ map: halo, vertexColors: true, transparent: true, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const under = new THREE.MeshStandardMaterial({ color: 0x3a3f63, metalness: 0.6, roughness: 0.4, side: THREE.DoubleSide });
    this.ribbons = [
      new Ribbon(new THREE.MeshStandardMaterial({ map: road, roughness: 0.4, metalness: 0.45, side: THREE.DoubleSide }), (h) => [-h, 0, h, 0], false, 0, true),
      new Ribbon(under, (h) => [-h, 0, -h, -0.8], false),
      new Ribbon(under, (h) => [h, 0, h, -0.8], false),
      new Ribbon(light, (h) => [-h - 0.09, 0.16, -h + 0.09, 0.16], true),
      new Ribbon(light, (h) => [h - 0.09, 0.16, h + 0.09, 0.16], true),
      new Ribbon(light, (h) => [-h + 0.09, 0.02, -h + 0.09, 0.16], true),
      new Ribbon(light, (h) => [h - 0.09, 0.02, h - 0.09, 0.16], true),
      new Ribbon(haze, (h) => [-h - 1.3, 0.1, -h + 1.3, 0.1], true, 2),
      new Ribbon(haze, (h) => [h - 1.3, 0.1, h + 1.3, 0.1], true, 2),
    ];
    for (const r of this.ribbons) S.add(r.mesh);
    this.line = new Ribbon(new THREE.MeshBasicMaterial({ color: 0xfff3b0, side: THREE.DoubleSide, toneMapped: false }), (h) => [-h, 0.06, h, 0.06], false, 1);
    S.add(this.line.mesh);

    const pool = (make: () => THREE.Object3D) => new Pool(make, S);
    this.pools = { meteor: pool(meteor), block: pool(roadBlock), alien: pool(alien), ramp: pool(ramp), pack: pool(healingPack), jet: pool(jetPack) };
    const face = new THREE.MeshStandardMaterial({ map: coinTexture(), metalness: 0.3, roughness: 0.3, emissive: 0xffffff, emissiveMap: coinTexture(), emissiveIntensity: 0.45 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xffc04a, metalness: 0.9, roughness: 0.2 });
    const coin = new THREE.CylinderGeometry(0.46, 0.46, 0.12, 24);
    coin.rotateY(Math.PI / 2);
    coin.rotateX(Math.PI / 2);
    this.coins = new THREE.InstancedMesh(coin, [rim, face, face], 40);
    const blob = texture(canvasOf(64, 64, (g) => {
      const f = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      f.addColorStop(0, "rgba(0,0,12,.75)");
      f.addColorStop(1, "rgba(0,0,12,0)");
      g.fillStyle = f;
      g.fillRect(0, 0, 64, 64);
    }));
    const flat = new THREE.PlaneGeometry(2, 2);
    flat.rotateX(-Math.PI / 2);
    this.shadows = new THREE.InstancedMesh(flat, new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false }), 60);
    this.shadows.renderOrder = 1;
    for (const m of [this.coins, this.shadows]) {
      m.frustumCulled = false;
      m.count = 0;
      S.add(m);
    }
    this.gate.visible = false;
    S.add(this.gate, this.rider.root);

    const spark = texture(canvasOf(32, 32, (g) => {
      const f = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      f.addColorStop(0, "#fff");
      f.addColorStop(0.4, "rgba(255,255,255,.7)");
      f.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = f;
      g.fillRect(0, 0, 32, 32);
    }));
    const pos = new Float32Array(90), geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffc27a, size: 0.3, map: spark, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    points.visible = false;
    points.frustumCulled = false;
    S.add(points);
    this.sparks = { points, pos, vel: new Float32Array(90), left: 0 };

    this.resize();
    window.addEventListener("resize", this.resize);
  }

  /** Builds the things this ride can show before it starts, so none has to be built while riding. */
  prepare(things: Iterable<Thing>) {
    for (const t of new Set(things)) {
      if (this.things.has(t)) continue;
      const small = buildThing(t), big = small.clone();
      small.visible = big.visible = false;
      this.front.add(small);
      this.scene.add(big);
      this.things.set(t, { small, big });
    }
    this.gl.compile(this.scene, this.camera);
    this.gl.compile(this.front, this.frontCamera);
  }

  /** A burst of sparks and a short shake. */
  crash() {
    const { pos, vel, points } = this.sparks;
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2, r = 2 + (i % 5);
      pos.set([this.rider.root.position.x, 1.2, -1.2], i * 3);
      vel.set([Math.cos(a) * r, 2 + (i % 7), Math.sin(a) * r - 3], i * 3);
    }
    points.visible = true;
    this.sparks.left = 0.7;
    if (!this.o.calm) this.shake = 0.35;
  }

  private buildSky() {
    // Planets, comets and stars far away. None of them has the shape of a thing to count.
    const nebula = sphereMap(512, 256, (cx, cy, v) => {
      // By the point's real place on the sphere, so nothing is drawn out towards the top and bottom.
      const r = Math.sin(v * Math.PI) * 2.6, z = Math.cos(v * Math.PI) * 2.6, x = cx * r + z * 0.8 + 7, y = cy * r + z * 1.5 + 9, warp = fbm(x + 3, y + 1, 3), f = fbm(x + warp * 2.2, y + warp * 1.6, 5), g = fbm(x * 1.3 + 9 + warp, y * 1.3 + 4, 4), o = fbm(x * 1.1 + 31, y * 1.1 + warp * 1.5 + 12, 4);
      let c: [number, number, number] = [4, 8, 26];
      c = mix(c, [18, 66, 130], Math.min(1, Math.max(0, f - 0.38) * 2.3));
      c = mix(c, [40, 170, 190], Math.min(1, Math.max(0, f - 0.52) * 2.6));
      c = mix(c, [190, 60, 150], Math.min(1, Math.max(0, g - 0.46) * 2.2));
      c = mix(c, [235, 120, 50], Math.min(1, Math.max(0, o - 0.5) * 2.4));
      const k = 0.55 + 0.6 * f;
      return [c[0] * k, c[1] * k, c[2] * k];
    });
    let a = 11;
    const R = () => (a = (a * 16807) % 2147483647) / 2147483647;
    const map = texture(canvasOf(2048, 1024, (g, w, h) => {
      g.imageSmoothingQuality = "high";
      g.drawImage(nebula, 0, 0, w, h);
      for (let i = 0; i < 1500; i++) {
        g.fillStyle = `rgba(${200 + ((R() * 55) | 0)},${225 + ((R() * 30) | 0)},255,${0.35 + R() * 0.65})`;
        const v = Math.acos(1 - 2 * R()) / Math.PI, z = R() ** 5 * 1.4 + 0.45;
        g.beginPath();
        g.ellipse(R() * w, v * h, z / Math.max(0.15, Math.sin(v * Math.PI)), z, 0, 0, 7);
        g.fill();
      }
      for (let i = 0; i < 16; i++) {
        const x = 40 + R() * (w - 80), y = (0.25 + R() * 0.35) * h, z = 13 + R() * 13, f = g.createRadialGradient(x, y, 0, x, y, z);
        f.addColorStop(0, "rgba(235,250,255,.95)");
        f.addColorStop(0.12, "rgba(160,215,255,.5)");
        f.addColorStop(1, "rgba(90,160,255,0)");
        g.fillStyle = f;
        g.fillRect(x - z, y - z, 2 * z, 2 * z);
      }
    }));
    const dome = new THREE.Mesh(new THREE.SphereGeometry(600, 40, 24), new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, fog: false, depthWrite: false }));
    dome.renderOrder = -2;
    this.sky.add(dome);
    const at = (deg: number, up: number, r: number) => V(Math.sin((deg * Math.PI) / 180) * r, up, -Math.cos((deg * Math.PI) / 180) * r);
    const planets: Array<[number, number, number, Parameters<typeof planet>]> = [
      [-34, 74, 26, [[52, 40, 130], [196, 150, 230], [0.7, 0.5, 1], 4]],
      [48, 110, 36, [[150, 60, 30], [240, 170, 110], [1, 0.6, 0.3], 5]],
      [96, 60, 30, [[20, 110, 110], [180, 236, 226], [0.3, 1, 0.9], 6]],
      [-100, 100, 40, [[120, 34, 70], [240, 160, 140], [1, 0.4, 0.5], 7]],
      [165, 80, 34, [[30, 60, 150], [150, 190, 240], [0.4, 0.7, 1], 8]],
    ];
    for (const [deg, up, size, args] of planets) {
      const p = planet(...args);
      p.position.copy(at(deg, up, 330));
      p.scale.setScalar(size);
      p.traverse((e) => { const m = (e as THREE.Mesh).material as { fog?: boolean } | undefined; if (m) m.fog = false; });
      this.sky.add(p);
      this.spinning.push(p.children[0]!);
    }
    const tail = texture(canvasOf(450, 150, (g) => {
      const f = g.createLinearGradient(390, 0, 10, 0);
      f.addColorStop(0, "rgba(190,240,255,.85)");
      f.addColorStop(0.3, "rgba(90,180,255,.35)");
      f.addColorStop(1, "rgba(60,120,255,0)");
      g.fillStyle = f;
      g.beginPath();
      g.moveTo(395, 59);
      g.quadraticCurveTo(200, 30, 5, 10);
      g.quadraticCurveTo(190, 95, 395, 91);
      g.fill();
      const q = g.createRadialGradient(395, 75, 0, 395, 75, 35);
      q.addColorStop(0, "#fff");
      q.addColorStop(0.3, "rgba(190,240,255,.9)");
      q.addColorStop(1, "rgba(80,170,255,0)");
      g.fillStyle = q;
      g.fillRect(350, 30, 90, 90);
    }));
    for (const [deg, up, w] of [[8, 175, 90], [-70, 190, 70], [130, 160, 80], [-150, 180, 80]] as const) {
      const c = new THREE.Sprite(new THREE.SpriteMaterial({ map: tail, transparent: true, fog: false, depthWrite: false }));
      c.position.copy(at(deg, up, 420));
      c.scale.set(w, w / 3, 1);
      this.sky.add(c);
    }
  }

  private resize = () => {
    const w = Math.max(1, this.mount.clientWidth), h = Math.max(1, this.mount.clientHeight);
    this.gl.setPixelRatio(this.ratio);
    this.gl.setSize(w, h);
    for (const c of [this.camera, this.frontCamera]) {
      c.aspect = w / h;
      // On a tall screen the view widens, so that the whole path stays in it.
      c.fov = w / h >= 1.2 ? FOV : Math.min(86, FOV + (1.2 - w / h) * 55);
      c.updateProjectionMatrix();
    }
  };

  /** Lowers the drawing resolution on a device that can't keep up. */
  private adapt(ms: number) {
    if (ms > 250) return; // the tab was away
    this.slow += ms;
    if (++this.slowOver < 45) return;
    const mean = this.slow / this.slowOver;
    this.slow = this.slowOver = 0;
    if (mean > 26 && this.ratio > 0.6) {
      this.ratio = Math.max(0.6, this.ratio * 0.8);
      this.resize();
    }
  }

  /** Where the path is at a distance ahead of the rider: place, direction, and a sideways offset. */
  private spot(d: number, off: number, y: number, out: THREE.Vector3): number {
    const f = Math.min(N - 1.001, Math.max(0, (d - BACK) / STEP)), i = Math.floor(f), t = f - i;
    const h = this.ph[i]! + (this.ph[i + 1]! - this.ph[i]!) * t;
    out.set(this.px[i]! + (this.px[i + 1]! - this.px[i]!) * t + Math.cos(h) * off, y, this.pz[i]! + (this.pz[i + 1]! - this.pz[i]!) * t + Math.sin(h) * off);
    return h;
  }

  draw(e: RideEngine, ms: number) {
    this.adapt(ms);
    const dt = Math.min(0.1, ms / 1000);
    this.time += dt;
    const moved = Math.max(0, e.at - this.lastAt);
    if (e.at < this.lastAt) this.along = 0;
    this.lastAt = e.at;
    this.pace += (metresPerSecond(e.speed) - this.pace) * Math.min(1, dt * 3);
    const pace = this.pace, metres = moved * pace;
    this.along += metres;

    // The path, from the direction it has at every moment ahead
    const turns = e.course.turns, h0 = heading(turns, e.at), zero = Math.round(-BACK / STEP);
    this.px[zero] = this.pz[zero] = 0;
    for (let i = 0; i < N; i++) this.ph[i] = heading(turns, e.at + (BACK + i * STEP) / pace) - h0;
    for (let i = zero + 1; i < N; i++) {
      const h = (this.ph[i]! + this.ph[i - 1]!) / 2;
      this.px[i] = this.px[i - 1]! + Math.sin(h) * STEP;
      this.pz[i] = this.pz[i - 1]! - Math.cos(h) * STEP;
    }
    for (let i = zero - 1; i >= 0; i--) {
      const h = (this.ph[i]! + this.ph[i + 1]!) / 2;
      this.px[i] = this.px[i + 1]! - Math.sin(h) * STEP;
      this.pz[i] = this.pz[i + 1]! + Math.cos(h) * STEP;
    }
    for (let i = 0; i < N; i++) {
      const d = BACK + i * STEP, at = e.at + d / pace, half = e.halfWidthAt(at);
      for (const r of this.ribbons) r.set(i, this.px[i]!, this.pz[i]!, this.ph[i]!, half, (this.along + d) / 8, at);
    }
    for (const r of this.ribbons) r.done();
    const line = e.course.line, on = e.segment.kind === "line" && line;
    this.line.mesh.visible = !!on;
    if (on) {
      for (let i = 0; i < N; i++) {
        const at = e.at + (BACK + i * STEP) / pace, x = lineX(on, at), h = this.ph[i]!;
        // Beyond the end of the opening it has no width.
        this.line.set(i, this.px[i]! + Math.cos(h) * x, this.pz[i]! + Math.sin(h) * x, h, at > on.to ? 0 : 0.17, 0, at);
      }
      this.line.done();
    }

    this.sky.rotation.y = h0 * (this.o.calm ? 0.3 : 1);
    for (const p of this.spinning) p.rotation.y += dt * 0.01;

    this.drawRider(e, dt, metres);
    this.drawPath(e, pace);
    this.drawThings(e, h0);
    this.drawSparks(dt);

    // Camera: behind and above the rider, following half of the way sideways and looking a little into the turn
    const k = Math.min(1, dt * 5), ahead = this.spot(16, 0, 0, this.v) && this.v.x;
    // While following the line the picture stands still, so that only the line and the rider move across it.
    this.wide = on ? 1 : Math.max(0, this.wide - dt);
    const still = 1 - this.wide;
    this.camX += (e.x * 0.55 * still - this.camX) * k;
    this.camLook += (((ahead || 0) * 0.45 + e.x * 0.3) * still - this.camLook) * k;
    // On a tall screen the camera steps back until the wide path fits.
    const seen = Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect * 9.4, back = 1 + (Math.max(1, (LINE_HALF_WIDTH + 0.4) / seen) - 1) * this.wide;
    this.shake = Math.max(0, this.shake - dt);
    const jolt = this.shake ? Math.sin(this.time * 70) * this.shake * 0.35 : 0;
    this.camera.position.set(this.camX, 4.7 * back + jolt, 8.4 * back);
    this.camera.lookAt(this.camLook, 1.6, -12);
    if (!this.o.calm) this.camera.rotateZ(this.lean * 0.1);
    this.gl.clear();
    this.gl.render(this.scene, this.camera);
    this.gl.clearDepth();
    this.gl.render(this.front, this.frontCamera);
  }

  private drawRider(e: RideEngine, dt: number, metres: number) {
    const r = this.rider.root;
    const turning = heading(e.course.turns, e.at + 0.25) - heading(e.course.turns, e.at);
    const steer = Math.max(-1, Math.min(1, e.phase === "ride" ? e.vx / 8 : 0));
    this.lean += (steer * 0.32 + turning * 0.9 - this.lean) * Math.min(1, dt * 8);
    const air = e.airborne ? Math.sin(((e.at - e.airFrom) / (e.airUntil - e.airFrom)) * Math.PI) * 1.9 : 0;
    r.position.set(e.x, air, 0);
    r.rotation.order = "YXZ";
    r.rotation.set(e.airborne ? Math.cos(((e.at - e.airFrom) / (e.airUntil - e.airFrom)) * Math.PI) * 0.3 : 0, -this.lean * 0.8, -this.lean);
    this.rider.pedal(metres);
    this.rider.jet(e.at < e.jetUntil);
  }

  private drawPath(e: RideEngine, pace: number) {
    const seg = e.segment, warn = e.settings.warn_s, P = this.pools;
    for (const p of Object.values(P)) p.begin();
    let coins = 0, blobs = 0;
    const blob = (x: number, z: number, r: number) => {
      if (blobs >= 60) return;
      this.m4.compose(this.v.set(x, 0.03, z), this.q.identity(), this.s.set(r, 1, r));
      this.shadows.setMatrixAt(blobs++, this.m4);
    };
    const place = (o: THREE.Object3D, at: number, x: number, y: number, r: number, view: number) => {
      const h = this.spot((at - e.at) * pace, x, y, o.position);
      o.rotation.y = -h;
      // It grows into view instead of popping up.
      o.scale.setScalar(Math.min(1, Math.max(0.01, (view - (at - e.at)) * 5)));
      blob(o.position.x, o.position.z, r);
      return o;
    };
    const near = (at: number, view: number) => at <= seg.to + 1e-6 && at >= seg.from && at - e.at < view && (at - e.at) * pace > -9;
    if (e.phase === "ride") {
      e.course.obstacles.forEach((o: Obstacle) => {
        if (!near(o.at, warn) || !e.inView(o) || e.isTaken(o)) return;
        const m = place(P[o.type].next(), o.at, e.obstacleX(o), 0, o.type === "block" ? 1.6 : 1.3, warn);
        if (o.type === "meteor") m.children[0]!.rotation.set(0.3, o.id, 0.2);
        else if (o.type === "alien") m.position.y = 0.12 + Math.abs(Math.sin(this.time * 4 + o.id)) * 0.25;
      });
      e.course.helpers.forEach((h: Helper) => {
        if (!near(h.at, VIEW_S) || e.at < h.from || e.isTaken(h) && h.type !== "ramp" || Math.abs(h.x) > e.halfWidthAt(h.at) - 0.2) return;
        const m = place(P[h.type].next(), h.at, h.x, h.type === "ramp" ? 0 : 0.1 + Math.sin(this.time * 2.4) * 0.1, 1, Math.min(VIEW_S, h.at - h.from));
        if (h.type !== "ramp") m.rotation.y += this.time * 1.4;
      });
      for (const t of e.course.tokens) {
        if (coins >= 40 || !near(t.at, VIEW_S) || e.at < t.from || e.isTaken(t) || Math.abs(t.x) > e.halfWidthAt(t.at) - 0.3) continue;
        const h = this.spot((t.at - e.at) * pace, t.x, 0.95, this.v), k = Math.min(1, Math.max(0.01, (Math.min(VIEW_S, t.at - t.from) - (t.at - e.at)) * 5));
        this.q.setFromAxisAngle(UP, -h + Math.sin(this.time * 2 + t.at) * 0.5);
        blob(this.v.x, this.v.z, 0.5);
        this.spot((t.at - e.at) * pace, t.x, 0.95, this.v);
        this.m4.compose(this.v, this.q, this.s.set(k, k, k));
        this.coins.setMatrixAt(coins++, this.m4);
      }
    }
    blob(e.x, 0.1, 0.9);
    for (const p of Object.values(P)) p.end();
    this.coins.count = coins;
    this.shadows.count = blobs;
    this.coins.instanceMatrix.needsUpdate = this.shadows.instanceMatrix.needsUpdate = true;

    // The pit stop's gate, at the end of the sprint
    const d = (seg.to - e.at) * pace;
    this.gate.visible = seg.question && (d < 85 || e.phase === "pit");
    if (this.gate.visible) this.gate.rotation.y = -this.spot(e.phase === "pit" ? 12 : d + 12, 0, -0.4, this.gate.position);
  }

  private drawThings(e: RideEngine, h0: number) {
    for (const t of this.things.values()) t.small.visible = t.big.visible = false;
    const intro = e.introduced(), seg = e.segment;
    if (intro) {
      const big = this.things.get(intro)?.big, t = e.at - seg.from;
      if (big) {
        big.visible = true;
        this.spot(13, 0, 2.7, big.position);
        big.scale.setScalar(1.3 * Math.min(1, t * 5, Math.max(0.01, (e.settings.intro_s - t) * 5)));
        big.rotation.y = Math.sin(this.time * 1.6) * 0.5;
      }
    }
    const tall = Math.tan((this.frontCamera.fov * Math.PI) / 360) * ITEM_DEPTH, wide = tall * this.frontCamera.aspect;
    for (const i of e.items()) {
      const m = this.things.get(i.thing)?.small;
      if (!m) continue;
      m.visible = true;
      // It drifts against the turn like the rest of the sky, but never leaves its quarter.
      const drift = Math.max(-1, Math.min(1, -(h0 - heading(e.course.turns, i.from)) * 2.2)) * (this.o.calm ? 0.3 : 1);
      m.position.set(i.x * wide + drift * Math.min(1, wide * 0.09), i.y * tall, -ITEM_DEPTH);
      const k = Math.min(1, (e.at - i.from) * 7 + 0.05, Math.max(0.01, (i.to - e.at) * 7));
      m.scale.setScalar(k * Math.min(1.05, wide * 0.13));
      m.rotation.y = Math.sin(this.time * 0.9 + i.from) * 0.25;
    }
  }

  private drawSparks(dt: number) {
    const s = this.sparks;
    if (s.left <= 0) return;
    s.left -= dt;
    for (let i = 0; i < 30; i++) {
      s.vel[i * 3 + 1]! -= 14 * dt;
      for (let k = 0; k < 3; k++) s.pos[i * 3 + k]! += s.vel[i * 3 + k]! * dt;
    }
    (s.points.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (s.points.material as THREE.PointsMaterial).opacity = Math.max(0, s.left / 0.7);
    s.points.visible = s.left > 0;
  }

  destroy() {
    window.removeEventListener("resize", this.resize);
    for (const root of [this.scene, this.front])
      root.traverse((o) => {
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
const UP = V(0, 1, 0);

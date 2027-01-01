/** Draws the race: the canyon, the cars, the light and the dust. It reads the engine and never changes it. */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { seeded } from "@emb/game-sdk/random";
import { ANIMAL_KINDS, type AnimalKind, type Obstacle, type ObstacleKind, type RaceEngine, type RaceEvent } from "../engine.ts";
import type { RaceSettings } from "../config.ts";
import type { Road } from "../road.ts";
import { buildAnimals, FLIES_AT, type Creature } from "./animals.ts";
import { bake } from "./bake.ts";
import { buildCar, buildFlames, type CarParts } from "./car.ts";
import { makeDust } from "./dust.ts";
import { installHaze, makeSky, SUN } from "./light.ts";
import { buildObstacles, buildSign } from "./props.ts";
import { surfaces } from "./surfaces.ts";
import { buildWorld, type World } from "./world.ts";

/** From light to heavy. The scene moves between them by itself, by how fast this computer draws. */
const QUALITY = [
  { scale: 0.7, ao: false, bloom: false, shadow: 1024, dust: 0.45 },
  { scale: 0.9, ao: false, bloom: true, shadow: 2048, dust: 0.8 },
  { scale: 1, ao: false, bloom: true, shadow: 3072, dust: 1 },
  { scale: 1.25, ao: true, bloom: true, shadow: 4096, dust: 1 },
] as const;
const RICH = { low: 0.25, medium: 0.7, high: 1 } as const, AIR = { low: 0.35, medium: 0.8, high: 1.2 } as const, SHAKE = { off: 0, low: 0.5, normal: 1 } as const;
const RIVAL_PAINT: ReadonlyArray<[number, number, number]> = [[0.58, 0.4, 0.22], [0.1, 0.06, 0.045], [0.62, 0.24, 0.03], [0.5, 0.33, 0.06], [0.28, 0.1, 0.05]];

/** A car as it is drawn: softer than the engine's numbers. */
interface Drawn {
  parts: CarParts;
  y: number | null;
  nose: number;
  v: number;
}
export class RaceScene {
  private readonly gl: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 0.3, 3200);
  private readonly composer: EffectComposer;
  private readonly ao: GTAOPass;
  private readonly bloom: UnrealBloomPass;
  private readonly sky = makeSky();
  private readonly sun = new THREE.DirectionalLight(new THREE.Color(1, 0.66, 0.36), 5.4);
  private readonly time = { value: 0 };
  private readonly world: World;
  private readonly hero: Drawn;
  private readonly rivals: Drawn[];
  private readonly flames: ReturnType<typeof buildFlames>;
  private readonly dust = makeDust(520);
  private readonly signs: Array<ReturnType<typeof buildSign>>;
  private readonly makeThing: Record<ObstacleKind, () => THREE.Object3D>;
  private readonly things = new Map<number, THREE.Object3D>();
  private readonly spare: Record<ObstacleKind, THREE.Object3D[]> = { rock: [], barrel: [], wheel: [] };
  private readonly animals: Record<AnimalKind, Creature>;
  private readonly size: ResizeObserver;
  private quality = 1;
  private recent: number[] = [];
  private settle = 30;
  private raised = false;
  private cam = { yaw: 0, y: 0, x: 0, fresh: true };
  private owed = 0;
  private sputter = 0;
  private lastV = 0;

  constructor(private readonly mount: HTMLElement, private readonly settings: RaceSettings, private readonly road: Road, pictures: [HTMLCanvasElement, HTMLCanvasElement], half: number, private readonly calm: boolean, private readonly fixedQuality?: number) {
    installHaze();
    const gl = (this.gl = new THREE.WebGLRenderer({ powerPreference: "high-performance", antialias: false })), scene = this.scene;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 0.92;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    gl.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;visibility:hidden";
    gl.domElement.setAttribute("aria-hidden", "true");
    mount.append(gl.domElement);
    scene.fog = new THREE.FogExp2(0xc07038, 0.0029);
    // Light from the sky, without the sun's disc, which is a light of its own.
    const disc = (this.sky.material as THREE.ShaderMaterial).uniforms.disc!, only = new THREE.Scene(), under = new THREE.Mesh(new THREE.CircleGeometry(50, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.34, 0.15, 0.06) }));
    disc.value = 0;
    under.position.y = -3;
    only.add(this.sky, under);
    const light = new THREE.PMREMGenerator(gl);
    scene.environment = light.fromScene(only, 0.02, 0.1, 100).texture;
    scene.environmentIntensity = 0.8;
    light.dispose();
    disc.value = 1;
    scene.add(this.sky);
    this.sun.castShadow = true;
    Object.assign(this.sun.shadow.camera, { left: -62, right: 62, top: 62, bottom: -62, near: 1, far: 620 }); // physical-ok: the edges of a shadow's picture
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    scene.add(this.sun, this.sun.target);

    const mat = surfaces(bake(gl)), time = this.time;
    this.world = buildWorld(scene, road, mat, time, RICH[settings.scenery]);
    const car = (paint: THREE.Color, flag: THREE.Color | null, seed: number): Drawn => {
      const parts = buildCar(mat, time, paint, flag, seed);
      parts.group.rotation.order = "YXZ";
      scene.add(parts.group);
      return { parts, y: null, nose: 0, v: 0 };
    };
    this.hero = car(new THREE.Color(0.46, 0.055, 0.02), null, 5);
    this.flames = buildFlames(time);
    this.hero.parts.group.add(this.flames.mesh);
    this.rivals = RIVAL_PAINT.slice(0, settings.rivals).map((c, i) => car(new THREE.Color(...c), new THREE.Color(0.6, 0.04, 0.02), 11 + i));
    scene.add(this.dust.mesh);
    this.signs = [0, 1].map(() => buildSign(mat, pictures, half));
    for (const s of this.signs) scene.add(s.group);
    this.makeThing = buildObstacles(mat, seeded(21));
    this.animals = buildAnimals();
    for (const k of ANIMAL_KINDS) {
      this.animals[k].group.visible = false;
      this.animals[k].group.rotation.order = "YXZ";
      scene.add(this.animals[k].group);
    }

    this.composer = new EffectComposer(gl, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(scene, this.camera));
    const ao = (this.ao = new GTAOPass(scene, this.camera, 4, 4));
    ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.25, samples: 12 });
    // Contact shadows stop about 150 m away; beyond that they only left black specks on the skyline.
    ao.gtaoMaterial.fragmentShader = ao.gtaoMaterial.fragmentShader.replace("depth >= 1.0", "depth >= 0.998");
    // Dust, flames and sky throw no contact shadows.
    const own = ao as unknown as { overrideVisibility: () => void; restoreVisibility: () => void }, air = [this.dust.mesh, this.flames.mesh, this.sky];
    const hide = own.overrideVisibility.bind(ao), back = own.restoreVisibility.bind(ao);
    own.overrideVisibility = () => {
      hide();
      for (const o of air) o.visible = false;
    };
    own.restoreVisibility = () => {
      back();
      for (const o of air) o.visible = true;
    };
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.26, 0.6, 1.25);
    this.composer.addPass(ao);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.setQuality(fixedQuality ?? 1);
    this.size = new ResizeObserver(() => this.resize());
    this.size.observe(mount);
  }

  /** Gets every material ready before the first picture, so that nothing stutters the first time it appears. */
  async prepare(engine: RaceEngine): Promise<void> {
    const shown = [...this.signs.map((s) => s.group), ...ANIMAL_KINDS.map((k) => this.animals[k].group), this.world.finish];
    for (const k of ["rock", "barrel", "wheel"] as const) {
      const o = this.makeThing[k]();
      this.scene.add(o);
      this.spare[k].push(o);
    }
    for (const o of shown) o.visible = true;
    this.signs[0]!.show(0);
    this.signs[1]!.show(1);
    this.draw(engine, 1 / 60, false);
    for (const o of shown) o.visible = true;
    await this.gl.compileAsync(this.scene, this.camera);
    for (const s of this.signs) s.show(null);
    for (const o of shown) o.visible = false;
    this.draw(engine, 1 / 60);
    // Some graphics cards show a half-made canvas as black squares, so it stays unseen until its first whole picture.
    this.gl.domElement.style.visibility = "";
  }

  private resize() {
    const q = QUALITY[this.quality]!, w = Math.max(1, this.mount.clientWidth), h = Math.max(1, this.mount.clientHeight), most = Math.sqrt((this.quality === 3 ? 4.2e6 : 2.6e6) / (w * h)), ratio = Math.min(Math.min(devicePixelRatio || 1, 1.25) * q.scale, most);
    this.gl.setPixelRatio(ratio);
    this.gl.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  private setQuality(i: number) {
    this.quality = i;
    const q = QUALITY[i]!, shadow = this.sun.shadow;
    this.ao.enabled = q.ao;
    this.bloom.enabled = q.bloom;
    this.dust.amount = q.dust * AIR[this.settings.scenery];
    if (shadow.mapSize.x !== q.shadow) {
      shadow.mapSize.set(q.shadow, q.shadow);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this.resize();
  }
  /** One real picture took `ms`. Goes down when the race stutters, and up once when there is plenty to spare. */
  pace(ms: number): void {
    if (this.fixedQuality !== undefined || ms > 400 || this.settle-- > 0) return;
    this.recent.push(ms);
    const all = this.recent.reduce((a, b) => a + b, 0);
    if (all < 1500) return;
    const fps = (1000 * this.recent.length) / all;
    this.recent = [];
    if (fps < 48 && this.quality > 0) {
      this.raised = true;
      this.settle = 20;
      this.setQuality(this.quality - 1);
    } else if (fps >= 58 && this.quality < 3 && !this.raised) {
      this.settle = 20;
      this.setQuality(this.quality + 1);
    }
  }
  /** The camera stands behind the car at once, for a race that starts again. */
  restart(): void {
    this.cam.fresh = true;
    this.hero.y = null;
    for (const r of this.rivals) r.y = null;
    for (const [id, o] of this.things) this.putAway(id, o);
  }

  event(e: RaceEvent): void {
    if (e.type === "sputter") this.sputter = 1;
    if (e.type !== "crash") return;
    const o = e.obstacle, p = this.road.beside(o.s, o.u), y = this.road.ground(o.s, o.u), r = () => Math.random() - 0.5;
    for (let i = 0; i < 22; i++) this.dust.puff(p.x, y + 0.5, p.z, r() * 11, Math.random() * 5, r() * 11, 0.8, 3, 1.2, 0.35);
  }

  /** Where an animal is across the picture: 0 is the left edge, 1 the right one. */ // physical-ok: a place on the screen
  across(e: RaceEngine): number | null {
    if (!e.animal) return null;
    const p = this.road.beside(e.animal.s, e.animal.u), v = new THREE.Vector3(p.x, this.camera.position.y, p.z).project(this.camera);
    return Math.max(0, Math.min(1, 0.5 + v.x / 2));
  }

  draw(e: RaceEngine, seconds: number, render = true): void {
    // A tab that was away comes back without a jump in the dust.
    for (let left = Math.min(0.25, seconds); left > 1e-4; left -= 0.034) this.tick(e, Math.min(left, 0.034));
    if (render) this.composer.render();
  }

  private tick(e: RaceEngine, dt: number) {
    const d = e.car;
    this.time.value += dt;
    const t = this.time.value, hero = this.hero;
    this.world.follow(d.s, d.x, d.z);
    hero.nose += (((d.v - this.lastV) / dt) * 0.0035 - hero.nose) * Math.min(1, dt * 6);
    this.lastV = d.v;
    this.place(hero, d.x, d.z, d.yaw, d.s, d.v, d.steer, d.steer * 0.045 * Math.min(1, d.v / 25) + (this.calm ? 0 : d.knock * 0.05 * Math.sin(t * 20)), dt);
    this.flames.power.value = d.boost;
    this.rivals.forEach((r, i) => {
      const q = e.rivals[i];
      r.parts.group.visible = q !== undefined;
      if (!q) return;
      const p = this.road.at(q.s), at = this.road.beside(q.s, q.u), on = this.road.beside(q.s + 6, q.u + Math.max(-1.5, Math.min(1.5, (q.lane - q.u) * 0.4)));
      this.place(r, at.x, at.z, q.v > 1 ? Math.atan2(at.x - on.x, at.z - on.z) : Math.atan2(-p.tx, -p.tz), q.s, q.v, 0, 0, dt);
    });
    this.drawSigns(e);
    this.drawThings(e, dt);
    this.drawAnimal(e, t);
    const line = e.finishAt !== null;
    if (this.world.finish.visible !== line) {
      this.world.finish.visible = line;
      if (line) this.stand(this.world.finish, e.finishAt!, 0);
    }
    this.scene.updateMatrixWorld();
    this.raiseDust(e, dt);
    this.dust.update(dt, this.camera.position);
    this.look(e, dt);
  }

  private stand(o: THREE.Object3D, s: number, u: number, lift = 0) {
    const p = this.road.at(s), at = this.road.beside(s, u);
    o.position.set(at.x, (u ? this.road.ground(s, u) : p.y) + lift, at.z);
    o.rotation.y = Math.atan2(-p.tx, -p.tz);
  }
  /** Stands a car on the ground with all four wheels. */
  private place(c: Drawn, x: number, z: number, yaw: number, s: number, v: number, steer: number, lean: number, dt: number) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), h = (a: number, b: number) => {
      const n = this.road.locate(x + fx * a - fz * b, z + fz * a + fx * b, s);
      return this.road.ground(n.s, n.u);
    };
    const fl = h(1.42, -0.95), fr = h(1.42, 0.95), rl = h(-1.28, -0.98), rr = h(-1.28, 0.98), y = (fl + fr + rl + rr) / 4, pitch = Math.atan2((fl + fr - rl - rr) / 2, 2.7), roll = Math.atan2((fl + rl - fr - rr) / 2, 1.93), g = c.parts.group, k = Math.min(1, dt * 11);
    c.y = c.y === null ? y : c.y + (y - c.y) * Math.min(1, dt * 16);
    c.v = v;
    g.position.set(x, c.y, z);
    g.rotation.y = yaw;
    g.rotation.x += (pitch * 0.9 + c.nose - g.rotation.x) * k;
    g.rotation.z += (roll * 0.9 + lean - g.rotation.z) * k;
    for (const w of c.parts.wheels) {
      w.spin.rotation.x -= (v / w.r) * dt;
      if (w.front) w.turn.rotation.y = -steer * 0.38;
      w.turn.position.y = w.y + 0.02 * Math.sin(this.time.value * 23 + w.x * 5 + w.z) * Math.min(1, v / 20);
    }
  }

  private drawSigns(e: RaceEngine) {
    const near = e.signs.filter((x) => x.s > e.car.s - 12);
    this.signs.forEach((b, i) => {
      const s = near[i] ?? null;
      b.group.visible = s !== null;
      if (!s) return;
      b.show(s.picture);
      // The frame rises out of the haze; it stands long before the picture shows.
      const up = Math.min(1, (e.time - s.standsAt) / 0.9);
      this.stand(b.group, s.s, 0, -13 * (1 - up) ** 2);
    });
  }
  private drawThings(e: RaceEngine, dt: number) {
    const live = new Set<number>();
    for (const o of e.obstacles) {
      live.add(o.id);
      let m = this.things.get(o.id);
      if (!m) {
        m = this.spare[o.kind].pop();
        if (!m) this.scene.add((m = this.makeThing[o.kind]()));
        m.userData.kind = o.kind;
        m.scale.setScalar(o.r);
        m.rotation.set(0, 0, 0);
        m.rotation.order = "YXZ";
        this.things.set(o.id, m);
      }
      m.visible = true;
      this.roll(m, o, dt);
    }
    for (const [id, m] of this.things) if (!live.has(id)) this.putAway(id, m);
    for (const k of Object.values(this.spare)) for (const m of k) m.visible = false;
  }
  private roll(m: THREE.Object3D, o: Obstacle, dt: number) {
    const was = (m.userData.u as number | undefined) ?? o.u, moved = o.u - was;
    m.userData.u = o.u;
    this.stand(m, o.s, o.u || 0.001, o.r * 0.9);
    m.rotation.z -= moved / o.r;
    if (Math.abs(moved) > 1.5 * dt && Math.random() < dt * 30 * this.dust.amount) this.dust.puff(m.position.x, m.position.y - o.r * 0.6, m.position.z, 0, 1, 0, 0.9, 2.4, 1.1, 0.24);
  }
  private putAway(id: number, m: THREE.Object3D) {
    m.visible = false;
    delete m.userData.u;
    this.spare[m.userData.kind as ObstacleKind].push(m);
    this.things.delete(id);
  }
  private drawAnimal(e: RaceEngine, t: number) {
    for (const k of ANIMAL_KINDS) {
      const c = this.animals[k], a = e.animal?.kind === k ? e.animal : null;
      c.group.visible = a !== null;
      if (!a) continue;
      this.stand(c.group, a.s, a.u, FLIES_AT[k] + (k === "vulture" ? 0.35 * Math.sin(t * 2) : 0));
      // It runs along, and turns away at the end.
      c.group.rotation.y += (a.side === "R" ? 1 : -1) * (0.1 - 0.9 * Math.max(0, a.k - 1) * 4);
      c.run(t);
      if (k !== "vulture" && Math.random() < 0.25 * this.dust.amount) this.dust.puff(c.group.position.x, c.group.position.y + 0.2, c.group.position.z, 0, 0.7, 0, 0.5, 1.8, 0.8, 0.2);
    }
  }

  private raiseDust(e: RaceEngine, dt: number) {
    const d = e.car, r = () => Math.random() - 0.5, q = new THREE.Vector3();
    this.sputter = Math.max(0, this.sputter - dt * 0.9);
    this.owed += dt * 34 * this.dust.amount;
    const trail = (c: Drawn, heavy: number) => {
      const g = c.parts.group, v = c.v;
      if (v < 4 || !g.visible) return;
      for (const i of [0, 1]) {
        q.set(c.parts.wheels[i]!.x, 0.15, 1.75).applyMatrix4(g.matrixWorld);
        const fx = -Math.sin(g.rotation.y), fz = -Math.cos(g.rotation.y);
        this.dust.puff(q.x + r() * 0.5, q.y + 0.1, q.z + r() * 0.5, fx * v * 0.32 + r() * 3, 0.9 + Math.random() * 1.6, fz * v * 0.32 + r() * 3, 0.7 + Math.random() * 0.5, 3.1 + Math.random() * 2.2, 1.1 + Math.random() * 0.9, (0.2 + 0.2 * heavy) * Math.min(1, v / 40));
      }
    };
    while (this.owed > 1) {
      this.owed--;
      trail(this.hero, Math.min(1, Math.abs(d.slide) + 0.5 * d.boost));
      this.rivals.forEach((c, i) => Math.abs((e.rivals[i]?.s ?? -999) - d.s) < 130 && trail(c, 0.45));
      if (this.sputter > 0) {
        q.set(0, 0.5, 2.6).applyMatrix4(this.hero.parts.group.matrixWorld);
        this.dust.puff(q.x, q.y, q.z, d.vx * 0.7 + r() * 2, 1.4, d.vz * 0.7 + r() * 2, 0.5, 2.2, 0.9, 0.4 * this.sputter);
      }
      if (Math.random() < 0.05) {
        const s = d.s + 20 + Math.random() * 90, u = (Math.random() - 0.5) * 40, p = this.road.beside(s, u);
        this.dust.puff(p.x, this.road.ground(s, u) + 0.6, p.z, -3 - Math.random() * 3, 0.1, 2, 5, 2.5, 5, 0.1);
      }
    }
  }

  private look(e: RaceEngine, dt: number) {
    const d = e.car, c = this.cam, heroY = this.hero.parts.group.position.y, way = d.v > 3 ? Math.atan2(-d.vx, -d.vz) : d.yaw;
    // The camera trails the way the car is going, so a slide shows the side of the car.
    if (c.fresh) Object.assign(c, { yaw: way, y: heroY, x: 0, fresh: false });
    c.yaw += Math.atan2(Math.sin(way - c.yaw), Math.cos(way - c.yaw)) * Math.min(1, dt * 5);
    c.y += (heroY - c.y) * Math.min(1, dt * 7);
    c.x += (d.steer * 0.5 - c.x) * Math.min(1, dt * 3);
    const t = this.time.value, fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw), dist = 7.3 + 0.8 * d.boost, much = this.calm ? 0 : SHAKE[this.settings.shake], shake = much * (0.012 * Math.min(1, d.v / 50) + 0.05 * d.knock), cam = this.camera;
    cam.position.set(d.x - fx * dist - fz * c.x, c.y + 3.15 + shake * Math.sin(t * 31), d.z - fz * dist + fx * c.x);
    cam.lookAt(d.x + fx * 9, c.y + 1.75 + (this.road.at(d.s + 30).y - heroY) * 0.22, d.z + fz * 9);
    cam.fov += (58 + 7 * Math.min(1, d.v / 46) + (this.calm ? 0 : 9 * (1 - 46 / Math.max(46, d.v))) + (this.calm ? 0 : 5 * d.boost) - cam.fov) * Math.min(1, dt * 3);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.sky.position.copy(cam.position);
    // Shadows follow the car in whole steps, so their edges do not crawl.
    const sun = this.sun, across = new THREE.Vector3().crossVectors(SUN, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(across, SUN).normalize(), on = new THREE.Vector3(d.x + fx * 40, heroY, d.z + fz * 40), px = 124 / sun.shadow.mapSize.x;
    sun.target.position.set(0, 0, 0).addScaledVector(across, Math.round(on.dot(across) / px) * px).addScaledVector(up, Math.round(on.dot(up) / px) * px).addScaledVector(SUN, on.dot(SUN));
    sun.position.copy(sun.target.position).addScaledVector(SUN, 300);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  destroy(): void {
    this.size.disconnect();
    this.composer.dispose();
    this.gl.dispose();
    this.gl.domElement.remove();
  }
}

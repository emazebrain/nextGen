/**
 * What the scenes of the racing games share (ADR 0074): the camera, the light, the quality that follows the computer, and
 * where everything stands. A world gives it a look and its things. It reads the engine and never changes it.
 */
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { RaceSettings } from "./config.ts";
import type { Creature } from "./creature.ts";
import type { Animal, Obstacle, RaceEngine, RaceEvent } from "./engine.ts";
import type { Scene } from "./game.ts";
import { installHaze } from "./haze.ts";
import type { Puffs } from "./puffs.ts";
import type { Road } from "./road.ts";
import type { BoardSign } from "./sign.ts";
import type { World } from "./terrain.ts";

/** From light to heavy. The scene moves between them by itself, by how fast this computer draws. */
const QUALITY = [
  { scale: 0.7, ao: false, bloom: false, shadow: 1024, dust: 0.45 },
  { scale: 0.9, ao: false, bloom: true, shadow: 2048, dust: 0.8 },
  { scale: 1, ao: false, bloom: true, shadow: 3072, dust: 1 },
  { scale: 1.25, ao: true, bloom: true, shadow: 4096, dust: 1 },
] as const;
export const RICH = { low: 0.25, medium: 0.7, high: 1 } as const, AIR = { low: 0.35, medium: 0.8, high: 1.2 } as const, SHAKE = { off: 0, low: 0.5, normal: 1 } as const;

export interface Look {
  /** GLSL: `SUN` and `haze(direction)`. */
  air: string;
  /** Where the sun stands. */
  sun: THREE.Vector3;
  sunLight: THREE.Color;
  sunPower: number;
  sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Light thrown back from below. */
  below: THREE.Color;
  skyPower: number;
  haze: number;
  exposure: number;
  /** How far the vehicle leans into a bend; below zero it leans out. */
  lean: number;
  /** Where the camera stands, in metres behind and above the vehicle. */
  camera: { back: number; up: number };
}
/** A vehicle as it is drawn: softer than the engine's numbers. */
export interface Drawn {
  body: THREE.Group;
  y: number | null;
  nose: number;
  v: number;
}
export interface Parts<V extends Drawn> {
  world: World;
  hero: V;
  rivals: V[];
  /** 0 to 1: the boost behind the player's vehicle. */
  boost: { value: number };
  puffs: Puffs;
  signs: BoardSign[];
  things: Record<string, () => THREE.Object3D>;
  animals: Record<string, Creature>;
  /** What throws no contact shadows. */
  air: THREE.Object3D[];
  /** Called with the new quality, 0 to 3. */
  quality?: (q: number) => void;
}
export abstract class RaceStage<V extends Drawn> implements Scene {
  protected readonly gl: THREE.WebGLRenderer;
  protected readonly scene = new THREE.Scene();
  protected readonly camera = new THREE.PerspectiveCamera(60, 1, 0.3, 3200);
  protected readonly time = { value: 0 };
  protected parts!: Parts<V>;
  protected signs: BoardSign[] = [];
  private composer!: EffectComposer;
  private ao!: GTAOPass;
  private bloom!: UnrealBloomPass;
  private readonly sun: THREE.DirectionalLight;
  private readonly things = new Map<number, THREE.Object3D>();
  private spare: Record<string, THREE.Object3D[]> = {};
  private size: ResizeObserver | null = null;
  private quality = 1;
  private recent: number[] = [];
  private settle = 30;
  private raised = false;
  private cam = { yaw: 0, y: 0, x: 0, fresh: true };
  private lastV = 0;

  constructor(private readonly mount: HTMLElement, protected readonly settings: RaceSettings, protected readonly road: Road, protected readonly calm: boolean, private readonly look: Look, private readonly fixedQuality?: number) {
    installHaze(look.air);
    const gl = (this.gl = new THREE.WebGLRenderer({ powerPreference: "high-performance", antialias: false })), scene = this.scene, sun = (this.sun = new THREE.DirectionalLight(look.sunLight, look.sunPower));
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = look.exposure;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFSoftShadowMap;
    gl.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;visibility:hidden";
    gl.domElement.setAttribute("aria-hidden", "true");
    mount.append(gl.domElement);
    scene.fog = new THREE.FogExp2(0x808080, look.haze);
    // Light from the sky, without the sun's disc, which is a light of its own.
    const disc = look.sky.material.uniforms.disc!, only = new THREE.Scene(), under = new THREE.Mesh(new THREE.CircleGeometry(50, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: look.below }));
    disc.value = 0;
    under.position.y = -3;
    only.add(look.sky, under);
    const light = new THREE.PMREMGenerator(gl);
    scene.environment = light.fromScene(only, 0.02, 0.1, 100).texture;
    scene.environmentIntensity = look.skyPower;
    light.dispose();
    disc.value = 1;
    scene.add(look.sky);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 62, bottom: -62, near: 1, far: 620 }); // physical-ok: the edges of a shadow's picture
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.06;
    scene.add(sun, sun.target);
  }

  /** Puts the world's things in place. Call it once, at the end of the world's own constructor. */
  protected furnish(parts: Parts<V>): void {
    const { gl, scene } = this;
    this.parts = parts;
    this.signs = parts.signs;
    this.spare = Object.fromEntries(Object.keys(parts.things).map((k) => [k, []]));
    for (const v of [parts.hero, ...parts.rivals]) {
      v.body.rotation.order = "YXZ";
      scene.add(v.body);
    }
    scene.add(parts.puffs.mesh, ...parts.signs.map((s) => s.group));
    for (const a of Object.values(parts.animals)) {
      a.group.visible = false;
      a.group.rotation.order = "YXZ";
      scene.add(a.group);
    }
    this.composer = new EffectComposer(gl, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(scene, this.camera));
    const ao = (this.ao = new GTAOPass(scene, this.camera, 4, 4));
    ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.25, samples: 12 });
    // Contact shadows stop about 150 m away; beyond that they only left black specks on the skyline.
    ao.gtaoMaterial.fragmentShader = ao.gtaoMaterial.fragmentShader.replace("depth >= 1.0", "depth >= 0.998");
    const own = ao as unknown as { overrideVisibility: () => void; restoreVisibility: () => void }, air = [parts.puffs.mesh, this.look.sky, ...parts.air];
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
    this.setQuality(this.fixedQuality ?? 1);
    this.size = new ResizeObserver(() => this.resize());
    this.size.observe(this.mount);
  }

  // ---------------------------------------------------------------- what each world does its own way

  /** How high the middle of the course is, or `u` metres beside it. */
  protected abstract level(s: number, u?: number): number;
  /** Puts a vehicle where it is now. */
  protected abstract place(c: V, x: number, z: number, yaw: number, s: number, v: number, steer: number, lean: number, dt: number): void;
  /** Moves an obstacle on its way in. `m` keeps its own notes in `userData`. */
  protected abstract move(m: THREE.Object3D, o: Obstacle, dt: number): void;
  /** Stands beside the course already; the world adds height, pose and dust. */
  protected abstract pose(c: Creature, a: Animal, t: number): void;
  /** Dust or spray behind the vehicles. */
  protected abstract raise(e: RaceEngine, dt: number): void;
  abstract event(e: RaceEvent): void;
  /** Just before a picture is drawn. */
  protected beforePicture(): void {}

  // ---------------------------------------------------------------- the same for all

  /** Gets every material ready before the first picture, so that nothing stutters the first time it appears. */
  async prepare(engine: RaceEngine): Promise<void> {
    const shown = [...this.signs.map((s) => s.group), ...Object.values(this.parts.animals).map((a) => a.group), this.parts.world.finish];
    for (const [k, make] of Object.entries(this.parts.things)) {
      const o = make();
      this.scene.add(o);
      this.spare[k]!.push(o);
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
    this.parts.quality?.(i);
    const q = QUALITY[i]!, shadow = this.sun.shadow;
    this.ao.enabled = q.ao;
    this.bloom.enabled = q.bloom;
    this.parts.puffs.amount = q.dust * AIR[this.settings.scenery];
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
    this.parts.hero.y = null;
    for (const r of this.parts.rivals) r.y = null;
    for (const [id, o] of this.things) this.putAway(id, o);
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
    if (!render) return;
    this.beforePicture();
    this.composer.render();
  }

  private tick(e: RaceEngine, dt: number) {
    const d = e.car;
    this.time.value += dt;
    const t = this.time.value, hero = this.parts.hero;
    this.parts.world.follow(d.s, d.x, d.z);
    hero.nose += (((d.v - this.lastV) / dt) * 0.0035 - hero.nose) * Math.min(1, dt * 6);
    this.lastV = d.v;
    this.place(hero, d.x, d.z, d.yaw, d.s, d.v, d.steer, d.steer * this.look.lean * Math.min(1, d.v / 25) + (this.calm ? 0 : d.knock * 0.05 * Math.sin(t * 20)), dt);
    this.parts.boost.value = d.boost;
    this.parts.rivals.forEach((r, i) => {
      const q = e.rivals[i];
      r.body.visible = q !== undefined;
      if (!q) return;
      const p = this.road.at(q.s), at = this.road.beside(q.s, q.u), on = this.road.beside(q.s + 6, q.u + Math.max(-1.5, Math.min(1.5, (q.lane - q.u) * 0.4)));
      this.place(r, at.x, at.z, q.v > 1 ? Math.atan2(at.x - on.x, at.z - on.z) : Math.atan2(-p.tx, -p.tz), q.s, q.v, 0, 0, dt);
    });
    this.drawSigns(e);
    this.drawThings(e, dt);
    this.drawAnimal(e, t);
    const line = e.finishAt !== null;
    if (this.parts.world.finish.visible !== line) {
      this.parts.world.finish.visible = line;
      if (line) this.stand(this.parts.world.finish, e.finishAt!, 0);
    }
    this.scene.updateMatrixWorld();
    this.raise(e, dt);
    this.parts.puffs.update(dt, this.camera.position);
    this.follow(e, dt);
  }

  protected stand(o: THREE.Object3D, s: number, u: number, lift = 0): void {
    const p = this.road.at(s), at = this.road.beside(s, u);
    o.position.set(at.x, this.level(s, u) + lift, at.z);
    o.rotation.y = Math.atan2(-p.tx, -p.tz);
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
        m = this.spare[o.kind]!.pop();
        if (!m) this.scene.add((m = this.parts.things[o.kind]!()));
        m.userData.kind = o.kind;
        m.scale.setScalar(o.r);
        m.rotation.set(0, 0, 0);
        m.rotation.order = "YXZ";
        this.things.set(o.id, m);
      }
      m.visible = true;
      this.move(m, o, dt);
    }
    for (const [id, m] of this.things) if (!live.has(id)) this.putAway(id, m);
    for (const k of Object.values(this.spare)) for (const m of k) m.visible = false;
  }
  private putAway(id: number, m: THREE.Object3D) {
    m.visible = false;
    delete m.userData.u;
    this.spare[m.userData.kind as string]!.push(m);
    this.things.delete(id);
  }
  private drawAnimal(e: RaceEngine, t: number) {
    for (const [k, c] of Object.entries(this.parts.animals)) {
      const a = e.animal?.kind === k ? e.animal : null;
      c.group.visible = a !== null;
      if (!a) continue;
      this.stand(c.group, a.s, a.u);
      // It moves along, and turns away at the end.
      c.group.rotation.y += (a.side === "R" ? 1 : -1) * (0.1 - 0.9 * Math.max(0, a.k - 1) * 4);
      c.run(t);
      this.pose(c, a, t);
    }
  }

  private follow(e: RaceEngine, dt: number) {
    const d = e.car, c = this.cam, heroY = this.parts.hero.body.position.y, way = d.v > 3 ? Math.atan2(-d.vx, -d.vz) : d.yaw;
    // The camera trails the way the car is going, so a slide shows the side of the car.
    if (c.fresh) Object.assign(c, { yaw: way, y: heroY, x: 0, fresh: false });
    c.yaw += Math.atan2(Math.sin(way - c.yaw), Math.cos(way - c.yaw)) * Math.min(1, dt * 5);
    c.y += (heroY - c.y) * Math.min(1, dt * 7);
    c.x += (d.steer * 0.5 - c.x) * Math.min(1, dt * 3);
    const t = this.time.value, fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw), dist = this.look.camera.back + 0.8 * d.boost, much = this.calm ? 0 : SHAKE[this.settings.shake], shake = much * (0.012 * Math.min(1, d.v / 50) + 0.05 * d.knock), cam = this.camera;
    cam.position.set(d.x - fx * dist - fz * c.x, c.y + this.look.camera.up + shake * Math.sin(t * 31), d.z - fz * dist + fx * c.x);
    cam.lookAt(d.x + fx * 9, c.y + 1.75 + (this.level(d.s + 30) - heroY) * 0.22, d.z + fz * 9);
    cam.fov += (58 + 7 * Math.min(1, d.v / 46) + (this.calm ? 0 : 9 * (1 - 46 / Math.max(46, d.v))) + (this.calm ? 0 : 5 * d.boost) - cam.fov) * Math.min(1, dt * 3);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.look.sky.position.copy(cam.position);
    // Shadows follow the car in whole steps, so their edges do not crawl.
    const sun = this.sun, across = new THREE.Vector3().crossVectors(this.look.sun, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(across, this.look.sun).normalize(), on = new THREE.Vector3(d.x + fx * 40, heroY, d.z + fz * 40), px = 124 / sun.shadow.mapSize.x;
    sun.target.position.set(0, 0, 0).addScaledVector(across, Math.round(on.dot(across) / px) * px).addScaledVector(up, Math.round(on.dot(up) / px) * px).addScaledVector(this.look.sun, on.dot(this.look.sun));
    sun.position.copy(sun.target.position).addScaledVector(this.look.sun, 300);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  destroy(): void {
    this.size?.disconnect();
    this.composer.dispose();
    this.gl.dispose();
    this.gl.domElement.remove();
  }
}

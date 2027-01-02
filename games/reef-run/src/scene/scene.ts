/** Draws the boat race: the sea, the boats, the light and the spray. */
import * as THREE from "three";
import { seeded } from "@emb/game-sdk/random";
import type { RaceSettings } from "@emb/game-sdk/race/config";
import type { Creature } from "@emb/game-sdk/race/creature";
import type { Animal, Obstacle, RaceEngine, RaceEvent } from "@emb/game-sdk/race/engine";
import type { Pictures } from "@emb/game-sdk/race/game";
import { makePuffs } from "@emb/game-sdk/race/puffs";
import type { Road } from "@emb/game-sdk/race/road";
import { buildSign } from "@emb/game-sdk/race/sign";
import { RaceStage, RICH, type Drawn } from "@emb/game-sdk/race/stage";
import type { AnimalKind } from "../cast.ts";
import { buildBoat, buildJets } from "./boat.ts";
import { AIR, makeSky, SUN } from "./light.ts";
import { surfaces } from "./surfaces.ts";
import { buildAnimals, buildObstacles } from "./things.ts";
import { makeWake, makeWater } from "./water.ts";
import { swell } from "./waves.ts";
import { buildWorld } from "./world.ts";

const PAINT: ReadonlyArray<[THREE.Color, THREE.Color]> = ([[[0.0, 0.17, 0.42], [0.72, 0.88, 0.95]], [[0.008, 0.035, 0.13], [0.6, 0.75, 0.85]], [[0.0, 0.2, 0.24], [0.75, 0.85, 0.9]], [[0.22, 0.34, 0.45], [0.01, 0.04, 0.12]], [[0.62, 0.74, 0.8], [0.01, 0.1, 0.3]], [[0.07, 0.055, 0.25], [0.45, 0.7, 0.85]]] as const).map(([a, b]) => [new THREE.Color(...a), new THREE.Color(...b)]);
const ROCKING = { off: 0, low: 0.55, normal: 1 } as const;

interface Boat extends Drawn {
  wake: ReturnType<typeof makeWake>;
}
export class SeaScene extends RaceStage<Boat> {
  private readonly water: ReturnType<typeof makeWater>;
  /** What the mirror in the water leaves out. */
  private readonly unseen: THREE.Object3D[];
  private readonly rocking: number;
  private mirror = 0;
  private owed = 0;
  private sputter = 0;

  constructor(mount: HTMLElement, settings: RaceSettings, road: Road, pictures: Pictures, half: number, calm: boolean, fixedQuality?: number) {
    super(mount, settings, road, calm, { air: AIR, sun: SUN, sunLight: new THREE.Color(0.86, 0.95, 1), sunPower: 4.2, sky: makeSky(), below: new THREE.Color(0.02, 0.1, 0.14), skyPower: 0.75, haze: 0.0021, exposure: 0.85, lean: -0.16, camera: { back: 8.4, up: 3.6 } }, fixedQuality);
    const { scene, time } = this, mat = surfaces(this.gl), world = buildWorld(scene, road, mat, time, RICH[settings.scenery], half);
    this.rocking = calm ? 0 : ROCKING[settings.shake];
    this.water = makeWater(mat.ripples, time);
    scene.add(this.water.mesh);
    const boat = ([paint, second]: readonly [THREE.Color, THREE.Color]): Boat => {
      const wake = makeWake(mat.foam, time, 1.5);
      scene.add(wake.mesh);
      return { body: buildBoat(mat, paint, second), wake, y: null, nose: 0, v: 0 };
    };
    const hero = boat(PAINT[0]!), rivals = PAINT.slice(1, 1 + settings.rivals).map(boat), jets = buildJets(time), puffs = makePuffs(1100, { shade: [0.52, 0.7, 0.79], lit: [1.05, 1.2, 1.28], fall: 7 });
    hero.body.add(jets.mesh);
    const floats = (post: number) => [-1, 1].flatMap((k) => [new THREE.CapsuleGeometry(0.6, 3.4, 8, 18).rotateX(Math.PI / 2).translate(k * post, 0.1, 0), new THREE.CylinderGeometry(0.28, 0.4, 0.8, 14).translate(k * post, 0.7, 0)]);
    const frame = mat.plain(new THREE.Color(0.3, 0.42, 0.5), 0.4, 0.5), blank = mat.plain(new THREE.Color(0.05, 0.16, 0.24), 0.6, 0.2), air: THREE.Object3D[] = [this.water.mesh, jets.mesh, hero.wake.mesh, ...rivals.map((r) => r.wake.mesh)];
    scene.traverse((o) => o.userData.water && air.push(o));
    this.furnish({
      world,
      hero,
      rivals,
      boost: jets.power,
      puffs,
      signs: [0, 1].map(() => buildSign(frame, blank, pictures, half, floats)),
      things: buildObstacles(mat, seeded(21)),
      animals: buildAnimals(),
      air,
      quality: (q) => (this.mirror = [0, 0.4, 0.5, 0.6][q]!),
    });
    this.unseen = [...air, puffs.mesh];
  }

  protected beforePicture(): void {
    const at = this.camera.position, c = this.gl.domElement;
    this.water.follow(at.x, at.z);
    this.water.size(c.width * this.mirror, c.height * this.mirror);
    this.water.reflect(this.gl, this.scene, this.camera, this.unseen);
  }
  /** Signs stand still, so that their pictures are easy to read; what floats beside the middle goes up and down. */
  protected level(s: number, u = 0): number {
    if (!u) return 0;
    const p = this.road.beside(s, u);
    return swell(p.x, p.z, this.time.value);
  }
  restart(): void {
    super.restart();
    for (const b of [this.parts.hero, ...this.parts.rivals]) b.wake.clear();
  }

  event(e: RaceEvent): void {
    if (e.type === "sputter") this.sputter = 1;
    if (e.type !== "crash") return;
    const o = e.obstacle, p = this.road.beside(o.s, o.u), r = () => Math.random() - 0.5;
    for (let i = 0; i < 26; i++) this.parts.puffs.puff(p.x + r(), 0.5, p.z + r(), r() * 10, 2 + Math.random() * 6, r() * 10, 0.6, 2.4, 1.3, 0.5);
  }

  /** A fast boat rides on the tops of the waves: it follows them softly, with its bow a little up. */
  protected place(c: Boat, x: number, z: number, yaw: number, _s: number, v: number, _steer: number, lean: number, dt: number): void {
    const t = this.time.value, fx = -Math.sin(yaw), fz = -Math.cos(yaw), h = (a: number, b: number) => swell(x + fx * a - fz * b, z + fz * a + fx * b, t), bow = h(2.6, 0), stern = h(-2, 0), a = h(0.3, -1), b = h(0.3, 1);
    const plane = Math.min(1, v / 22), y = this.rocking * 0.8 * ((bow + stern + a + b) / 4) + 0.02 + 0.16 * plane, g = c.body, k = Math.min(1, dt * 7);
    c.y = c.y === null ? y : c.y + (y - c.y) * Math.min(1, dt * 9);
    c.v = v;
    g.position.set(x, c.y, z);
    g.rotation.y = yaw;
    g.rotation.x += (0.055 * plane + c.nose * 0.7 + this.rocking * 1.1 * Math.atan2(bow - stern, 4.6) - g.rotation.x) * k;
    g.rotation.z += (this.rocking * 1.2 * Math.atan2(b - a, 2) + lean - g.rotation.z) * k;
    c.wake.update(x - fx * 1.9, z - fz * 1.9, v);
  }
  protected move(m: THREE.Object3D, o: Obstacle, dt: number): void {
    const was = (m.userData.u as number | undefined) ?? o.u, moved = o.u - was, t = this.time.value + o.id, puffs = this.parts.puffs;
    m.userData.u = o.u;
    this.stand(m, o.s, o.u || 0.001, o.r * (o.kind === "log" ? 0.14 : 0.42));
    m.rotation.y += o.kind === "ice" ? t * 0.25 : o.kind === "log" ? 0.25 * Math.sin(t * 0.6) : 0;
    m.rotation.z = 0.1 * Math.sin(t * 1.6) + Math.max(-0.35, Math.min(0.35, (-moved / dt) * 0.02));
    m.rotation.x = 0.08 * Math.sin(t * 1.3 + 1);
    if (Math.abs(moved) > 1.5 * dt && Math.random() < dt * 40 * puffs.amount) puffs.puff(m.position.x, 0.3, m.position.z, 0, 1.6, 0, 0.7, 2, 0.9, 0.35);
  }
  protected pose(c: Creature, a: Animal, t: number): void {
    const g = c.group, kind = a.kind as AnimalKind, puffs = this.parts.puffs, splash = (n: number, y = 0.2) => {
      for (let i = 0; i < n; i++) puffs.puff(g.position.x + Math.random() - 0.5, y, g.position.z + Math.random() - 0.5, (Math.random() - 0.5) * 3, 2 + Math.random() * 2, (Math.random() - 0.5) * 3, 0.6, 2.2, 0.9, 0.55);
    };
    if (kind === "gull") {
      g.position.y = 5 + 0.35 * Math.sin(t * 2);
      return;
    }
    if (kind === "turtle") {
      g.position.y += 0.75 + 0.12 * Math.sin(t * 2.4);
      g.rotation.x = 0.16 + 0.06 * Math.sin(t * 2.4 + 1);
      if (Math.random() < 0.3 * puffs.amount) splash(1);
      return;
    }
    // The dolphin is out of the water most of the time, in one leap after another.
    const k = ((t - 0.1) / 1.25) % 1, y = -1 + 5.2 * 4 * k * (1 - k);
    g.position.y = y;
    g.rotation.x = 0.85 * (1 - 2 * k);
    if (Math.abs(y - 0.2) < 1) splash(Math.random() < 0.8 * puffs.amount ? 3 : 0);
  }

  protected raise(e: RaceEngine, dt: number): void {
    const d = e.car, puffs = this.parts.puffs, r = () => Math.random() - 0.5, q = new THREE.Vector3();
    this.sputter = Math.max(0, this.sputter - dt * 0.9);
    this.owed += dt * 34 * puffs.amount;
    const spray = (c: Boat, heavy: number, drops: number) => {
      const g = c.body, v = c.v;
      if (v < 5 || !g.visible) return;
      const fx = -Math.sin(g.rotation.y), fz = -Math.cos(g.rotation.y), fast = Math.min(1, v / 36);
      // Two sheets of water from under the bow.
      for (const k of [-1, 1]) {
        for (let i = 0; i < drops; i++) {
          q.set(k * 0.9, 0.1, -0.5 + r() * 2.6).applyMatrix4(g.matrixWorld);
          const out = k * (2.5 + 4.5 * Math.random()) * fast;
          puffs.puff(q.x, 0.25, q.z, fx * v * 0.95 - fz * out, (1.8 + Math.random() * 2.6) * fast, fz * v * 0.95 + fx * out, 0.14 + Math.random() * 0.24, 0.5 + 0.7 * Math.random(), 0.18 + Math.random() * 0.27, 0.7 * fast);
        }
      }
      // A plume behind the engines.
      q.set(r() * 1.2, 0, 3.2).applyMatrix4(g.matrixWorld);
      puffs.puff(q.x, 0.2, q.z, fx * v * 0.6 + r() * 2, (2.4 + 2.6 * heavy) * fast, fz * v * 0.6 + r() * 2, 0.35, 1.9, 0.6 + 0.35 * heavy, (0.3 + 0.2 * heavy) * fast);
    };
    while (this.owed > 1) {
      this.owed--;
      spray(this.parts.hero, Math.min(1, Math.abs(d.slide) * 0.6 + d.boost), 10);
      this.parts.rivals.forEach((c, i) => Math.abs((e.rivals[i]?.s ?? -999) - d.s) < 110 && spray(c, 0.3, 2));
      if (this.sputter > 0) {
        q.set(0, 0.9, 2.6).applyMatrix4(this.parts.hero.body.matrixWorld);
        puffs.puff(q.x, q.y, q.z, d.vx * 0.7 + r() * 2, 4, d.vz * 0.7 + r() * 2, 0.5, 2.2, 0.9, 0.4 * this.sputter);
      }
    }
  }
}

/** Draws the desert race: the canyon, the cars, the light and the dust. */
import * as THREE from "three";
import { seeded } from "@emb/game-sdk/random";
import { bake } from "@emb/game-sdk/race/bake";
import type { RaceSettings } from "@emb/game-sdk/race/config";
import type { Creature } from "@emb/game-sdk/race/creature";
import type { Animal, Obstacle, RaceEngine, RaceEvent } from "@emb/game-sdk/race/engine";
import type { Pictures } from "@emb/game-sdk/race/game";
import { makePuffs } from "@emb/game-sdk/race/puffs";
import type { Road } from "@emb/game-sdk/race/road";
import { buildSign } from "@emb/game-sdk/race/sign";
import { RaceStage, RICH, type Drawn } from "@emb/game-sdk/race/stage";
import { buildAnimals, FLIES_AT } from "./animals.ts";
import type { AnimalKind } from "../cast.ts";
import { buildCar, buildFlames, type CarParts } from "./car.ts";
import { AIR, makeSky, SUN } from "./light.ts";
import { buildObstacles } from "./props.ts";
import { surfaces } from "./surfaces.ts";
import { buildWorld } from "./world.ts";

const RIVAL_PAINT: ReadonlyArray<[number, number, number]> = [[0.58, 0.4, 0.22], [0.1, 0.06, 0.045], [0.62, 0.24, 0.03], [0.5, 0.33, 0.06], [0.28, 0.1, 0.05]];

interface Car extends Drawn {
  parts: CarParts;
}
export class DesertScene extends RaceStage<Car> {
  private owed = 0;
  private sputter = 0;

  constructor(mount: HTMLElement, settings: RaceSettings, road: Road, pictures: Pictures, half: number, calm: boolean, fixedQuality?: number) {
    super(mount, settings, road, calm, { air: AIR, sun: SUN, sunLight: new THREE.Color(1, 0.66, 0.36), sunPower: 5.4, sky: makeSky(), below: new THREE.Color(0.34, 0.15, 0.06), skyPower: 0.8, haze: 0.0029, exposure: 0.92, lean: 0.045, camera: { back: 7.3, up: 3.15 } }, fixedQuality);
    const { scene, time } = this, mat = surfaces(bake(this.gl)), world = buildWorld(scene, road, mat, time, RICH[settings.scenery]);
    const car = (paint: THREE.Color, flag: THREE.Color | null, seed: number): Car => {
      const parts = buildCar(mat, time, paint, flag, seed);
      return { parts, body: parts.group, y: null, nose: 0, v: 0 };
    };
    const hero = car(new THREE.Color(0.46, 0.055, 0.02), null, 5), flames = buildFlames(time);
    hero.body.add(flames.mesh);
    const frame = mat.metal(new THREE.Color(0.16, 0.07, 0.04), { wear: 0.8, rough: 0.8, metalness: 0.5, dusty: 0 }), blank = mat.metal(new THREE.Color(0.24, 0.12, 0.07), { wear: 0.55, rough: 0.85, metalness: 0.3, dusty: 0 });
    this.furnish({
      world,
      hero,
      rivals: RIVAL_PAINT.slice(0, settings.rivals).map((c, i) => car(new THREE.Color(...c), new THREE.Color(0.6, 0.04, 0.02), 11 + i)),
      boost: flames.power,
      puffs: makePuffs(520, { shade: [0.62, 0.32, 0.145], lit: [1.5, 0.82, 0.4], fall: 0 }),
      signs: [0, 1].map(() => buildSign(frame, blank, pictures, half)),
      things: buildObstacles(mat, seeded(21)),
      animals: buildAnimals(),
      air: [flames.mesh],
    });
  }

  protected level(s: number, u = 0): number {
    return u ? this.road.ground(s, u) : this.road.at(s).y;
  }
  event(e: RaceEvent): void {
    if (e.type === "sputter") this.sputter = 1;
    if (e.type !== "crash") return;
    const o = e.obstacle, p = this.road.beside(o.s, o.u), y = this.road.ground(o.s, o.u), r = () => Math.random() - 0.5;
    for (let i = 0; i < 22; i++) this.parts.puffs.puff(p.x, y + 0.5, p.z, r() * 11, Math.random() * 5, r() * 11, 0.8, 3, 1.2, 0.35);
  }

  /** Stands a car on the ground with all four wheels. */
  protected place(c: Car, x: number, z: number, yaw: number, s: number, v: number, steer: number, lean: number, dt: number) {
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

  protected move(m: THREE.Object3D, o: Obstacle, dt: number): void {
    const was = (m.userData.u as number | undefined) ?? o.u, moved = o.u - was;
    m.userData.u = o.u;
    this.stand(m, o.s, o.u || 0.001, o.r * 0.9);
    m.rotation.z -= moved / o.r;
    if (Math.abs(moved) > 1.5 * dt && Math.random() < dt * 30 * this.parts.puffs.amount) this.parts.puffs.puff(m.position.x, m.position.y - o.r * 0.6, m.position.z, 0, 1, 0, 0.9, 2.4, 1.1, 0.24);
  }
  protected pose(c: Creature, a: Animal, t: number): void {
    const at = c.group.position, bird = a.kind === "vulture";
    at.y += FLIES_AT[a.kind as AnimalKind] + (bird ? 0.35 * Math.sin(t * 2) : 0);
    if (!bird && Math.random() < 0.25 * this.parts.puffs.amount) this.parts.puffs.puff(at.x, at.y + 0.2, at.z, 0, 0.7, 0, 0.5, 1.8, 0.8, 0.2);
  }

  protected raise(e: RaceEngine, dt: number): void {
    const d = e.car, r = () => Math.random() - 0.5, q = new THREE.Vector3();
    this.sputter = Math.max(0, this.sputter - dt * 0.9);
    this.owed += dt * 34 * this.parts.puffs.amount;
    const trail = (c: Car, heavy: number) => {
      const g = c.parts.group, v = c.v;
      if (v < 4 || !g.visible) return;
      for (const i of [0, 1]) {
        q.set(c.parts.wheels[i]!.x, 0.15, 1.75).applyMatrix4(g.matrixWorld);
        const fx = -Math.sin(g.rotation.y), fz = -Math.cos(g.rotation.y);
        this.parts.puffs.puff(q.x + r() * 0.5, q.y + 0.1, q.z + r() * 0.5, fx * v * 0.32 + r() * 3, 0.9 + Math.random() * 1.6, fz * v * 0.32 + r() * 3, 0.7 + Math.random() * 0.5, 3.1 + Math.random() * 2.2, 1.1 + Math.random() * 0.9, (0.2 + 0.2 * heavy) * Math.min(1, v / 40));
      }
    };
    while (this.owed > 1) {
      this.owed--;
      trail(this.parts.hero, Math.min(1, Math.abs(d.slide) + 0.5 * d.boost));
      this.parts.rivals.forEach((c, i) => Math.abs((e.rivals[i]?.s ?? -999) - d.s) < 130 && trail(c, 0.45));
      if (this.sputter > 0) {
        q.set(0, 0.5, 2.6).applyMatrix4(this.parts.hero.parts.group.matrixWorld);
        this.parts.puffs.puff(q.x, q.y, q.z, d.vx * 0.7 + r() * 2, 1.4, d.vz * 0.7 + r() * 2, 0.5, 2.2, 0.9, 0.4 * this.sputter);
      }
      if (Math.random() < 0.05) {
        const s = d.s + 20 + Math.random() * 90, u = (Math.random() - 0.5) * 40, p = this.road.beside(s, u);
        this.parts.puffs.puff(p.x, this.road.ground(s, u) + 0.6, p.z, -3 - Math.random() * 3, 0.1, 2, 5, 2.5, 5, 0.1);
      }
    }
  }
}

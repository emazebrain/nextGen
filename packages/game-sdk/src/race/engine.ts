/**
 * The rules of the racing games (ADR 0072, 0074). Pure: no clock, no picture, no chance but the one it is given. `update` moves the race by the
 * seconds the host's clock moved.
 *
 * Every obstacle stops in the car's own way, so avoiding it always takes a move. It comes rolling from one side. A
 * sign's frame is seen early, but its picture shows at one moment, so the time to answer is exact. Animals run beside
 * the road on straight stretches only, because bends move the eyes too. Nobody can hit them.
 */
import { ANIMAL_EVERY_S, ANIMAL_S, BOOST_S, CRASH_KEEPS, FRAME_S, HALF_WIDTH, LEVELS, SEEN_AT_LEAST_S, SEEN_M, SPUTTER_S, SWITCH_S, pace, type Level, type RaceSettings } from "./config.ts";
import { smooth, type Road } from "./road.ts";

export type Side = "L" | "R";
/** What belongs to one world. It changes what things look like and how the vehicle feels, never what is asked of the player. */
export interface Cast {
  obstacles: readonly string[];
  animals: readonly string[];
  /** How soon the vehicle goes where it points. A car on sand: 4.4. Lower is softer. */
  grip: number;
}

export interface Controls {
  /** -1 = fully left, 1 = fully right. */
  steer: number;
  /** The boost button went down since the last update. */
  press: boolean;
  gas: boolean;
  brake: boolean;
}
export interface Car {
  x: number;
  z: number;
  yaw: number;
  s: number;
  u: number;
  v: number;
  vx: number;
  vz: number;
  steer: number;
  /** 0 to 1, rises and falls softly. */
  boost: number;
  slide: number;
  /** 1 just after a crash, then fades. */
  knock: number;
}
export interface Obstacle {
  id: number;
  kind: string;
  side: Side;
  s: number;
  /** Where it came from, where it stops, and where it is now. */
  from: number;
  to: number;
  u: number;
  r: number;
  shownAt: number;
  rollS: number;
  hitAt: number | null;
  reactionMs: number | null;
  animal: boolean;
  withSign: boolean;
  done: boolean;
}
export interface Sign {
  id: number;
  s: number;
  go: boolean;
  /** Which of the race's two pictures. Null until it shows. */
  picture: 0 | 1 | null;
  standsAt: number;
  shownAt: number | null;
  answerMs: number | null;
  afterSwitch: boolean;
  animal: boolean;
  withObstacle: boolean;
  done: boolean;
}
export interface Animal {
  id: number;
  kind: string;
  side: Side;
  shownAt: number;
  s: number;
  u: number;
  /** 0 to 1 while it runs along, then up to 1.25 while it falls behind. */
  k: number;
}
export interface Rival {
  s: number;
  u: number;
  v: number;
  lane: number;
  /** The player passes it with this much luck and skill. */
  worth: number;
}
export type RaceEvent =
  | { type: "obstacle_shown"; obstacle: Obstacle }
  | { type: "crash"; obstacle: Obstacle }
  | { type: "obstacle_done"; obstacle: Obstacle }
  | { type: "sign_shown"; sign: Sign }
  | { type: "boost"; sign: Sign }
  | { type: "sputter"; sign: Sign }
  | { type: "sign_done"; sign: Sign }
  | { type: "switch" }
  | { type: "animal"; animal: Animal }
  | { type: "animal_gone"; animal: Animal };

/** A press or a steering move sooner than this was not an answer to what just appeared. */
const TOO_SOON_MS = 100;
const STEERING = 0.25;
/** The car never gets further from the middle, so it can't reach the animals. */
const EDGE = 12;
const CAR_HALF = 0.95;
/** The longest straight stretch an animal waits for. A very fast car is in the next bend before the animal is gone. */
const STRAIGHT_M = 165;

/** Cards dealt so that every few of them have the chosen mix, in an order nobody can guess. */
function deck<T>(cards: () => T[], rng: () => number): () => T {
  let hand: T[] = [];
  return () => {
    if (!hand.length) {
      hand = cards();
      for (let i = hand.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [hand[i], hand[j]] = [hand[j]!, hand[i]!];
      }
    }
    return hand.pop()!;
  };
}
const sides = (most: Side | null): Side[] => (most ? [most, most, most, most === "R" ? "L" : "R"] : ["L", "R", "L", "R"]);

export class RaceEngine {
  readonly level: Level;
  readonly half: number;
  time = 0;
  readonly car: Car;
  obstacles: Obstacle[] = [];
  signs: Sign[] = [];
  animal: Animal | null = null;
  readonly rivals: Rival[];
  topSpeed = 0;
  streak = 0;
  bestStreak = 0;
  /** Presses with no sign to answer. */
  strayPresses = 0;
  /** Seconds on and beside the road. */
  onRoadS = 0;
  offRoadS = 0;
  /** Metres moved sideways, and seconds, on straight stretches with and without an animal. */
  readonly sway = { with: { m: 0, s: 0 }, without: { m: 0, s: 0 } };
  /** Which picture means go. */
  goPicture: 0 | 1 = 0;
  switchedAt: number | null = null;
  finishAt: number | null = null;
  private boostLeft = 0;
  /** Seconds driven well, less what crashes took: the speed grows with it when there is no limit. */
  private goodS = 0;
  private sputterLeft = 0;
  private merit = 0;
  private id = 0;
  private held = 0;
  private nextAt: number;
  private next: "obstacle" | "sign" | null = null;
  private animalAt: number;
  private extraAt: number | null = null;
  private readonly kind: () => "obstacle" | "sign";
  private readonly go: () => boolean;
  private readonly side: () => Side;
  private readonly animalSide: () => Side;
  private readonly animalKind: () => string;
  private readonly obstacleKind: () => string;

  constructor(readonly settings: RaceSettings, readonly road: Road, private readonly cast: Cast, private readonly rng: () => number, readonly practice = false) {
    const c = settings, main: Side = c.main > 0 ? "R" : "L";
    this.level = LEVELS[practice ? 1 : c.difficulty];
    this.half = HALF_WIDTH[practice ? "wide" : c.road];
    const p = road.at(0);
    this.car = { x: p.x, z: p.z, yaw: Math.atan2(-p.tx, -p.tz), s: 0, u: 0, v: 0, vx: 0, vz: 0, steer: 0, boost: 0, slide: 0, knock: 0 };
    const [o, g] = c.obstacles === "none" ? [0, 1] : !c.signs ? [1, 0] : c.obstacles === "few" ? [2, 2] : [3, 2];
    this.kind = deck(() => [...Array<"obstacle">(o).fill("obstacle"), ...Array<"sign">(g).fill("sign")], rng);
    // Every ten signs hold the chosen share (every twenty to the nearest 5%), so that the two halves of a race compare;
    // the first two signs are always "go".
    let tens = 0;
    const held = (n: number) => Math.round(c.noGo * 10 * n), few = deck(() => (tens++, Array.from({ length: 10 }, (_, i) => i >= held(tens) - held(tens - 1))), rng);
    let dealt = 0;
    this.go = () => (practice ? dealt++ % 2 === 0 : dealt++ < 2 || few());
    this.side = deck(() => sides(c.obstacleSide === "main" && !practice ? main : null), rng);
    this.animalSide = deck(() => sides(c.animalSide === "equal" ? null : c.animalSide === "right" ? "R" : "L"), rng); // physical-ok: a side of the screen
    this.animalKind = deck(() => [...cast.animals], rng);
    this.obstacleKind = deck(() => [...cast.obstacles], rng);
    this.nextAt = practice ? 3.4 : 4;
    this.animalAt = 9 + rng() * 5;
    // Three quarters of a clean race is enough to pass everyone.
    const events = ((c.durationS ?? 180) / this.level.gap) * 0.7, n = practice ? 0 : c.rivals;
    this.rivals = Array.from({ length: n }, (_, i) => ({ s: 16 + i * 15, u: (i % 2 ? 1 : -1) * this.half * 0.62, v: 0, lane: (i % 2 ? 1 : -1) * this.half * 0.62, worth: (events * 0.7 * (i + 1)) / n }));
  }

  /** 1 = first. */
  get place(): number {
    return 1 + this.rivals.filter((r) => r.s > this.car.s).length;
  }
  get kph(): number {
    return Math.round(Math.hypot(this.car.vx, this.car.vz) * 3.6);
  }
  private get cruise(): number {
    if (this.practice) return Math.min(this.settings.speed, LEVELS[1].speed);
    return this.settings.speed * (this.settings.noLimit ? pace(this.goodS) : 1);
  }
  /** How long an obstacle or a sign's picture can be seen at this speed, in seconds. */
  private seen(what: "obstacle" | "sign", v: number): number {
    return Math.max(SEEN_AT_LEAST_S[what], Math.min(this.level[what], SEEN_M[what] / v));
  }

  /** What the eyes have nothing to do with but the road: a straight stretch with nothing on it. */
  get quiet(): boolean {
    return !this.animal && !this.obstacles.some((o) => !o.done) && !this.signs.some((s) => s.shownAt !== null && !s.done) && this.road.straight(this.car.s, 60);
  }

  update(seconds: number, controls: Controls): RaceEvent[] {
    const out: RaceEvent[] = [], n = Math.max(1, Math.ceil(seconds * 60 - 1e-6)), dt = seconds / n;
    if (seconds <= 0) return out;
    for (let i = 0; i < n; i++) this.step(dt, i ? { ...controls, press: false } : controls, out);
    return out;
  }

  private step(dt: number, c: Controls, out: RaceEvent[]) {
    this.time += dt;
    this.answer(c, out);
    const wasU = this.car.u;
    this.drive(dt, c);
    this.measure(dt, Math.abs(this.car.u - wasU));
    this.plan(out);
    // Until it lies still or the player answers, an obstacle keeps aiming at the car, also when a bend carries the car along.
    for (const o of this.obstacles) if (!o.done && o.reactionMs === null && this.time - o.shownAt < o.rollS) o.to = Math.max(-this.half - 1, Math.min(this.half + 1, o.to + this.car.u - wasU));
    this.meet(out);
    this.moveAnimal(out);
    for (const r of this.rivals) this.moveRival(r, dt);
  }

  private answer(c: Controls, out: RaceEvent[]) {
    const now = this.time, dir = Math.abs(c.steer) < STEERING ? 0 : Math.sign(c.steer);
    if (dir && dir !== this.held) for (const o of this.obstacles) {
      const ms = (now - o.shownAt) * 1000;
      if (!o.done && o.reactionMs === null && ms >= TOO_SOON_MS) o.reactionMs = Math.round(ms);
    }
    this.held = dir;
    if (!c.press) return;
    const sign = this.signs.find((s) => s.shownAt !== null && !s.done && s.answerMs === null), ms = sign ? (now - sign.shownAt!) * 1000 : 0;
    if (!sign || ms < TOO_SOON_MS) {
      this.strayPresses++;
      return;
    }
    sign.answerMs = Math.round(ms);
    if (sign.go) {
      this.boostLeft = BOOST_S;
      this.merit += 1;
      out.push({ type: "boost", sign });
    } else {
      this.sputterLeft = SPUTTER_S;
      this.merit -= 1;
      out.push({ type: "sputter", sign });
    }
  }

  private drive(dt: number, c: Controls) {
    const d = this.car, help = this.practice ? "lot" : this.settings.help, auto = this.settings.gas === "auto";
    this.boostLeft -= dt;
    this.sputterLeft -= dt;
    d.steer += (c.steer - d.steer) * Math.min(1, dt * (c.steer ? 5.5 : 8));
    d.boost += ((this.boostLeft > 0 ? 1 : 0) - d.boost) * Math.min(1, dt * 3);
    const soft = smooth(this.half, this.half + 3, Math.abs(d.u)), gas = auto || c.gas ? 1 : 0.4, fast = Math.max(1, d.v / 45);
    if (gas === 1 && !c.brake && soft < 0.5) this.goodS += dt;
    const top = this.cruise * gas * (1 + 0.35 * d.boost) * (1 - 0.34 * soft) * (this.sputterLeft > 0 ? 0.62 : 1), want = c.brake ? 0 : top;
    d.v += Math.max(-(c.brake ? 24 : 9), Math.min(11 + 10 * d.boost, (want - d.v) * 0.9)) * dt;
    // Steering help follows the road and looks ahead. Near the edge the car is always eased back.
    const q = this.road.at(d.s + (d.v * 0.35) / fast ** 2), back = Math.sign(d.u) * 0.32 * smooth(this.half * 0.72, this.half + 5, Math.abs(d.u));
    const turned = (to: number) => Math.atan2(Math.sin(to - d.yaw), Math.cos(to - d.yaw)), along = Math.atan2(-q.tx, -q.tz) + back;
    let turn: number;
    if (help === "off") turn = -d.steer * (0.95 - 0.5 * smooth(18, 45, d.v)) + turned(along) * 0.35 * (1 - Math.abs(d.steer));
    else {
      // With help the stick chooses how fast to move sideways, not how hard to turn: a key held too long can't spin the car.
      const sideways = Math.atan2(help === "lot" ? 7 : 8.5, Math.max(14, d.v));
      turn = -this.road.curve(d.s + 4) * d.v * (help === "lot" ? 1 : Math.min(1, 0.75 * fast)) + turned(along - d.steer * sideways) * (help === "lot" ? 4 : 3.2) * fast;
    }
    d.yaw += Math.max(-1.3 * fast, Math.min(1.3 * fast, turn)) * smooth(0, 9, d.v) * dt;
    const fx = -Math.sin(d.yaw), fz = -Math.cos(d.yaw), grip = Math.min(1, dt * (this.cast.grip - 1.2 * soft) * fast * fast);
    d.vx += (fx * d.v - d.vx) * grip;
    d.vz += (fz * d.v - d.vz) * grip;
    d.x += d.vx * dt;
    d.z += d.vz * dt;
    d.slide = (d.vx * -fz + d.vz * fx) / 8;
    d.knock *= Math.exp(-5 * dt);
    const n = this.road.locate(d.x, d.z, d.s), over = Math.abs(n.u) - EDGE;
    if (over > 0) {
      const side = Math.sign(n.u);
      d.x += n.tz * side * over;
      d.z -= n.tx * side * over;
      n.u = side * EDGE;
      const out = (d.vx * -n.tz + d.vz * n.tx) * side;
      if (out > 0) {
        d.vx += n.tz * side * out;
        d.vz -= n.tx * side * out;
      }
    }
    d.s = n.s;
    d.u = n.u;
    this.topSpeed = Math.max(this.topSpeed, this.kph);
  }

  private measure(dt: number, moved: number) {
    if (Math.abs(this.car.u) <= this.half) this.onRoadS += dt;
    else this.offRoadS += dt;
    if (!this.road.straight(this.car.s, 10)) return;
    const w = this.animal && this.animal.k <= 1 ? this.sway.with : this.sway.without;
    w.m += moved;
    w.s += dt;
  }

  private plan(out: RaceEvent[]) {
    const now = this.time, c = this.settings, v = Math.max(8, this.car.v);
    if (c.ruleSwitch && !this.practice && this.switchedAt === null && now >= (c.durationS ?? 150) / 2 && !this.signs.some((s) => !s.done)) {
      this.goPicture = 1;
      this.switchedAt = now;
      this.nextAt = Math.max(this.nextAt, now + SWITCH_S);
      this.next = null;
      out.push({ type: "switch" });
    }
    if (this.finishAt !== null) return;
    this.next ??= this.practice ? (this.id % 3 === 2 && c.obstacles !== "none" ? "obstacle" : c.signs ? "sign" : "obstacle") : this.kind();
    if (this.next === "sign" && now >= this.nextAt - FRAME_S) {
      // Never two pictures at once, also when the car has lost speed.
      const last = this.signs[this.signs.length - 1], s = Math.max(this.car.s + v * (this.nextAt - now + this.seen("sign", v)), last ? last.s + v * this.seen("sign", v) * 1.4 : 0);
      this.signs.push({ id: ++this.id, s, go: this.go(), picture: null, standsAt: now, shownAt: null, answerMs: null, afterSwitch: this.switchedAt !== null, animal: false, withObstacle: false, done: false });
      this.queue();
    } else if (this.next === "obstacle" && now >= this.nextAt && (this.level.both > 0 || !this.signs.some((s) => s.shownAt !== null && !s.done))) {
      // One thing at a time on the lower levels, also when a crash made the last sign late.
      this.roll(out, false);
      this.queue();
    }
    for (const s of this.signs) if (s.shownAt === null && s.s - this.car.s <= v * this.seen("sign", v)) {
      s.shownAt = now;
      s.picture = s.go ? this.goPicture : this.goPicture === 0 ? 1 : 0;
      s.animal = this.animal !== null;
      const extra = c.obstacles !== "none" && !this.practice && this.rng() < this.level.both;
      if (extra) this.extraAt = now + 0.45;
      s.withObstacle = extra || this.obstacles.some((o) => !o.done);
      out.push({ type: "sign_shown", sign: s });
    }
    if (this.extraAt !== null && now >= this.extraAt) {
      this.extraAt = null;
      this.roll(out, true);
    }
  }
  private queue() {
    this.nextAt += this.level.gap * (0.86 + this.rng() * 0.28);
    this.next = null;
  }
  private roll(out: RaceEvent[], withSign: boolean) {
    const side = this.side(), k = side === "R" ? 1 : -1, v = Math.max(8, this.car.v), most = this.half + 1, seen = this.seen("obstacle", v);
    const to = Math.max(-most, Math.min(most, this.car.u + k * (0.15 + this.rng() * 0.55)));
    const o: Obstacle = { id: ++this.id, kind: this.obstacleKind(), side, s: this.car.s + v * seen, from: to + k * 15, to, u: to + k * 15, r: 1.1 + this.rng() * 0.2, shownAt: this.time, rollS: seen * 0.5, hitAt: null, reactionMs: null, animal: this.animal !== null, withSign, done: false };
    this.obstacles.push(o);
    out.push({ type: "obstacle_shown", obstacle: o });
  }

  private meet(out: RaceEvent[]) {
    const d = this.car;
    for (const o of this.obstacles) {
      const k = Math.min(1, (this.time - o.shownAt) / o.rollS);
      o.u = o.from + (o.to - o.from) * (1 - (1 - k) ** 2);
      if (o.done) continue;
      if (Math.abs(o.s - d.s) < o.r + 1.9 && Math.abs(o.u - d.u) < o.r + CAR_HALF) {
        o.hitAt = this.time;
        o.done = true;
        d.v *= 0.5;
        d.vx *= 0.5;
        d.vz *= 0.5;
        d.knock = 1;
        this.goodS *= CRASH_KEEPS;
        this.boostLeft = 0;
        this.merit -= 1.2;
        this.streak = 0;
        out.push({ type: "crash", obstacle: o }, { type: "obstacle_done", obstacle: o });
      } else if (d.s > o.s + o.r + 1.9) {
        o.done = true;
        this.merit += 0.5;
        this.well();
        out.push({ type: "obstacle_done", obstacle: o });
      }
    }
    for (const s of this.signs) if (!s.done && d.s >= s.s) {
      s.done = true;
      if (s.go === (s.answerMs !== null)) {
        if (!s.go) this.merit += 0.5;
        this.well();
      } else this.streak = 0;
      out.push({ type: "sign_done", sign: s });
    }
    this.obstacles = this.obstacles.filter((o) => o.s > d.s - 30);
    this.signs = this.signs.filter((s) => s.s > d.s - 30);
  }
  private well() {
    this.streak++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
  }

  private moveAnimal(out: RaceEvent[]) {
    const c = this.settings, d = this.car, a = this.animal;
    if (a) {
      a.k = (this.time - a.shownAt) / ANIMAL_S;
      // It runs along, a little slower than the car, then falls behind and turns away.
      const away = a.k <= 1 ? 33 - 10 * a.k : 23 - 30 * ((a.k - 1) / 0.25);
      a.s = d.s + away;
      // It stays at the same place across the picture wherever the car is on the road, but never comes onto the road.
      const k = a.side === "R" ? 1 : -1, u = Math.max(this.half + 4.5, Math.min(21, 0.55 * Math.max(23, away) + k * d.u * 0.8));
      a.u = k * (a.k <= 1 ? u : Math.max(Math.abs(a.u), u) + 0.12);
      if (a.k < 1.25) return;
      this.animal = null;
      out.push({ type: "animal_gone", animal: a });
      this.animalAt = this.time + ANIMAL_EVERY_S[c.animals === "many" ? "many" : "few"] - ANIMAL_S;
      return;
    }
    if (c.animals === "none" || this.practice || this.finishAt !== null || this.time < this.animalAt || d.v > this.cruise * 1.1 || d.v < this.cruise * 0.7 || !this.road.straight(d.s, Math.min(STRAIGHT_M, d.v * 4.1))) return;
    const side = this.animalSide();
    this.animal = { id: ++this.id, kind: this.animalKind(), side, shownAt: this.time, s: d.s + 33, u: (side === "R" ? 1 : -1) * 18, k: 0 };
    out.push({ type: "animal", animal: this.animal });
  }

  /** Rivals keep the race close: where each one drives depends on how well the player does, not on its own engine. */
  private moveRival(r: Rival, dt: number) {
    const d = this.car, gap = r.s - d.s, want = Math.max(-46, Math.min(105, (r.worth - this.merit) * 13 + (r.worth > this.merit ? 9 : -9)));
    const v = Math.max(0, d.v + Math.max(-7, Math.min(8, (want - gap) * 0.35)));
    r.v += Math.max(-9, Math.min(12, v - r.v)) * dt;
    r.s += r.v * dt;
    let lane = r.lane;
    for (const o of this.obstacles) if (!o.done && o.s > r.s - 3 && o.s - r.s < 32 && Math.abs(o.to - lane) < 2.5) lane = o.to + (lane >= o.to ? 2.9 : -2.9);
    // It makes room for the player.
    if (Math.abs(gap) < 11 && Math.abs(d.u - lane) < 2.9) lane = d.u + (r.u >= d.u ? 3 : -3);
    r.u += Math.max(-4.5, Math.min(4.5, (lane - r.u) * 2.2)) * dt;
  }

  /** The time is almost over: the line stands where the car will be then, and nothing new comes before it. */
  finish(secondsLeft: number): void {
    this.finishAt ??= this.car.s + Math.max(20, this.car.v * secondsLeft);
  }
}

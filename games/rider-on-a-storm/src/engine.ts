/**
 * The rules of the ride (ADR 0047). Pure: `update` moves it by the time Session Rules says has passed; nothing here
 * reads a clock. Speeds are in kph; the drawing turns them into metres.
 */
import { buildCourse, HALF_WIDTH, NARROW_HALF_WIDTH, partAt, seeded, type Course, type Helper, type Obstacle, type Segment, type Token } from "./course.ts";
import { sideOf, type HelperRecord, type ObstacleRecord, type RideRecord, type SpeedChange, type SprintRecord, type TokenTally } from "./report.ts";
import type { PerQuarter, RiderSettings, Thing } from "./settings.ts";

/** Half the width that hits, in metres, the rider included. */
export const REACH = { meteor: 1.35, block: 1.6, alien: 1.15, token: 0.85, ramp: 1.2, pack: 1.1, jet: 1.1 } as const;
const STEER_MPS = 9;
const JET_KPH = 15;
const JET_S = 3;
const MIN_REACTION_S = 0.1;
/** Seconds ahead that things come into view: the faster the ride, the later. */
export function lookAhead(kph: number): number {
  return Math.max(1.5, 4 - Math.max(0, kph - 10) * 0.045);
}

export interface Steering {
  /** Where the finger wants the rider to be, in metres from the middle; wins over `axis`. */
  target?: number | null;
  /** −1 (left) to 1 (right), from the arrow keys or a controller. */
  axis?: number;
}

export type RideEvent =
  | { type: "segment"; segment: Segment }
  | { type: "token"; total: number }
  | { type: "faster" }
  | { type: "crash"; obstacle: Obstacle }
  | { type: "protected"; obstacle: Obstacle }
  | { type: "stolen" }
  | { type: "robbed_later" }
  | { type: "jump" }
  | { type: "pack" }
  | { type: "jet" }
  | { type: "passed"; obstacle: Obstacle; record: ObstacleRecord; appeared_s: number }
  | { type: "pit"; sprint: number; object: Thing; options: number[] }
  | { type: "answered" }
  | { type: "done" };

interface Watch {
  o: Obstacle;
  /** Course time it came into view, and where the rider was. */
  seen: number;
  clock: number;
  inTheWay: boolean;
  away: -1 | 0 | 1;
  reaction: number | null;
  early: boolean;
}

export interface EngineOptions {
  settings: RiderSettings;
  seed: number;
  calm?: boolean;
  /** Practice: an easy stretch without counting, and nothing is recorded. */
  practice?: boolean;
}

export class RideEngine {
  readonly settings: RiderSettings;
  readonly course: Course;
  phase: "ride" | "pit" | "done" = "ride";
  /** Seconds of play so far, and seconds of riding (pit stops left out). */
  clock = 0;
  at = 0;
  x = 0;
  /** Sideways speed, metres a second. */
  vx = 0;
  /** The speed that counts, before a jet pack's burst. */
  kph: number;
  tokens = 0;
  packs = 0;
  /** Course time until which the path is narrow, a jet pack pushes, or the rider is in the air. */
  narrowUntil = -1;
  narrowFrom = -1;
  jetUntil = -1;
  airUntil = -1;
  airFrom = -1;
  pit: { sprint: number; object: Thing; options: number[]; left_s: number } | null = null;
  private seg = 0;
  private stepTokens = 0;
  private owesPack = false;
  private jumping = false;
  private nextObstacle = 0;
  private nextToken = 0;
  private nextHelper = 0;
  private nextSeen = 0;
  private watching: Watch[] = [];
  private moved = new Map<number, number>();
  private taken = new Set<Token | Helper | Obstacle>();
  private readonly rng: () => number;
  private readonly calm: boolean;
  private rec = {
    obstacles: [] as ObstacleRecord[],
    tallies: new Map<string, TokenTally>(),
    helpers: [] as HelperRecord[],
    sprints: [] as SprintRecord[],
    speed: [] as SpeedChange[],
    narrow: [] as Array<{ from_s: number; to_s: number }>,
    packs: { collected: 0, used: 0, stolen: 0 },
    top: 0,
  };

  constructor(o: EngineOptions) {
    this.settings = o.practice ? { ...o.settings, free_ride_s: 60, sprints: [], extra_sprint: false, obstacles: { meteor: true, block: false, alien: false } } : o.settings;
    this.course = buildCourse(this.settings, o.seed);
    this.rng = seeded(o.seed ^ 0x5f3759df);
    this.kph = this.settings.speed_start;
    this.rec.top = this.kph;
    this.calm = o.calm === true;
  }

  get segment(): Segment {
    return this.course.segments[Math.min(this.seg, this.course.segments.length - 1)]!;
  }
  /** What the speed display shows. */
  get speed(): number {
    return this.kph + (this.at < this.jetUntil ? JET_KPH : 0);
  }
  get narrow(): boolean {
    return this.at < this.narrowUntil;
  }
  get airborne(): boolean {
    return this.at < this.airUntil;
  }
  halfWidthAt(at: number): number {
    if (at <= this.narrowFrom || at >= this.narrowUntil) return HALF_WIDTH;
    const k = Math.min(1, (at - this.narrowFrom) / 0.6, (this.narrowUntil - at) / 0.6);
    return HALF_WIDTH + (NARROW_HALF_WIDTH - HALF_WIDTH) * k;
  }
  /** Where an obstacle stands: on a narrow path it moves so that there is a way past, when the settings ask for it. */
  obstacleX(o: Obstacle): number {
    return this.moved.get(o.id) ?? o.x;
  }
  isTaken(x: Token | Helper | Obstacle): boolean {
    return this.taken.has(x);
  }
  /** Things to look at right now. */
  items() {
    return this.phase === "ride" ? this.segment.items.filter((i) => this.at >= i.from && this.at < i.to) : [];
  }
  /** The object to count, while it is introduced at the start of a sprint. */
  introduced(): Thing | null {
    const s = this.segment;
    return this.phase === "ride" && s.kind !== "free" && this.at - s.from < this.settings.intro_s ? this.settings.sprints[s.row]!.object : null;
  }

  update(seconds: number, steering: Steering = {}): RideEvent[] {
    const out: RideEvent[] = [];
    let left = Math.max(0, seconds);
    if (this.clock === 0 && left > 0 && this.at === 0) out.push({ type: "segment", segment: this.segment });
    while (left > 1e-9 && this.phase !== "done") {
      const dt = Math.min(left, 1 / 60);
      left -= dt;
      this.clock += dt;
      if (this.phase === "pit") this.waitForAnswer(dt, out);
      else this.ride(dt, steering, out);
    }
    return out;
  }

  /** The rider picks one of the four numbers. */
  answer(value: number): RideEvent[] {
    const out: RideEvent[] = [];
    if (this.phase !== "pit" || !this.pit?.options.includes(value)) return out;
    const r = this.rec.sprints[this.rec.sprints.length - 1]!;
    r.answer = value;
    r.answer_ms = Math.round((this.settings.pit_s - this.pit.left_s) * 1000);
    this.leavePit(out);
    return out;
  }

  // ---------------------------------------------------------------- riding

  private ride(dt: number, steering: Steering, out: RideEvent[]) {
    const seg = this.segment;
    this.steer(dt, steering);
    const before = this.at;
    this.at = Math.min(seg.to, before + dt);
    this.look(seg);
    const tokens = this.course.tokens, helpers = this.course.helpers, obstacles = this.course.obstacles;
    for (; this.nextHelper < helpers.length && helpers[this.nextHelper]!.at <= this.at; this.nextHelper++) this.passHelper(helpers[this.nextHelper]!, out);
    for (; this.nextToken < tokens.length && tokens[this.nextToken]!.at <= this.at; this.nextToken++) this.passToken(tokens[this.nextToken]!, out);
    for (; this.nextObstacle < obstacles.length && obstacles[this.nextObstacle]!.at <= this.at; this.nextObstacle++) this.passObstacle(obstacles[this.nextObstacle]!, out);
    this.rec.top = Math.max(this.rec.top, this.speed);
    if (this.at >= seg.to) this.endSegment(seg, out);
  }

  private steer(dt: number, s: Steering) {
    const limit = this.halfWidthAt(this.at) - 0.4;
    const from = this.x;
    if (s.target != null) this.x += clamp(s.target - this.x, -STEER_MPS * dt, STEER_MPS * dt);
    else if (s.axis) this.x += clamp(s.axis, -1, 1) * STEER_MPS * 0.8 * dt;
    this.vx = (this.x - from) / dt; // what the rider chose, before the edge of the path pushes back
    this.x = clamp(this.x, -limit, limit);
    for (const w of this.watching) {
      if (!w.inTheWay || w.reaction !== null || w.early || Math.abs(this.vx) < 0.6) continue;
      if (w.away !== 0 && Math.sign(this.vx) !== w.away) continue;
      if (this.clock - w.clock < MIN_REACTION_S) w.early = true; // already on the move: not a reaction to this one
      else w.reaction = this.clock - w.clock;
    }
  }

  /** Obstacles that come into view now. */
  private look(seg: Segment) {
    const obstacles = this.course.obstacles, ahead = lookAhead(this.speed);
    for (; this.nextSeen < obstacles.length; this.nextSeen++) {
      const o = obstacles[this.nextSeen]!;
      if (o.at > seg.to || o.at - this.at > ahead) return;
      if (this.settings.narrow_way_past && this.narrowUntil > o.at && this.narrowFrom < o.at) this.moved.set(o.id, wayPast(o));
      const gap = this.x - this.obstacleX(o);
      this.watching.push({ o, seen: this.at, clock: this.clock, inTheWay: Math.abs(gap) < REACH[o.type], away: Math.abs(gap) < 0.15 ? 0 : gap > 0 ? 1 : -1, reaction: null, early: false });
    }
  }
  /** Has this obstacle come into view? */
  inView(o: Obstacle): boolean {
    return o.id < this.nextSeen;
  }

  private passToken(t: Token, out: RideEvent[]) {
    if (Math.abs(t.x) > this.halfWidthAt(t.at) - 0.3) return; // off a narrow path: out of reach, so not counted
    const sprint = this.segment.n, side = sideOf(t.x), key = `${t.part}/${side}/${sprint}`;
    let tally = this.rec.tallies.get(key);
    if (!tally) this.rec.tallies.set(key, (tally = { part: t.part, side, sprint, in_reach: 0, collected: 0 }));
    tally.in_reach += 1;
    if (Math.abs(this.x - t.x) > REACH.token) return;
    this.taken.add(t);
    tally.collected += 1;
    this.tokens += 1;
    out.push({ type: "token", total: this.tokens });
    if (++this.stepTokens >= this.settings.tokens_per_step) {
      this.stepTokens = 0;
      if (this.kph < this.settings.speed_max) {
        this.setSpeed(this.kph + this.settings.speed_step, "tokens");
        out.push({ type: "faster" });
      }
    }
  }

  private passHelper(h: Helper, out: RideEvent[]) {
    const reachable = Math.abs(h.x) < this.halfWidthAt(h.at) - 0.2;
    if (!reachable) return;
    const got = Math.abs(this.x - h.x) <= REACH[h.type];
    this.rec.helpers.push({ type: h.type, side: sideOf(h.x), part: h.part, sprint: this.segment.n, collected: got });
    if (!got) return;
    this.taken.add(h);
    if (h.type === "ramp") {
      this.jumping = true;
      this.airFrom = this.at;
      this.airUntil = this.at + 1.35;
      out.push({ type: "jump" });
    } else if (h.type === "jet") {
      this.jetUntil = this.at + JET_S;
      out.push({ type: "jet" });
    } else {
      this.rec.packs.collected += 1;
      if (this.owesPack) {
        this.owesPack = false;
        this.rec.packs.stolen += 1;
        out.push({ type: "stolen" });
      } else {
        this.packs += 1;
        out.push({ type: "pack" });
      }
    }
  }

  private passObstacle(o: Obstacle, out: RideEvent[]) {
    const i = this.watching.findIndex((w) => w.o === o);
    const w = i >= 0 ? this.watching.splice(i, 1)[0]! : null;
    const touches = Math.abs(this.x - this.obstacleX(o)) < REACH[o.type];
    const kph = this.speed;
    let outcome: ObstacleRecord["outcome"] = "avoided";
    if (this.jumping) outcome = "jumped";
    else if (touches) outcome = this.settings.pack_protects[o.type] && this.packs > 0 ? "protected" : "hit";
    this.jumping = false;
    if (outcome === "protected") {
      this.packs -= 1;
      this.rec.packs.used += 1;
      this.taken.add(o);
      out.push({ type: "protected", obstacle: o });
    } else if (outcome === "hit") {
      this.taken.add(o);
      out.push({ type: "crash", obstacle: o });
      const loss = this.settings.speed_loss[o.type];
      if (loss) this.setSpeed(this.kph - loss, o.type);
      if (o.type === "block" && this.settings.narrow_s > 0) {
        if (this.narrow) this.rec.narrow[this.rec.narrow.length - 1]!.to_s = this.at + 0.3 + this.settings.narrow_s;
        else {
          this.narrowFrom = this.at + 0.3;
          this.rec.narrow.push({ from_s: this.narrowFrom, to_s: this.narrowFrom + this.settings.narrow_s });
        }
        this.narrowUntil = this.at + 0.3 + this.settings.narrow_s;
      }
      if (o.type === "alien") {
        if (this.packs > 0) {
          this.packs -= 1;
          this.rec.packs.stolen += 1;
          out.push({ type: "stolen" });
        } else {
          this.owesPack = true;
          out.push({ type: "robbed_later" });
        }
      }
    }
    const record: ObstacleRecord = {
      type: o.type,
      side: sideOf(o.x),
      part: o.part,
      sprint: this.segment.n,
      outcome,
      reaction_ms: w?.reaction != null && outcome !== "jumped" ? Math.round(w.reaction * 1000) : null,
      in_the_way: w?.inTheWay ?? false,
      kph,
      at_s: round(this.clock),
    };
    this.rec.obstacles.push(record);
    out.push({ type: "passed", obstacle: o, record, appeared_s: w ? w.clock : this.clock });
  }

  private setSpeed(kph: number, cause: SpeedChange["cause"]) {
    const next = clamp(kph, this.settings.speed_start, this.settings.speed_max);
    if (next === this.kph) return;
    this.kph = next;
    this.rec.speed.push({ at_s: round(this.clock), kph: next, cause });
  }

  // ---------------------------------------------------------------- sprints and pit stops

  private endSegment(seg: Segment, out: RideEvent[]) {
    if (!seg.question) return this.next(out);
    const row = this.settings.sprints[seg.row]!;
    const per = (counts: boolean) => [0, 1, 2, 3].map((q) => seg.items.filter((i) => i.counts === counts && i.quarter === q).length) as PerQuarter;
    const objects = per(true), correct = objects.reduce((a, b) => a + b, 0);
    const options = this.options(correct);
    this.rec.sprints.push({ n: seg.n, object: row.object, distractors: row.distractors, objects, decoys: per(false), correct, options, answer: null, answer_ms: null });
    this.pit = { sprint: seg.n, object: row.object, options, left_s: this.settings.pit_s };
    this.phase = "pit";
    this.vx = 0;
    out.push({ type: "pit", sprint: seg.n, object: row.object, options });
  }

  /** The right number, one more, one less, and one that is clearly wrong, in random order. */
  private options(correct: number): number[] {
    const far = 4 + Math.floor(this.rng() * 3);
    const wrong = correct - far > 0 && this.rng() < 0.5 ? correct - far : correct + far;
    const a = [correct, correct + 1, correct > 0 ? correct - 1 : correct + 2, wrong];
    for (let i = 3; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }

  private waitForAnswer(dt: number, out: RideEvent[]) {
    this.pit!.left_s -= dt;
    if (this.pit!.left_s <= 1e-9) this.leavePit(out);
  }

  private leavePit(out: RideEvent[]) {
    this.pit = null;
    this.phase = "ride";
    this.setSpeed(this.kph - this.settings.pit_drop, "pit_stop");
    out.push({ type: "answered" });
    this.next(out);
  }

  private next(out: RideEvent[]) {
    const over = this.settings.end === "finish_sprint" && this.clock >= this.settings.game_s;
    if (over || this.seg + 1 >= this.course.segments.length) {
      this.phase = "done";
      out.push({ type: "done" });
      return;
    }
    this.seg += 1;
    out.push({ type: "segment", segment: this.segment });
  }

  record(): RideRecord {
    return {
      v: 1,
      obstacles: this.rec.obstacles,
      tokens: [...this.rec.tallies.values()],
      helpers: this.rec.helpers,
      sprints: this.rec.sprints,
      speed: this.rec.speed,
      packs: this.rec.packs,
      narrow: this.rec.narrow.map((n) => ({ from_s: round(n.from_s), to_s: round(n.to_s) })),
      tokens_total: this.tokens,
      top_kph: this.rec.top,
      calm: this.calm,
    };
  }

  /** Whether the path turns left or right, or runs straight, right now. */
  get part() {
    return partAt(this.course.turns, this.at);
  }
}

/** On a narrow path, an obstacle moves towards the side it is on until the rider fits past it. */
function wayPast(o: Obstacle): number {
  const side = o.x < 0 ? -1 : 1;
  const free = NARROW_HALF_WIDTH - 0.4; // where the rider can be
  return side * Math.max(Math.min(Math.abs(o.x), NARROW_HALF_WIDTH - 0.4), REACH[o.type] - free + 0.9);
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const round = (v: number) => Math.round(v * 100) / 100;

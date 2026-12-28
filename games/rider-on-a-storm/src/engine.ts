/**
 * The rules of the ride (ADR 0047). Pure: `update` moves it by the time Session Rules says has passed; nothing here
 * reads a clock. Speeds are in kph; the drawing turns them into metres.
 */
import { buildCourse, HALF_WIDTH, LINE_HALF_WIDTH, lineX, NARROW_HALF_WIDTH, partAt, seeded, type Course, type Helper, type Obstacle, type Segment, type Token } from "./course.ts";
import { LINE_EVERY_MS, LINE_SETTLE_S, sideOf, type HelperRecord, type ObstacleRecord, type RideRecord, type SpeedChange, type SprintRecord, type TokenTally } from "./report.ts";
import type { PerQuarter, RiderSettings, Thing } from "./settings.ts";

/** Half the width that hits, in metres, the rider included. */
export const REACH = { meteor: 1.35, block: 1.6, alien: 1.15, token: 0.85, ramp: 1.2, pack: 1.1, jet: 1.1 } as const;
const STEER_MPS = 9;
const JET_KPH = 15;
const JET_S = 3;
const MIN_REACTION_S = 0.1;
/** An obstacle appears this far beside the rider, so it is in the way and one side is the shorter way out. */
const BESIDE = 0.35;
/** A move counts as steering once it is this long; it is timed from where it began. */
const MOVE_M = 0.35;
/** A move is over when the rider stands still this long, or comes back this far. */
const STILL_S = 0.12;
const BACK_M = 0.1;
/** How long the rider is in the air: shorter than the time between two obstacles. */
const AIR_S = 0.8;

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
  reaction: number | null;
  /** The game was paused while it was in view: the time says nothing. */
  spoiled: boolean;
}
/** The move the rider is making now. */
interface Move {
  dir: number;
  x: number;
  clock: number;
  peak: number;
  peakClock: number;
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
  private move: Move | null = null;
  private nextObstacle = 0;
  private nextToken = 0;
  private nextHelper = 0;
  private nextSeen = 0;
  private watching: Watch[] = [];
  private placed = new Map<number, number>();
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
    line: { x: [] as number[], line: [] as number[] },
    interruptions: 0,
  };

  constructor(o: EngineOptions) {
    this.settings = o.practice ? { ...o.settings, line_s: Math.min(4, o.settings.line_s), free_ride_s: 60, obstacles_n: 16, sprints: [], extra_sprint: false, obstacles: { meteor: true, block: false, alien: false } } : o.settings;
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
    const line = this.course.line;
    if (line && at < line.to + 1) return at <= line.to ? LINE_HALF_WIDTH : LINE_HALF_WIDTH + (HALF_WIDTH - LINE_HALF_WIDTH) * (at - line.to);
    if (at <= this.narrowFrom || at >= this.narrowUntil) return HALF_WIDTH;
    const k = Math.min(1, (at - this.narrowFrom) / 0.6, (this.narrowUntil - at) / 0.6);
    return HALF_WIDTH + (NARROW_HALF_WIDTH - HALF_WIDTH) * k;
  }
  /** Where an obstacle stands: from the moment it appears, where it is in the rider's way. */
  obstacleX(o: Obstacle): number {
    return this.placed.get(o.id) ?? o.x;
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
    return this.phase === "ride" && isCounting(s) && this.at - s.from < this.settings.intro_s ? this.settings.sprints[s.row]!.object : null;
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

  /** The game was paused: an obstacle in view was seen for longer than the clock says. */
  interrupt() {
    this.rec.interruptions += 1;
    this.move = null;
    for (const w of this.watching) w.spoiled = true;
  }

  // ---------------------------------------------------------------- riding

  private ride(dt: number, steering: Steering, out: RideEvent[]) {
    const seg = this.segment;
    this.steer(dt, steering);
    const before = this.at;
    this.at = Math.min(seg.to, before + dt);
    this.look(seg);
    if (seg.kind === "line") this.follow();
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
    this.followMove(from, dt);
    const m = this.move;
    if (!m || Math.abs(m.peak - m.x) < MOVE_M) return;
    for (const w of this.watching) {
      // Already on the move when it appeared: not a reaction to this one. A later move still can be.
      if (!w.inTheWay || w.spoiled || w.reaction !== null || m.clock - w.clock < MIN_REACTION_S) continue;
      const o = this.obstacleX(w.o), reach = REACH[w.o.type];
      const away = Math.abs(m.x - o) < reach && Math.abs(o + m.dir * reach) <= limit;
      if (away) w.reaction = m.clock - w.clock;
    }
  }
  /** Where the current move began. A finger sends its place in small jumps, so a short stop is still the same move. */
  private followMove(from: number, dt: number) {
    const m = this.move, by = this.x - from;
    if (!m) {
      if (Math.abs(by) / dt >= 0.3) this.move = { dir: Math.sign(by), x: from, clock: this.clock - dt, peak: this.x, peakClock: this.clock };
    } else if ((this.x - m.peak) * m.dir > 0) {
      m.peak = this.x;
      m.peakClock = this.clock;
    } else if ((m.peak - this.x) * m.dir > BACK_M) this.move = { dir: -m.dir, x: m.peak, clock: m.peakClock, peak: this.x, peakClock: this.clock };
    else if (this.clock - m.peakClock > STILL_S) this.move = null;
  }

  /** The place of the rider and of the line, ten times a second, once the rider has had time to reach it. */
  private follow() {
    const r = this.rec.line;
    if (this.at < LINE_SETTLE_S + (r.x.length * LINE_EVERY_MS) / 1000 - 1e-9) return;
    r.x.push(round(this.x));
    r.line.push(round(lineX(this.course.line!, this.at)));
  }

  /** Obstacles that come into view now, each in the way of where the rider is. */
  private look(seg: Segment) {
    const obstacles = this.course.obstacles;
    for (; this.nextSeen < obstacles.length; this.nextSeen++) {
      const o = obstacles[this.nextSeen]!;
      if (o.at > seg.to || o.at - this.at > this.settings.warn_s) return;
      const x = this.inTheWay(o);
      this.placed.set(o.id, x);
      this.watching.push({ o, seen: this.at, clock: this.clock, inTheWay: Math.abs(this.x - x) < REACH[o.type], reaction: null, spoiled: false });
    }
  }
  /** Beside the rider, on the side it was planned. On a narrow path it leaves a way past, when the settings ask for it. */
  private inTheWay(o: Obstacle): number {
    const free = this.halfWidthAt(o.at) - 0.4, x = clamp(this.x + Math.sign(o.x) * BESIDE, -free, free);
    const least = this.settings.narrow_way_past ? REACH[o.type] - free + 0.9 : 0;
    return Math.abs(x) >= least ? x : (Math.sign(x) || Math.sign(o.x)) * least;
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
      this.airFrom = this.at;
      this.airUntil = this.at + AIR_S;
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
    if (touches) outcome = this.settings.pack_protects[o.type] && this.packs > 0 ? "protected" : "hit";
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
      side: sideOf(this.obstacleX(o)),
      part: o.part,
      sprint: this.segment.n,
      ...(o.extra ? { extra: true as const } : {}),
      outcome,
      reaction_ms: w?.reaction != null ? Math.round(w.reaction * 1000) : null,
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
    this.move = null;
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
      ...(this.rec.line.x.length ? { line: this.rec.line } : {}),
      interruptions: this.rec.interruptions,
      calm: this.calm,
    };
  }

  /** Whether the path turns left or right, or runs straight, right now. */
  get part() {
    return partAt(this.course.turns, this.at);
  }
}

/** A stretch with things to count. */
export const isCounting = (s: Segment) => s.kind === "sprint" || s.kind === "extra";

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const round = (v: number) => Math.round(v * 100) / 100;

/** One flight along the line and through the gates (ADR 0054). Pure: it is told the time and never reads one. */
import { lineAt, type Plan, type PlannedGate } from "./course.ts";
import { LINE_EVERY_MS, LINE_SETTLE_MS, recordOf, type GateRecord, type OnTimeRecord } from "./report.ts";
import { LATE_S } from "./settings.ts";

export type Now =
  | { type: "intro"; part: 1 | 2 }
  /** Seconds into the line. */
  | { type: "line"; s: number }
  /** The gate ahead, whether it has changed, and the seconds until the ship arrives. */
  | { type: "gates"; at: number; gate: PlannedGate | null; told: boolean; left_s: number }
  | { type: "over" };
/** After a pause the player gets this long to find the line again. */
const FIND_MS = 2000;
/** A gate stays in the picture this long after the ship arrived. */
export const PASS_MS = 250;

export class Run {
  readonly gates: GateRecord[];
  readonly line: OnTimeRecord["line"] = { ship: [], line: [] };
  /** The ship's place across the track, from 0 to 1. */
  ship = 0.5;
  private sample: number;
  private changed = -1;

  constructor(readonly plan: Plan, private readonly swing_s: number) {
    this.gates = plan.gates.map(recordOf);
    this.sample = plan.line.from + LINE_SETTLE_MS;
  }

  lineAt = (s: number) => lineAt(s, this.swing_s);

  /** `t` is the moment of the picture about to be drawn. */
  update(t: number): Now {
    const { line, gates, gates_from, ends } = this.plan;
    if (t < line.from) return { type: "intro", part: 1 };
    if (t < line.to) {
      if (t >= this.sample) {
        this.line.ship.push(Math.round(this.ship * 1000));
        this.line.line.push(Math.round(this.lineAt((t - line.from) / 1000) * 1000));
        // A device that stood still leaves a hole, not a row of equal places.
        while (this.sample <= t) this.sample += LINE_EVERY_MS;
      }
      return { type: "line", s: (t - line.from) / 1000 };
    }
    if (t < gates_from) return { type: "intro", part: 2 };
    if (t >= ends + LATE_S * 1000) return { type: "over" };
    for (let i = this.changed + 1; i < gates.length && t >= gates[i]!.tell; i++) {
      this.changed = i;
      // Its change was seen only if the ship has not arrived yet.
      if (t < gates[i]!.due) this.gates[i]!.drawn = Math.round(t);
    }
    const at = gates.findIndex((g) => t < g.due + PASS_MS), gate = gates[at] ?? null;
    return { type: "gates", at, gate, told: !!gate && t >= gate.tell, left_s: gate ? (gate.due - t) / 1000 : 0 };
  }

  /** A press at `t`, which can be a moment before the newest picture. Gives the gate it belongs to, if any. */
  press(t: number): GateRecord | null {
    const i = this.gates.findLastIndex((g) => g.drawn !== null && g.drawn <= t), g = this.gates[i];
    if (!g || g.cut) return null;
    g.presses.push(Math.round(t - g.due));
    return g;
  }

  /** A pause: the gate it interrupted is not counted, and the line gets a moment to be found again. */
  interrupt(t: number): void {
    const { line, gates, gates_from } = this.plan;
    if (t >= line.from && t < line.to) this.sample = Math.max(this.sample, t + FIND_MS);
    if (t < gates_from) return;
    // From one gate's last moment to the next one's.
    const i = gates.findIndex((g) => t < g.due + LATE_S * 1000);
    if (i >= 0) this.gates[i]!.cut = true;
  }
}

/** Coming Closer on the Progress page: the sentence, the strip and the breakdown, from one session's stop marks. */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { GameSessionView } from "@emb/contracts";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { ComingCloserCard, breakdown, marksOf, type StopMark } from "../src/routes/patients/depth-stops.tsx";

const mark = (over: Partial<StopMark>): StopMark => ({ e: 0, c: "o", w: "a", k: "c", r: 0, d: "ltr", l: 5, ...over });
const session = (id: string, ended: string, metrics: Record<string, unknown>, game = "coming-closer"): GameSessionView =>
  ({ id, game_id: game, status: "time_up", session_mode: "timed", difficulty: 2, hemisphere: "right", monochrome: false, region: null, started_at: null, ended_at: ended, active_ms: 300000, accuracy: 0.5, rt_median_ms: null, trials_total: 4, correct: 2, errors: 2, lives_lost: 0, highest_level: 6, planned_session_id: null, seq: null, metrics, counts: true, review: null, assignment_id: null, assignment_name: null });
const date = (s: string) => s.slice(0, 10);
const show = (sessions: GameSessionView[], locale: "en" | "he" = "en") =>
  render(
    <PrefsProvider initialLocale={locale}>
      <ComingCloserCard sessions={sessions} date={date} />
    </PrefsProvider>,
  );

const stops: StopMark[] = [
  mark({ e: -0.22, c: "e" }),
  mark({ e: -0.18, c: "e", d: "rtl" }),
  mark({ e: 0.02, c: "o" }),
  mark({ e: -0.04, c: "o", w: "r", d: "rtl" }),
  mark({ e: 0.31, c: "l", w: "r", k: "s" }),
  mark({ e: null, c: "n" }),
];

describe("the breakdown", () => {
  it("counts rounds, on-time stops and the distance from the fit for each kind of round", () => {
    const rows = breakdown(stops);
    expect(rows.find((r) => r.id === "approach")).toMatchObject({ rounds: 4, onTime: 1 });
    expect(rows.find((r) => r.id === "approach")!.error).toBeCloseTo((0.22 + 0.18 + 0.02) / 3, 9);
    expect(rows.find((r) => r.id === "retreat")).toMatchObject({ rounds: 2, onTime: 1 });
    expect(rows.find((r) => r.id === "steps")).toMatchObject({ rounds: 1, onTime: 0 });
    expect(rows.find((r) => r.id === "left")).toMatchObject({ rounds: 2, onTime: 1 });
  });

  it("leaves out a split when only one side of it was played", () => {
    const ids = breakdown(stops).map((r) => r.id);
    expect(ids).not.toContain("rotation");
    expect(ids).not.toContain("noRotation");
    expect(ids).not.toContain("vertical");
    expect(breakdown([mark({}), mark({})])).toEqual([]);
  });
});

describe("the card", () => {
  it("is not shown without a Coming Closer session that has stop marks", () => {
    const { container } = show([session("a", "2026-12-01T10:00:00Z", { stops }, "in-my-skin"), session("b", "2026-12-02T10:00:00Z", {})]);
    expect(container.textContent).toBe("");
    expect(marksOf(session("c", "2026-12-02T10:00:00Z", { stops: [{ e: "x", c: "o" }, null, 3, mark({})] }))).toHaveLength(1);
  });

  it("says how many stops were on time and which way the child leans, and draws one mark per stopped round", () => {
    const { container } = show([session("a", "2026-12-01T10:00:00Z", { stops, depth_error: 0.154, depth_bias: -0.118, depth_spread: 0.2 })]);
    expect(screen.getByText(/On time in 2 of 6 rounds\./)).toBeTruthy();
    expect(screen.getByText(/Tends to stop early, by about 12% of the contour's size\./)).toBeTruthy();
    expect(screen.getByText("Early by 12%")).toBeTruthy();
    expect(screen.getByText("15%")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Stops in this session: 2 on time, 2 too early, 1 too late, 1 with no stop." })).toBeTruthy();
    expect(container.querySelectorAll("figure > svg .depthstops__dot--on")).toHaveLength(2);
    expect(container.querySelectorAll("figure > svg .depthstops__dot--off")).toHaveLength(3);
    expect(screen.getByText("1 round had no stop and is not on the strip.")).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByText("Coming closer")).toBeTruthy();
    expect(within(table).getByText("Moving away")).toBeTruthy();
  });

  it("puts early on the start side: the left in English, the right in Hebrew", () => {
    const early = [mark({ e: -0.4, c: "e" })];
    const en = show([session("a", "2026-12-01T10:00:00Z", { stops: early })]);
    const xEn = Number(en.container.querySelector("figure > svg .depthstops__dot--off")!.getAttribute("cx"));
    en.unmount();
    const he = show([session("a", "2026-12-01T10:00:00Z", { stops: early })], "he");
    const xHe = Number(he.container.querySelector("figure > svg .depthstops__dot--off")!.getAttribute("cx"));
    expect(xEn).toBeLessThan(320);
    expect(xHe).toBeGreaterThan(320);
  });

  it("shows the latest session first and lets the therapist pick another", () => {
    show([
      session("old", "2026-11-20T10:00:00Z", { stops: [mark({}), mark({})] }),
      session("new", "2026-12-01T10:00:00Z", { stops }),
    ]);
    expect(screen.getByText(/On time in 2 of 6 rounds\./)).toBeTruthy();
    expect((screen.getByLabelText("Session") as HTMLSelectElement).options).toHaveLength(2);
  });
});

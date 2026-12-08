/** Down They Go on the Progress page: the sentence, the kinds of slip and the side-by-side table, from one session. */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { GameSessionView } from "@emb/contracts";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { DownTheyGoCard, mainSlip, slipRows, slipsOf, type SlipCounts } from "../src/routes/patients/sorting-slips.tsx";

const counts = (over: Partial<SlipCounts> = {}): SlipCounts => ({ shown: 46, matches: 34, others: 8, colours: 4, wrong_side: 3, wrong_flick: 1, false_sort: 5, colour_slip: 2, missed: 4, ...over });
const session = (id: string, ended: string, metrics: Record<string, unknown>, rt: number | null = 1180, game = "down-they-go"): GameSessionView =>
  ({ id, game_id: game, status: "time_up", session_mode: "timed", difficulty: 3, hemisphere: "right", monochrome: false, region: null, started_at: null, ended_at: ended, active_ms: 180000, accuracy: 0.67, rt_median_ms: rt, trials_total: 46, correct: 31, errors: 15, lives_lost: 1, highest_level: 13, planned_session_id: null, seq: null, metrics, counts: true, review: null, assignment_id: null, assignment_name: null });
const show = (sessions: GameSessionView[]) =>
  render(
    <PrefsProvider initialLocale="en">
      <DownTheyGoCard sessions={sessions} date={(s) => s.slice(0, 10)} />
    </PrefsProvider>,
  );

describe("kinds of slip", () => {
  it("are counted against the pictures they could happen to, and a kind never shown is left out", () => {
    expect(slipRows(counts())).toEqual([
      { kind: "wrong_side", count: 3, outOf: 34 },
      { kind: "false_sort", count: 5, outOf: 8 },
      { kind: "colour_slip", count: 2, outOf: 4 },
      { kind: "wrong_flick", count: 1, outOf: 34 },
      { kind: "missed", count: 4, outOf: 46 },
    ]);
    expect(slipRows(counts({ others: 0, colours: 0, false_sort: 0, colour_slip: 0 })).map((r) => r.kind)).toEqual(["wrong_side", "wrong_flick", "missed"]);
  });

  it("name the one that happened most, and none when there is a tie or no slip", () => {
    expect(mainSlip(counts())).toBe("false_sort");
    expect(mainSlip(counts({ missed: 5 }))).toBeNull();
    expect(mainSlip(counts({ wrong_side: 0, wrong_flick: 0, false_sort: 0, colour_slip: 0, missed: 0 }))).toBeNull();
  });

  it("ignore a session whose counts are missing or damaged", () => {
    expect(slipsOf(session("a", "2026-12-01T10:00:00Z", {}))).toBeNull();
    expect(slipsOf(session("a", "2026-12-01T10:00:00Z", { slips: { ...counts(), missed: "x" } }))).toBeNull();
    expect(slipsOf(session("a", "2026-12-01T10:00:00Z", { slips: counts() }))).toEqual(counts());
  });
});

describe("the card", () => {
  it("is not shown without a Down They Go session that has counts", () => {
    const { container } = show([session("a", "2026-12-01T10:00:00Z", { slips: counts() }, 900, "coming-closer"), session("b", "2026-12-02T10:00:00Z", {})]);
    expect(container.textContent).toBe("");
  });

  it("says how many were sorted, how fast, and which slip was most common", () => {
    show([session("a", "2026-12-01T10:00:00Z", { slips: counts(), left_accuracy: 0.94, right_accuracy: 0.76, left_rt_ms: 1050, right_rt_ms: 1320 })]);
    expect(screen.getByText(/Sorted 31 of 46 pictures correctly, typically in 1\.2 s\./)).toBeTruthy();
    expect(screen.getByText(/Most slips were sorting a picture that matched neither side\./)).toBeTruthy();
    expect(screen.getByText("5 of 8")).toBeTruthy();
    expect(screen.getByText("Holding back a swipe")).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByText("On the left")).toBeTruthy();
    expect(within(table).getByText("94%")).toBeTruthy();
    expect(within(table).getByText("1.3 s")).toBeTruthy();
    expect(within(table).queryByText("Above")).toBeNull();
  });

  it("says so when there were no slips, and leaves the side table out when only one side has data", () => {
    show([session("a", "2026-12-01T10:00:00Z", { slips: counts({ wrong_side: 0, wrong_flick: 0, false_sort: 0, colour_slip: 0, missed: 0 }), left_accuracy: 1 }, null)]);
    expect(screen.getByText(/Sorted 46 of 46 pictures correctly\. No slips\./)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows the latest session first and lets the therapist pick another", () => {
    show([session("old", "2026-11-20T10:00:00Z", { slips: counts({ shown: 10, matches: 10, others: 0, colours: 0, wrong_side: 0, wrong_flick: 0, false_sort: 0, colour_slip: 0, missed: 0 }) }), session("new", "2026-12-01T10:00:00Z", { slips: counts() })]);
    expect(screen.getByText(/Sorted 31 of 46/)).toBeTruthy();
    expect((screen.getByLabelText("Session") as HTMLSelectElement).options).toHaveLength(2);
  });
});

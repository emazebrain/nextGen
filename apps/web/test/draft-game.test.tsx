/** A game that is still being built (ADR 0072): platform admins see it in the Library, nobody else does, and no protocol can hold it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router";
import { summarise, type RaceLog } from "@emb/game-sdk/race/metrics";
import { makeQueryClient } from "../src/App.tsx";
import { animalLooks } from "../src/challenge/eye/animals.ts";
import type { Trace } from "../src/challenge/eye/trace.ts";
import { RaceResults } from "../src/games/RaceResults.tsx";
import { GAMES, findDraft, findGame } from "../src/games/registry.ts";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { settingsFrom } from "../src/routes/draft-game.tsx";
import { GamePage, LibraryPage } from "../src/routes/library.tsx";

afterEach(() => vi.unstubAllGlobals());

function show(path: string, admin: boolean) {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ user: { id: "u1", email: "a@synthetic.test", name: "Ada" }, memberships: [], is_platform_admin: admin }), { status: 200, headers: { "content-type": "application/json" } }));
  const router = createMemoryRouter([{ path: "/library", element: <LibraryPage /> }, { path: "/library/:gameId", element: <GamePage /> }, { path: "/library/:gameId/preview", element: <p>race</p> }], { initialEntries: [path] });
  render(
    <PrefsProvider initialLocale="en">
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </PrefsProvider>,
  );
  return router;
}

describe("Canyon Run as a draft", () => {
  it("is in its own group of the Library for platform admins only", async () => {
    show("/library", true);
    expect(await screen.findByRole("heading", { name: "Racing games" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Canyon Run.*Not open to clinics yet/ })).toHaveAttribute("href", "/library/canyon-run");
    expect(screen.getByRole("link", { name: /Reef Run.*Not open to clinics yet/ })).toHaveAttribute("href", "/library/reef-run");
  });
  it("is hidden from everyone else, also by its address", async () => {
    show("/library/canyon-run", false);
    expect(await screen.findByText("Page not found")).toBeInTheDocument();
    expect(screen.queryByText("Canyon Run")).toBeNull();
  });
  it("is unknown to protocols", () => {
    expect(findGame("canyon-run")).toBeUndefined();
    expect(GAMES.some((g) => g.manifest.id === "canyon-run")).toBe(false);
  });
  it("starts with the chosen settings, and the camera only when asked for", async () => {
    const router = show("/library/canyon-run", true), user = userEvent.setup();
    expect(await screen.findByRole("checkbox", { name: /Measure eye movement/ })).not.toBeChecked();
    await user.click(screen.getByText("Game settings"));
    await user.selectOptions(screen.getByRole("combobox", { name: "Animals beside the road" }), "Many");
    await user.click(screen.getByRole("button", { name: "Start preview" }));
    const q = new URLSearchParams(router.state.location.search);
    expect(q.get("eyes")).toBeNull();
    expect(settingsFrom(findDraft("canyon-run")!.manifest, q)).toEqual({ animals: "many" });
  });
  it("drops settings its manifest doesn't know", () => {
    const q = new URLSearchParams({ "s.rivals": "99", "s.animals": "lions", "s.nothing": "1", "s.signs": "false", "s.no_go_percent": "30" });
    expect(settingsFrom(findDraft("canyon-run")!.manifest, q)).toEqual({ signs: false, no_go_percent: 30 });
  });
});

const log: RaceLog = {
  obstacles: [
    { t_ms: 5000, kind: "rock", side: "R", avoided: true, reaction_ms: 500, animal: false, with_sign: false },
    { t_ms: 15000, kind: "barrel", side: "L", avoided: false, reaction_ms: 700, animal: true, with_sign: false },
    { t_ms: 25000, kind: "wheel", side: "R", avoided: true, reaction_ms: 600, animal: false, with_sign: false },
  ],
  signs: [
    { t_ms: 8000, go: true, answer_ms: 600, animal: false, after_switch: false, with_obstacle: false },
    { t_ms: 18000, go: false, answer_ms: null, animal: true, after_switch: false, with_obstacle: false },
  ],
  animals: [{ t_ms: 14000, kind: "coyote", side: "L" }, { t_ms: 24000, kind: "horse", side: "R" }],
};
const engine = { time: 30, place: 2, topSpeed: 130, bestStreak: 3, strayPresses: 1, switchedAt: null, onRoadS: 27, offRoadS: 3, sway: { with: { m: 4, s: 4 }, without: { m: 5, s: 10 } } } as unknown as Parameters<typeof summarise>[1];

describe("Reef Run, a second game with the same rules", () => {
  it("says which side it is for, and offers its own pictures", async () => {
    show("/library/reef-run", true);
    expect(await screen.findByText("Speed boats in cold colors. Most obstacles drift in from the left.")).toBeInTheDocument(); // physical-ok: a side of the screen
    await userEvent.setup().click(screen.getByText("Game settings"));
    expect(within(screen.getByRole("combobox", { name: "Pictures on the signs" })).getAllByRole("option").map((o) => o.textContent)).toEqual(["Shapes", "Arrows", "Letters", "Numbers"]);
  });
  it("is unknown to protocols", () => expect(findGame("reef-run")).toBeUndefined());
  it("has the same settings as Canyon Run, so that results compare", () => {
    const keys = (id: string) => Object.keys(findDraft(id)!.manifest.paramsSchema.properties);
    expect(keys("reef-run")).toEqual(keys("canyon-run"));
    expect(findDraft("reef-run")!.manifest.metrics.map((m) => m.key)).toEqual(findDraft("canyon-run")!.manifest.metrics.map((m) => m.key));
  });
});

describe("the results of a race", () => {
  it("gives counts, by side and with and without an animal", () => {
    render(
      <PrefsProvider initialLocale="en">
        <RaceResults metrics={summarise(log, engine)} eye={null} />
      </PrefsProvider>,
    );
    const cells = (table: string, row: string) => within(within(screen.getByRole("table", { name: table })).getByRole("row", { name: new RegExp(row) })).getAllByRole("cell").map((c) => c.textContent);
    expect(cells("Results of this race", "Obstacles avoided")).toEqual(["2 of 3"]);
    expect(cells("Obstacles from the left and from the right", "Obstacles avoided")).toEqual([expect.stringContaining("0 of 1"), expect.stringContaining("2 of 2")]);
    expect(cells("With an animal beside the course, and without", "Held back")).toEqual([expect.stringContaining("1 of 1"), expect.stringContaining("–")]);
    expect(screen.queryByText("Where the eyes went for each animal")).toBeNull();
  });
  it("tells whether the eyes went to each animal, how soon and for how long", () => {
    const eyes = Array<number | null>(300).fill(50);
    eyes.fill(25, 145, 155); // half a second after the first animal came, for a second
    eyes.fill(null, 240, 280);
    const trace = { v: 1, step_ms: 100, eyes, facing: [], items: [[14000, 18000, 24], [24000, 28000, 76]], searches: [], line: [], line_from: 0, cuts: [] } satisfies Trace;
    expect(animalLooks(trace, [14010, 24010, 29000])).toEqual([{ looked: true, first_ms: 500, on_ms: 1000 }, { looked: null, first_ms: null, on_ms: 0 }, null]);
    expect(animalLooks({ ...trace, eyes: null }, [14010])).toBeNull();
  });
});

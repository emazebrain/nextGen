/**
 * Challenge Games end to end (ADR 0047, 0048): the platform admin drafts settings, tries them in a real ride with a
 * drawn face in front of the camera, and reads the results. No person is filmed; the patient is invented.
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { gameOrder } from "@emb/game-rock-or-rocket/order";
import { DEFAULT_SETTINGS } from "@emb/game-rock-or-rocket/settings";
import { uuidv7 } from "../src/lib/ids.ts";
import { axe, enrol, fits, shot } from "./helpers.ts";

test.describe.configure({ mode: "serial", timeout: 300_000 });

/** Stands in for the camera: a drawn face whose eyes go to `window.gaze` (0 to 1), or to the dot while it is shown. */
function drawnCamera() {
  const w = window as unknown as { gaze: number; drawFace: (g: CanvasRenderingContext2D, o: { gaze: number }) => void };
  if (window.top !== window) return;
  w.gaze = 0.5;
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  const g = canvas.getContext("2d")!;
  const paint = () => {
    const dot = document.querySelector(".chal-dots__dot")?.getBoundingClientRect();
    w.drawFace(g, { gaze: dot ? (dot.left + dot.width / 2) / innerWidth : w.gaze });
    requestAnimationFrame(paint);
  };
  navigator.mediaDevices.getUserMedia = async () => (paint(), canvas.captureStream(30));
}

/** A 30-second ride: a line to follow, a short ride without counting and one counting sprint. */
const SHORT = { game_s: 30, line_s: 5, obstacles_n: 4, free_ride_s: 5, sprint_s: 15, pit_s: 5, extra_sprint: false, sprints: [{ object: "rocket.red", distractors: ["satellite.gold"], objects: [1, 1, 1, 0], decoys: [1, 0, 0, 1] }] };

test("settings, a ride with the camera, and its results", async ({ page }) => {
  await page.addInitScript({ content: `${readFileSync(new URL("./fixtures/drawn-face.js", import.meta.url), "utf8")}\nwindow.drawFace = drawFace;` });
  await page.addInitScript(drawnCamera);
  const outside: string[] = [];
  page.on("request", (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== "localhost") outside.push(r.url());
  });

  await enrol(page, "omri@synthetic.test");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Challenge Games" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Challenge Games" })).toBeVisible();
  await axe(page, "challenge games");
  await fits(page, "challenge games");
  await page.getByRole("link", { name: "Clinical Rules" }).click();
  await expect(page.getByRole("heading", { name: "Who approves" })).toBeVisible();
  await axe(page, "clinical rules");
  await fits(page, "clinical rules");
  await page.getByRole("link", { name: "Open settings" }).first().click();
  await expect(page.getByText("Everything fits")).toBeVisible();
  await axe(page, "ride settings");
  await fits(page, "ride settings");
  await shot(page, "90-ride-settings");
  await page.getByRole("spinbutton", { name: /Ride without counting/ }).fill("60");
  await expect(page.getByText(/Only 3 full sprints fit/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Save draft" })).toBeDisabled();

  // The rest of the short ride goes in through the API; the page then shows it as a draft.
  const rules = await (await page.request.get("/v1/admin/challenge/rules")).json();
  const now = rules.subjects.find((s: { subject: string }) => s.subject === "rider-on-a-storm").current.body;
  const saved = await page.request.put("/v1/admin/challenge/rules/rider-on-a-storm", { data: { body: { ...now, ...SHORT } }, headers: { origin: new URL(page.url()).origin } });
  expect(saved.status()).toBe(200);

  await page.goto("/admin/challenge");
  await page.getByRole("checkbox", { name: "Try the draft settings" }).check();
  await expect(page.getByText("0:30 minutes")).toBeVisible();
  await page.getByRole("checkbox", { name: /Measure eye movement/ }).check();
  await page.getByRole("button", { name: "Start playing" }).click();
  await expect(page.getByText("Both eyes were found.")).toBeVisible({ timeout: 90_000 });
  await axe(page, "camera check");
  await shot(page, "91-camera-check");
  await page.getByRole("button", { name: "Start the dot" }).click();
  const game = page.frameLocator("iframe.gameframe");
  // A slow machine reads too few pictures for the dot check. The app then says so and offers the ride without it.
  const anyway = page.getByRole("button", { name: "Ride anyway" });
  await expect(page.locator("iframe.gameframe").or(anyway)).toBeVisible({ timeout: 60_000 });
  if (await anyway.isVisible()) {
    await expect(page.getByText(/too few camera pictures/)).toBeVisible();
    await anyway.click();
  }
  await expect(game.locator("canvas")).toBeVisible({ timeout: 60_000 });
  await game.getByRole("button", { name: "Play" }).click();
  // Steering starts the clock. After practice the ride waits for the first steer again.
  const done = page.getByRole("heading", { name: "Results: invented patient 1" });
  for (let i = 0; i < 200 && !(await done.isVisible()); i++) {
    await page.keyboard.down(i % 2 ? "ArrowLeft" : "ArrowRight");
    await page.waitForTimeout(200);
    await page.keyboard.up(i % 2 ? "ArrowLeft" : "ArrowRight");
    await page.waitForTimeout(500);
    if (i === 30) await shot(page, "92-ride");
    // Whatever the game offers: an answer at the pit stop, or Continue at the end.
    const button = game.locator("button:visible:not(.hud-pause):not([data-quit])").last();
    if (await button.isVisible().catch(() => false)) await button.click({ timeout: 1000 }).catch(() => {});
  }
  await expect(done).toBeVisible();
  await expect(page.getByText("The set is finished and saved.")).toBeVisible();
  await expect(page.getByText("Draft settings", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Eye movement/ })).toBeVisible();
  await expect(page.getByText(/Do not use these numbers for decisions/)).toBeVisible();
  await axe(page, "ride results");
  await page.screenshot({ path: "test-results/screens/93-ride-results.png", fullPage: true });

  // A second ride with the longest numbers, shown beside the first: three columns, in both languages.
  const { sets } = await (await page.request.get("/v1/admin/challenge/sets")).json();
  const first = sets.find((x: { results: unknown[] }) => x.results.length), done1 = first.results[0];
  const again = { set: crypto.randomUUID().replace(/^(.{14})4/, "$17"), ride: crypto.randomUUID().replace(/^(.{14})4/, "$17") };
  const headers = { origin: new URL(page.url()).origin };
  const ride = { ...done1.metrics.ride, tokens_total: 1330, tokens: [{ part: "left", side: "left", sprint: 1, in_reach: 1462, collected: 1330 }] };
  expect((await page.request.post("/v1/admin/challenge/sets", { data: { id: again.set, demo_patient: 1, use_draft: true }, headers })).status()).toBe(201);
  expect((await page.request.post("/v1/admin/challenge/results", { data: { session_id: again.ride, set_id: again.set, game_id: "rider-on-a-storm", game_version: done1.game_version, status: "completed", metrics: { ...done1.metrics, ride }, eye: done1.eye }, headers })).status()).toBe(201);
  await page.goto(`/admin/challenge/sets/${again.set}`);
  await expect(page.getByRole("columnheader", { name: "Ride before" }).first()).toBeVisible();
  await fits(page, "results of two rides");
  await page.evaluate(() => localStorage.setItem("emb.locale", "he"));
  await page.reload();
  await expect(page.locator("html[dir=rtl] .chal-figures").first()).toBeVisible();
  await fits(page, "results of two rides, in Hebrew");
  await page.goto("/admin/challenge/rules/rider-on-a-storm");
  await expect(page.locator(".chal-quarters").first()).toBeVisible();
  await fits(page, "ride settings, in Hebrew");
  await axe(page, "ride settings, in Hebrew");
  // Nothing about the ride or the camera goes anywhere but our own server.
  expect(outside).toEqual([]);
});

/** The shortest game the settings allow: 82 seconds, with a practice that anyone passes. */
const SHORT_ROCK = { every_s: 1, shown_s: 0.7, rocks_q: 5, rockets_q: 3, blocks: 2, pass_rocks: 0, pass_rockets: 0, least_rocks: 40, least_rockets: 24 };

/** What a whole game records when every rock but the first few gets a press after `ms`, and the first few rockets do too. */
function madeUp(ms: number, rockets: number, missed: number) {
  let k = 0, m = 0;
  const objects = gameOrder(DEFAULT_SETTINGS).map((o) => {
    const press = o.block === 0 || (o.kind === "rocket" ? k++ < rockets : m++ >= missed);
    return { kind: o.kind, place: o.place, block: o.block, due: o.due, drawn: o.due + 8, hidden: o.due + 900, presses: press ? [ms + ((o.due / 10) % 7) * 10] : [] };
  });
  return { v: 1, objects, practice: { tries: 2, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 14_000, slow: 20, longest_ms: 40 } };
}

test("the short games, each alone in a draft: settings, a whole game, and their results", async ({ page }) => {
  await enrol(page, "liat@synthetic.test");
  await page.goto("/admin/challenge/rules/rock-or-rocket");
  await expect(page.getByText("4:00 minutes in all")).toBeVisible();
  await axe(page, "rock or rocket settings");
  await fits(page, "rock or rocket settings");
  await shot(page, "94-rock-settings");
  const headers = { origin: new URL(page.url()).origin };
  for (const [subject, body] of [["rock-or-rocket", SHORT_ROCK], ["set", { games: [{ id: "rock-or-rocket", included: true }, { id: "rider-on-a-storm", included: false }], repeat_warning_months: 3 }]] as const)
    expect((await page.request.put(`/v1/admin/challenge/rules/${subject}`, { data: { body }, headers })).status()).toBe(200);

  await page.goto("/admin/challenge");
  await page.getByRole("checkbox", { name: "Try the draft settings" }).check();
  await expect(page.getByText("1:22 minutes")).toBeVisible();
  await page.getByRole("combobox", { name: "Hand used" }).selectOption("right");
  await page.getByRole("combobox", { name: "Video game experience" }).selectOption("sometimes");
  await axe(page, "start of a set");
  await fits(page, "start of a set");
  await page.getByRole("button", { name: "Start playing" }).click();
  const game = page.frameLocator("iframe.gameframe");
  await expect(game.locator("canvas").first()).toBeVisible({ timeout: 60_000 });
  await shot(page, "95-rock-instructions");
  await game.getByRole("button", { name: "Play" }).click();
  const done = page.getByRole("heading", { name: "Results: invented patient 1" }), close = game.getByRole("button", { name: "Done" });
  // The practice, the press that begins, and the game: a press now and then, whatever is on the screen.
  for (let i = 0; i < 400 && !(await done.isVisible()); i++) {
    if (await close.isVisible().catch(() => false)) await close.click({ timeout: 1000 }).catch(() => {});
    else await page.keyboard.press("Space");
    await page.waitForTimeout(450);
    if (i === 100) await shot(page, "96-rock-game");
  }
  await expect(done).toBeVisible();
  await expect(page.getByRole("heading", { name: "Rock or Rocket" })).toBeVisible();
  await expect(page.getByText("Pressed by keyboard")).toBeVisible();
  // A slow machine draws some objects late. Those are left out, which can leave too few to tell.
  await expect(page.getByRole("row", { name: /^Rocks missed (\d|Too few)/ })).toBeVisible();

  // Two whole games with made-up presses, to see the results full of numbers beside an earlier game.
  expect((await page.request.put("/v1/admin/challenge/rules/rock-or-rocket", { data: { body: DEFAULT_SETTINGS }, headers })).status()).toBe(200);
  let set = "";
  for (const [ms, rockets, missed] of [[450, 9, 9], [420, 11, 6]] as const) {
    set = uuidv7();
    expect((await page.request.post("/v1/admin/challenge/sets", { data: { id: set, demo_patient: 2, use_draft: true }, headers })).ok()).toBe(true);
    const rock = madeUp(ms, rockets, missed), about = { hand: "right", experience: "often", device: "ipad" };
    expect((await page.request.post("/v1/admin/challenge/results", { data: { session_id: uuidv7(), set_id: set, game_id: "rock-or-rocket", game_version: "1.0.0", status: "completed", metrics: { rock, about } }, headers })).ok()).toBe(true);
  }
  await page.goto(`/admin/challenge/sets/${set}`);
  await expect(page.getByRole("row", { name: "Rockets pressed 11 of 32 9 of 32" })).toBeVisible();
  await axe(page, "rock or rocket results");
  await fits(page, "rock or rocket results");
  await page.screenshot({ path: "test-results/screens/97-rock-results.png", fullPage: true });
  await page.evaluate(() => localStorage.setItem("emb.locale", "he"));
  await page.reload();
  await expect(page.locator("html[dir=rtl] .chal-figures").first()).toBeVisible();
  await fits(page, "rock or rocket results, in Hebrew");
  await page.screenshot({ path: "test-results/screens/98-rock-results-he.png", fullPage: true });

  // Signal Keeper: its settings, the game up to the first tap, and results full of made-up numbers.
  await page.evaluate(() => localStorage.setItem("emb.locale", "en"));
  await page.goto("/admin/challenge/rules/signal-keeper");
  await expect(page.getByText("14 tries, at most 4:00 minutes")).toBeVisible();
  await axe(page, "signal keeper settings");
  await fits(page, "signal keeper settings");
  expect((await page.request.put("/v1/admin/challenge/rules/set", { data: { body: { games: [{ id: "signal-keeper", included: true }], repeat_warning_months: 3 } }, headers })).status()).toBe(200);
  const begin = async () => {
    set = uuidv7();
    expect((await page.request.post("/v1/admin/challenge/sets", { data: { id: set, demo_patient: 3, use_draft: true }, headers })).ok()).toBe(true);
  };
  await begin();
  const { objects: _none, ...played } = madeUp(400, 0, 0);
  const tries = [3, 3, 4, 4, 5, 5, 4, 5, 4, 5, 4, 5, 4, 5].map((n, i) => ({ route: [2, 5, 8, 0, 6].slice(0, n), lit: [], asked: 1, taps: [], strays: 0, answer: i % 2 ? "wrong_order" : "right" }));
  expect((await page.request.post("/v1/admin/challenge/results", { data: { session_id: uuidv7(), set_id: set, game_id: "signal-keeper", game_version: "1.0.0", status: "completed", metrics: { signal: { ...played, tries }, about: { hand: "right", experience: "often", device: "ipad" } } }, headers })).ok()).toBe(true);
  await page.goto(`/admin/challenge/sets/${set}`);
  await expect(page.getByRole("row", { name: "Tries right 7 of 14" })).toBeVisible();
  await axe(page, "signal keeper results");
  await fits(page, "signal keeper results");
  await page.screenshot({ path: "test-results/screens/99-signal-results.png", fullPage: true });
  await begin();
  await page.goto(`/admin/challenge/play/${set}?hand=right&games=often`);
  await game.getByRole("button", { name: "Play" }).click();
  await expect(game.getByText("Watch", { exact: true })).toBeVisible();
  await expect(game.getByText("Your turn")).toBeVisible({ timeout: 20_000 });
  await shot(page, "99-signal-game");

  // Switch Station, the same way.
  await page.goto("/admin/challenge/rules/switch-station");
  await expect(page.getByText("3:50 minutes in all")).toBeVisible();
  await axe(page, "switch station settings");
  await fits(page, "switch station settings");
  expect((await page.request.put("/v1/admin/challenge/rules/set", { data: { body: { games: [{ id: "switch-station", included: true }], repeat_warning_months: 3 } }, headers })).status()).toBe(200);
  await begin();
  const boxes = Array.from({ length: 84 }, (_, i) => ({ part: i < 12 ? 1 : i < 24 ? 2 : 3, rule: i % 2 ? "shape" : "pattern", changed: i > 24 && i % 4 < 2, side: i % 2 ? "left" : "right", drawn: i * 2500, answer: i % 10 === 5 ? "right" : i % 2 ? "left" : "right", ms: 900 + i, extra: 0 }));
  expect((await page.request.post("/v1/admin/challenge/results", { data: { session_id: uuidv7(), set_id: set, game_id: "switch-station", game_version: "1.0.0", status: "completed", metrics: { switch: { ...played, boxes }, about: { hand: "right", experience: "often", device: "ipad" } } }, headers })).ok()).toBe(true);
  await page.goto(`/admin/challenge/sets/${set}`);
  await expect(page.getByRole("row", { name: "Sorted right, mixed rules 54 of 60" })).toBeVisible();
  await axe(page, "switch station results");
  await fits(page, "switch station results");
  await page.screenshot({ path: "test-results/screens/100-switch-results.png", fullPage: true });
  await begin();
  await page.goto(`/admin/challenge/play/${set}?hand=right&games=often`);
  await game.getByRole("button", { name: "Play" }).click();
  await expect(game.getByText("Sort by shape")).toBeVisible();
  await shot(page, "100-switch-game");

  // Crowded Sky, the same way.
  await page.goto("/admin/challenge/rules/crowded-sky");
  await expect(page.getByText("3:25 minutes in all")).toBeVisible();
  await axe(page, "crowded sky settings");
  await fits(page, "crowded sky settings");
  expect((await page.request.put("/v1/admin/challenge/rules/set", { data: { body: { games: [{ id: "crowded-sky", included: true }], repeat_warning_months: 3 } }, headers })).status()).toBe(200);
  await begin();
  const skies = Array.from({ length: 6 }, () => ({ items: Array.from({ length: 48 }, (_, i) => [i % 3, i < 24 ? 250 : 750, 20 * i]), drawn: 1, taps: Array.from({ length: 11 }, (_, i) => [500 * i + 400, i < 10 ? 3 * i : 1]) }));
  const rounds = Array.from({ length: 30 }, (_, i) => ({ rule: i % 2 ? "star" : "striped", changed: i % 2 === 0, side: i % 4 < 2 ? "left" : "right", items: [[0, 100, 100], [3, 700, 100], [2, 400, 500]], drawn: 1, answer: i % 5 ? i % 2 : 2, ms: 1500 + i, extra: 0 }));
  expect((await page.request.post("/v1/admin/challenge/results", { data: { session_id: uuidv7(), set_id: set, game_id: "crowded-sky", game_version: "1.0.0", status: "completed", metrics: { crowded: { ...played, skies, rounds }, about: { hand: "right", experience: "often", device: "ipad" } } }, headers })).ok()).toBe(true);
  await page.goto(`/admin/challenge/sets/${set}`);
  await expect(page.getByRole("row", { name: "Targets found 60 of 96" })).toBeVisible();
  await expect(page.getByRole("row", { name: "Right, changing sign 24 of 30" })).toBeVisible();
  await axe(page, "crowded sky results");
  await fits(page, "crowded sky results");
  await page.screenshot({ path: "test-results/screens/101-crowded-results.png", fullPage: true });
  await begin();
  await page.goto(`/admin/challenge/play/${set}?hand=right&games=often`);
  await game.getByRole("button", { name: "Play" }).click();
  await expect(game.getByText("Find as many as you can")).toBeVisible();
  await shot(page, "101-crowded-game");

  // Right on Time, the same way.
  await page.goto("/admin/challenge/rules/right-on-time");
  await expect(page.getByText("90 open gates and 30 closed ones")).toBeVisible();
  await axe(page, "right on time settings");
  await fits(page, "right on time settings");
  expect((await page.request.put("/v1/admin/challenge/rules/set", { data: { body: { games: [{ id: "right-on-time", included: true }], repeat_warning_months: 3 } }, headers })).status()).toBe(200);
  await begin();
  const gates = Array.from({ length: 120 }, (_, i) => ({ closed: i % 4 === 3, half: i < 60 ? 1 : 2, tell: 1500 * i, drawn: 1500 * i, due: 1500 * i + 700, presses: i % 4 === 3 ? (i % 5 ? [] : [-100]) : [30 + (i % 7) * 10] }));
  expect((await page.request.post("/v1/admin/challenge/results", { data: { session_id: uuidv7(), set_id: set, game_id: "right-on-time", game_version: "1.0.0", status: "completed", metrics: { ontime: { ...played, steer: "touch", gates, line: { ship: Array(420).fill(550), line: Array(420).fill(500) } }, about: { hand: "right", experience: "often", device: "ipad" } } }, headers })).ok()).toBe(true);
  await page.goto(`/admin/challenge/sets/${set}`);
  await expect(page.getByRole("row", { name: "Closed gates pressed 6 of 30" })).toBeVisible();
  await axe(page, "right on time results");
  await fits(page, "right on time results");
  await page.screenshot({ path: "test-results/screens/102-ontime-results.png", fullPage: true });
  await begin();
  await page.goto(`/admin/challenge/play/${set}?hand=right&games=often`);
  await game.getByRole("button", { name: "Play" }).click();
  await expect(game.getByText("Stay on the light trail")).toBeVisible();
  await shot(page, "102-ontime-game");

  // Star Route, the same way.
  await page.goto("/admin/challenge/rules/star-route");
  await expect(page.getByText("At most 4:00 minutes")).toBeVisible();
  await axe(page, "star route settings");
  await fits(page, "star route settings");
  expect((await page.request.put("/v1/admin/challenge/rules/set", { data: { body: { games: [{ id: "star-route", included: true }], repeat_warning_months: 3 } }, headers })).status()).toBe(200);
  await begin();
  const charts = Array.from({ length: 5 }, () => ({ signs: Array.from({ length: 40 }, (_, i) => [i % 4, 25 * i, 125]), drawn: 1, taps: Array.from({ length: 9 }, (_, i) => [500 * i + 400, i < 8 ? 4 * i : 1]) }));
  const starRounds = [4, 4, 6, 8].map((n) => ({ stars: Array.from({ length: n }, (_, i) => [0, 100 * i, 500]), hidden: Array.from({ length: n }, (_, i) => i), drawn: 1, strays: 0, opened: Array.from({ length: n }, (_, i) => i).flatMap((i) => (i === 5 ? [[5000, 0], [6000, 5]] : [[900 * i, i]])) }));
  expect((await page.request.post("/v1/admin/challenge/results", { data: { session_id: uuidv7(), set_id: set, game_id: "star-route", game_version: "1.0.0", status: "completed", metrics: { star: { ...played, charts, rounds: starRounds }, about: { hand: "right", experience: "often", device: "ipad" } } }, headers })).ok()).toBe(true);
  await page.goto(`/admin/challenge/sets/${set}`);
  await expect(page.getByRole("row", { name: "Fuel signs marked 40 of 50" })).toBeVisible();
  await expect(page.getByRole("row", { name: "Went back to used stars 2 times" })).toBeVisible();
  await axe(page, "star route results");
  await fits(page, "star route results");
  await page.screenshot({ path: "test-results/screens/103-star-results.png", fullPage: true });
  await begin();
  await page.goto(`/admin/challenge/play/${set}?hand=right&games=often`);
  await game.getByRole("button", { name: "Play" }).click();
  await expect(game.getByText("Mark all the fuel signs you can find")).toBeVisible();
  await shot(page, "103-star-game");
  for (const subject of ["rock-or-rocket", "set"]) await page.request.delete(`/v1/admin/challenge/rules/${subject}`, { headers });
});

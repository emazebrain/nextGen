/**
 * Challenge Games end to end (ADR 0047, 0048): the platform admin drafts settings, tries them in a real ride with a
 * drawn face in front of the camera, and reads the results. No person is filmed; the patient is invented.
 */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { gameOrder } from "@emb/game-rock-or-rocket/order";
import { DEFAULT_SETTINGS } from "@emb/game-rock-or-rocket/settings";
import { traceOf } from "../src/challenge/eye/trace.ts";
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

async function useDrawnCamera(page: Page) {
  await page.addInitScript({ content: `${readFileSync(new URL("./fixtures/drawn-face.js", import.meta.url), "utf8")}\nwindow.drawFace = drawFace;` });
  await page.addInitScript(drawnCamera);
}
/** From "Start the dot" to the game. A slow machine reads too few pictures for the dot check. The app then says so and offers the game without it. */
async function followTheDot(page: Page) {
  await page.getByRole("button", { name: "Start the dot" }).click();
  const anyway = page.getByRole("button", { name: "Play anyway" });
  await expect(page.locator("iframe.gameframe").or(anyway)).toBeVisible({ timeout: 60_000 });
  if (await anyway.isVisible()) {
    await expect(page.getByText(/too few camera pictures/)).toBeVisible();
    await anyway.click();
  }
}

test("settings, a ride with the camera, and its results", async ({ page }) => {
  await useDrawnCamera(page);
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
  // An explanation opens on hover, never runs off the screen, and closes with Escape.
  const tip = page.getByRole("tooltip");
  await page.getByRole("button", { name: "About: Game length, in seconds" }).hover();
  await expect(tip).toContainText("A whole number from 30 to 1,200. The starting value is 285.");
  await axe(page, "an explanation");
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  for (const [width, height] of [[320, 640], [844, 390], [768, 1024]] as const) {
    await page.setViewportSize({ width, height });
    for (const name of ["Game length, in seconds", "Things on the screen at once", "Speed lost, in kph", "Does it fit?"]) {
      await page.getByRole("button", { name: `About: ${name}`, exact: true }).filter({ visible: true }).first().click();
      const b = (await tip.boundingBox())!;
      expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `${name} at ${width}: ${JSON.stringify(b)}`).toBe(true);
      await page.keyboard.press("Escape");
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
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
  await expect(page.getByText("0:30 minutes").first()).toBeVisible();
  await page.getByRole("checkbox", { name: /Measure eye movement/ }).check();
  await page.getByRole("button", { name: "Start playing" }).click();
  await expect(page.getByText("Both eyes were found.")).toBeVisible({ timeout: 90_000 });
  await axe(page, "camera check");
  await shot(page, "91-camera-check");
  await followTheDot(page);
  const game = page.frameLocator("iframe.gameframe");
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
  await expect(page.getByText("Trial", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Eye movement/ })).toBeVisible();
  await expect(page.getByText(/Do not use these numbers for decisions/)).toBeVisible();
  await axe(page, "ride results");
  await page.screenshot({ path: "test-results/screens/93-ride-results.png", fullPage: true });

  // A second ride with the longest numbers, shown beside the first: three columns, in both languages.
  const { sets } = await (await page.request.get("/v1/admin/challenge/sets")).json();
  const first = sets.find((x: { results: unknown[] }) => x.results.length), done1 = first.results[0];
  if (done1.eye.status !== "not_measured") await expect(page.getByRole("group", { name: /^Facing the screen over time/ })).toBeVisible();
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
const SHORT_ROCK = { every_s: 1, shown_s: 0.7, rocks_q: 5, rockets_q: 3, rockets_row: 3, blocks: 2, pass_rocks: 0, pass_rockets: 0, least_rocks: 40, least_rockets: 24 };

/** What a whole game records when every rock but the first few gets a press after `ms`, and the first few rockets do too. */
function madeUp(ms: number, rockets: number, missed: number) {
  let k = 0, m = 0;
  const objects = gameOrder(DEFAULT_SETTINGS).map((o) => {
    const press = o.block === 0 || (o.kind === "rocket" ? k++ < rockets : m++ >= missed);
    return { kind: o.kind, place: o.place, block: o.block, due: o.due, drawn: o.due + 8, hidden: o.due + 900, presses: press ? [ms + ((o.due / 10) % 7) * 10] : [] };
  });
  return { v: 1, objects, practice: { tries: 2, passed: true }, input: "touch", interruptions: 0, calm: false, screen: { width: 1180, height: 820, direction: "landscape" }, frames: { drawn: 14_000, slow: 20, longest_ms: 40 } };
}

test("Rock or Rocket tried alone: settings, a whole game with the camera, and its results", async ({ page }) => {
  await useDrawnCamera(page);
  await enrol(page, "liat@synthetic.test");
  await page.goto("/admin/challenge/rules/rock-or-rocket");
  await expect(page.getByText("3:52 minutes in all")).toBeVisible();
  await axe(page, "rock or rocket settings");
  await fits(page, "rock or rocket settings");
  await shot(page, "94-rock-settings");
  const headers = { origin: new URL(page.url()).origin };
  for (const [subject, body] of [["rock-or-rocket", SHORT_ROCK]] as const)
    expect((await page.request.put(`/v1/admin/challenge/rules/${subject}`, { data: { body }, headers })).status()).toBe(200);

  await page.goto("/admin/challenge");
  await page.getByRole("checkbox", { name: "Try the draft settings" }).check();
  await expect(page.getByText("1:14 minutes")).toBeVisible();
  await page.getByRole("combobox", { name: "Hand used" }).selectOption("right");
  await page.getByRole("combobox", { name: "Video game experience" }).selectOption("sometimes");
  await page.getByRole("checkbox", { name: /Measure eye movement/ }).check();
  await axe(page, "start of a set");
  await fits(page, "start of a set");
  await shot(page, "94-start");
  // The game is not in the set: its own button starts it alone.
  await page.getByRole("button", { name: "Try this game: Rock or Rocket" }).click();
  await expect(page.getByText("Both eyes were found.")).toBeVisible({ timeout: 90_000 });
  await followTheDot(page);
  const game = page.frameLocator("iframe.gameframe");
  await expect(game.locator("canvas").first()).toBeVisible({ timeout: 60_000 });
  await shot(page, "95-rock-instructions");
  await game.getByRole("button", { name: "Play" }).click();
  const done = page.getByRole("heading", { name: "Results: invented patient 1" }), close = game.getByRole("button", { name: "Done" });
  // The practice, the press that begins, and the game: a press now and then, whatever is on the screen.
  for (let i = 0; i < 400 && !(await done.isVisible()); i++) {
    // The last card is left alone: the game closes by itself and the results open.
    if (!(await close.isVisible().catch(() => false))) await page.keyboard.press("Space");
    await page.waitForTimeout(450);
    if (i === 100) await shot(page, "96-rock-game");
  }
  await expect(done).toBeVisible();
  await expect(page.getByRole("heading", { name: "Rock or Rocket" })).toBeVisible();
  await expect(page.getByText("Pressed by keyboard")).toBeVisible();
  // A slow machine draws some objects late. Those are left out, which can leave too few to tell.
  await expect(page.getByRole("row", { name: /^Rocks missed (\d|Too few)/ })).toBeVisible();

  // The eyes: only facing the screen, and what was on the screen when is not saved.
  await expect(page.getByRole("heading", { name: /Eye movement/ })).toBeVisible();
  await expect(page.getByText(/only how much of the time the player faced the screen/)).toBeVisible();
  const { sets } = await (await page.request.get("/v1/admin/challenge/sets")).json();
  const played = sets.flatMap((x: { results: Array<{ game_id: string }> }) => x.results).find((x: { game_id: string }) => x.game_id === "rock-or-rocket");
  expect(played.eye).toMatchObject({ left: null, right: null, parts: null });
  // Its chart is there when anything was measured at all, which a slow machine may not manage.
  if (played.eye.status !== "not_measured") {
    expect(played.eye.trace).toMatchObject({ eyes: null, items: [] });
    await expect(page.getByRole("group", { name: /^Facing the screen over time/ })).toBeVisible();
  }
  expect(played.metrics).not.toHaveProperty("screen");
  await page.screenshot({ path: "test-results/screens/97-rock-eyes.png", fullPage: true });

  // Two whole games with made-up presses, to see the results full of numbers beside an earlier game.
  expect((await page.request.put("/v1/admin/challenge/rules/rock-or-rocket", { data: { body: DEFAULT_SETTINGS }, headers })).status()).toBe(200);
  let set = "";
  for (const [ms, rockets, missed] of [[450, 9, 9], [420, 11, 6]] as const) {
    set = uuidv7();
    expect((await page.request.post("/v1/admin/challenge/sets", { data: { id: set, demo_patient: 2, use_draft: true, only_game: "rock-or-rocket" }, headers })).ok()).toBe(true);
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

  for (const subject of ["rock-or-rocket", "set"]) await page.request.delete(`/v1/admin/challenge/rules/${subject}`, { headers });
});

const every = <T>(n: number, one: (i: number) => T) => Array.from({ length: n }, (_, i) => one(i));
/** Made-up eyes for a made-up game of 100 seconds: they go to what is there a little late, blink, and turn away once. No person's. */
function madeUpEyes(id: string, late: number) {
  const items = id === "signal-keeper" ? every(28, (i) => ({ from: 3000 + i * 3400, to: 4100 + i * 3400, x: [0.15, 0.85, 0.3, 0.7][(i * 7) % 4]! })) : [];
  const searches = id === "crowded-sky" ? every(6, (i) => ({ from: 1500 + i * 16_500, to: 16_500 + i * 16_500 })) : [];
  const way = (t: number) => 0.5 + 0.36 * (0.78 * Math.sin(t / 1432) + 0.22 * Math.sin(t / 622 + 1)), line = id === "right-on-time" ? every(450, (i) => [i * 100, way(i * 100)] as const) : [];
  // Things to find are found one after the other, and each is tapped then.
  const things = searches.flatMap((s, k) => every(48, (i) => ({ from: s.from, to: i % 3 ? s.to : s.from + 1200 + ((i / 3) * 5 % 16) * 1100, x: 0.06 + 0.125 * (i % 8) + 0.01 * ((i * 7 + k) % 4), wanted: i % 3 === 0 })).map((r) => ({ ...r, to: Math.min(r.to, s.to) })));
  const goals = things.filter((r) => r.wanted && searches.every((s) => r.to !== s.to)).sort((a, b) => a.to - b.to), taps = goals.map((r) => [r.to, r.x] as const);
  const sided = items.length + searches.length + line.length > 0;
  let eyes = 0.5;
  const pictures = every(2400, (i) => {
    const t = i * 41.7, item = items.find((k) => t >= k.from + late && t < k.to + late);
    const to = item ? item.x : line.length && t < 45_000 ? way(t - late) : (goals.find((r) => r.to >= t - 100 && r.to < t + 900)?.x ?? 0.5);
    eyes += (to - eyes) * 0.5;
    const away = t > 61_000 && t < 65_000, lost = t > 80_000 && t < 82_000;
    const x = t % 4700 < 160 || away || lost ? null : eyes + 0.02 * Math.sin(i * 1.7), apart = x === null ? null : 0.035 + 0.015 * Math.sin(i * 0.9);
    return { t, x, left: x === null ? null : x + apart!, right: x === null ? null : x - apart!, facing: lost ? null : !away };
  });
  const trace = traceOf([{ from: 0, to: 52_000 }, { from: 52_000, to: 100_000 }], pictures, { items, searches, line, things, taps }, sided);
  return { v: 1, status: sided ? "measured" : "partly", reason: null, pictures_per_s: 24, face: 0.98, facing: 0.96, dot_error: sided ? 0.04 : null, dot_errors: sided ? { left: 0.04, right: 0.05 } : { left: null, right: null }, left: null, right: null, parts: null, trace }; // physical-ok: sides of the screen
}
/** Made-up results of the other short games, how their pages show them, and the first words of the game itself. */
const SHORT_GAMES = [
  {
    id: "signal-keeper", length: "14 tries, at most 4:00 minutes", rows: ["Tries right 7 of 14"], says: ["Watch", "Your turn"],
    record: { signal: { tries: [3, 3, 4, 4, 5, 5, 4, 5, 4, 5, 4, 5, 4, 5].map((n, i) => ({ route: [2, 5, 8, 0, 6].slice(0, n), lit: [], asked: 1, taps: [], strays: 0, answer: i % 2 ? "wrong_order" : "right" })) } },
  },
  {
    id: "switch-station", length: "3:45 minutes in all", rows: ["Sorted right, mixed rules 54 of 60"], says: ["Sort by shape"],
    record: { switch: { boxes: every(84, (i) => ({ part: i < 12 ? 1 : i < 24 ? 2 : 3, rule: i % 2 ? "shape" : "pattern", changed: i > 24 && i % 4 < 2, side: i % 2 ? "left" : "right", drawn: i * 2500, answer: i % 10 === 5 ? "right" : i % 2 ? "left" : "right", ms: 900 + i, extra: 0 })) } },
  },
  {
    id: "crowded-sky", length: "3:20 minutes in all", rows: ["Targets found 60 of 96", "Right, changing sign 24 of 30"], says: ["Find as many as you can"],
    record: {
      crowded: {
        skies: every(6, () => ({ items: every(48, (i) => [i % 3, i < 24 ? 250 : 750, 20 * i]), drawn: 1, taps: every(11, (i) => [500 * i + 400, i < 10 ? 3 * i : 1]) })),
        rounds: every(30, (i) => ({ rule: i % 2 ? "star" : "striped", changed: i % 2 === 0, side: i % 4 < 2 ? "left" : "right", items: [[0, 100, 100], [3, 700, 100], [2, 400, 500]], drawn: 1, answer: i % 5 ? i % 2 : 2, ms: 1500 + i, extra: 0 })),
      },
    },
  },
  {
    id: "right-on-time", length: "3:55 minutes in all", rows: ["Closed gates pressed 6 of 30", "Distance from the line 5%"], says: ["Stay on the light trail"],
    record: {
      ontime: {
        steer: "touch", line: { ship: every(420, () => 550), line: every(420, () => 500) },
        gates: every(120, (i) => ({ closed: i % 4 === 3, half: i < 60 ? 1 : 2, tell: 1500 * i, drawn: 1500 * i, due: 1500 * i + 700, presses: i % 4 === 3 ? (i % 5 ? [] : [-100]) : [30 + (i % 7) * 10] })),
      },
    },
  },
  {
    id: "star-route", length: "At most 3:55 minutes", rows: ["Fuel signs marked 40 of 50", "Went back to used stars 2 times"], says: ["Mark all the fuel signs you can find"],
    record: {
      star: {
        charts: every(5, () => ({ signs: every(40, (i) => [i % 4, 25 * i, 125]), drawn: 1, taps: every(9, (i) => [500 * i + 400, i < 8 ? 4 * i : 1]) })),
        rounds: [4, 4, 6, 8].map((n) => ({ stars: every(n, (i) => [0, 100 * i, 500]), hidden: every(n, (i) => i), drawn: 1, strays: 0, opened: every(n, (i) => i).flatMap((i) => (i === 5 ? [[5000, 0], [6000, 5]] : [[900 * i, i]])) })),
      },
    },
  },
];

test("the other short games, each alone in a draft: settings, results in two languages, and the beginning of the game", async ({ page }) => {
  await enrol(page, "tzofia@synthetic.test");
  await page.goto("/admin/challenge");
  const headers = { origin: new URL(page.url()).origin }, game = page.frameLocator("iframe.gameframe");
  const begin = async () => {
    const id = uuidv7();
    expect((await page.request.post("/v1/admin/challenge/sets", { data: { id, demo_patient: 3, use_draft: true }, headers })).ok()).toBe(true);
    return id;
  };
  const { objects: _none, ...played } = madeUp(400, 0, 0);
  for (const [i, { id, length, rows, says, record }] of SHORT_GAMES.entries())
    await test.step(id, async () => {
      await page.goto(`/admin/challenge/rules/${id}`);
      await expect(page.getByText(length)).toBeVisible();
      await axe(page, `${id} settings`);
      await fits(page, `${id} settings`);
      expect((await page.request.put("/v1/admin/challenge/rules/set", { data: { body: { games: [{ id, included: true }], repeat_warning_months: 3 } }, headers })).status()).toBe(200);
      const [key, made] = Object.entries(record)[0]!;
      let set = "";
      for (const late of [450, 250]) {
        set = await begin();
        expect((await page.request.post("/v1/admin/challenge/results", { data: { session_id: uuidv7(), set_id: set, game_id: id, game_version: "1.0.0", status: "completed", metrics: { [key]: { ...played, ...made }, about: { hand: "right", experience: "often", device: "ipad" } }, eye: madeUpEyes(id, late) }, headers })).ok()).toBe(true);
      }
      await page.goto(`/admin/challenge/sets/${set}`);
      for (const name of rows) await expect(page.getByRole("row", { name })).toBeVisible();
      await expect(page.getByRole("group", { name: /^Facing the screen over time/ })).toBeVisible();
      await expect(page.getByRole("group", { name: /^Eye position over time/ })).toHaveCount(["signal-keeper", "crowded-sky", "right-on-time"].includes(id) ? 1 : 0);
      if (["signal-keeper", "crowded-sky", "right-on-time"].includes(id)) await expect(page.getByRole("radio", { name: "Left eye" })).toBeVisible();
      await axe(page, `${id} results`);
      await fits(page, `${id} results`);
      await page.screenshot({ path: `test-results/screens/${99 + i}-${id}-results.png`, fullPage: true });
      await page.evaluate(() => localStorage.setItem("emb.locale", "he"));
      await page.reload();
      await expect(page.locator("html[dir=rtl] .chal-figures").first()).toBeVisible();
      await fits(page, `${id} results, in Hebrew`);
      await page.screenshot({ path: `test-results/screens/${99 + i}-${id}-results-he.png`, fullPage: true });
      await page.evaluate(() => localStorage.setItem("emb.locale", "en"));

      await page.goto(`/admin/challenge/play/${await begin()}?hand=right&games=often`);
      await game.getByRole("button", { name: "Play" }).click();
      for (const words of says) await expect(game.getByText(words, { exact: true })).toBeVisible({ timeout: 20_000 });
      await shot(page, `${99 + i}-${id}-game`);
    });
  await page.request.delete("/v1/admin/challenge/rules/set", { headers });
});

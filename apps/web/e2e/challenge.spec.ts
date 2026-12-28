/**
 * Challenge Games end to end (ADR 0047, 0048): the platform admin drafts settings, tries them in a real ride with a
 * drawn face in front of the camera, and reads the results. No person is filmed; the patient is invented.
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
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
  await page.getByRole("link", { name: "Open settings" }).click();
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
  await page.getByRole("button", { name: "Start the ride" }).click();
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
  await expect(page.getByText("The ride is finished and saved.")).toBeVisible();
  await expect(page.getByText("Draft settings")).toBeVisible();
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

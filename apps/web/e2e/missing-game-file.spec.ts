/**
 * A device that can't find a game's file after a release (ADR 0077): the server answers with the app's start page.
 * The preview opens the newest version by itself, and a start page that was stored as a game is fetched again.
 */
import { expect, test } from "@playwright/test";
import { enrol } from "./helpers.ts";

test.describe.configure({ timeout: 150_000 });

const GAME = "**/assets/down-they-go-*.js";
const START_PAGE = { status: 200, contentType: "text/html; charset=utf-8", body: "<!doctype html><title>eMazeBrain</title>" };

test("a game whose file is missing still starts", async ({ page }) => {
  await enrol(page, "keren@synthetic.test");
  const play = page.frameLocator("iframe.gameframe").getByRole("button", { name: "Play" });

  // 1. An open window of an older version: its file is gone from the server.
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.ready).unregister();
    for (const name of await caches.keys()) await caches.delete(name);
  });
  await page.goto("/library/down-they-go");
  let misses = 0;
  await page.route(GAME, (r) => (misses++ ? r.continue() : r.fulfill(START_PAGE)));
  await page.getByRole("button", { name: "Start preview" }).click();
  await expect(play).toBeVisible({ timeout: 60_000 });
  expect(misses).toBeGreaterThan(0);
  await page.unroute(GAME);

  // 2. The start page was stored on the device in place of the game.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const stored = await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys()).find((n) => n.includes("precache"))!);
    const keys = (await cache.keys()).filter((k) => k.url.includes("/assets/down-they-go-"));
    for (const k of keys) await cache.put(k, new Response("<!doctype html>", { headers: { "content-type": "text/html" } }));
    return keys.length;
  });
  expect(stored).toBe(1);
  await page.reload();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(play).toBeVisible({ timeout: 60_000 });
});

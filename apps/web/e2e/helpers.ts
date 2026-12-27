import { expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { totp } from "./totp.ts";

export const PASSWORD = "correct horse battery staple";
export const SHOTS = "test-results/screens";

export async function axe(page: Page, label: string) {
  // Scan the settled page, not a frame halfway through a fade-in (dialogs, menus):
  // a partly transparent button reads as low contrast.
  // Looping animations (spinners) never finish, so only wait for finite ones.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const summary = violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);
  expect(summary, `axe on ${label}`).toEqual([]);
}

export async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** First sign-in for a seeded user: sets up two-step sign-in through the UI and lands on Today. */
export async function enrol(page: Page, email: string): Promise<{ secret: string; at: number }> {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/setup-mfa$/);
  await page.getByLabel("Confirm your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByText("Can't scan it? Enter this key instead").click();
  const secret = (await page.getByTestId("totp-secret").getAttribute("data-secret")) ?? "";
  const left = 30 - (Math.floor(Date.now() / 1000) % 30);
  const at = left < 5 ? Date.now() + 6000 : Date.now();
  await page.getByLabel("6-digit code from the app").fill(totp(secret, at));
  await page.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await page.getByLabel("I've saved my backup codes").check();
  await page.getByRole("button", { name: "Go to eMazeBrain" }).click();
  await expect(page).toHaveURL(/\/today$/);
  return { secret, at };
}

/** Phone, large phone on its side, tablet upright and on its side, laptop. */
const SCREENS = [[320, 640], [390, 844], [844, 390], [768, 1024], [1180, 820], [1280, 800]] as const;

/** Text, fields and tables stay inside the box around them, and nothing needs sideways scrolling, on every kind of screen. */
export async function fits(page: Page, label: string) {
  const was = page.viewportSize()!;
  const wrong: string[] = [];
  for (const [width, height] of SCREENS) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150); // the layout follows the new width
    const found = await page.evaluate(() => {
      const out = new Set<string>(), wide = document.documentElement.clientWidth;
      for (const d of document.querySelectorAll("details")) d.open = true;
      const painted = (s: CSSStyleDeclaration) => parseFloat(s.borderInlineStartWidth) > 0 || !["rgba(0, 0, 0, 0)", "transparent"].includes(s.backgroundColor);
      const texts = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n = texts.nextNode(); n; n = texts.nextNode()) {
        const say = n.nodeValue!.trim().slice(0, 40), from = n.parentElement!;
        if (!say || from.closest("option, .emb-vh") || !from.checkVisibility()) continue;
        range.selectNodeContents(n);
        const { left, right, width: w } = range.getBoundingClientRect();
        if (w < 1) continue;
        if (left < -1 || right > wide + 1) out.add(`"${say}" is off the screen`);
        for (let box: HTMLElement | null = from; box && box !== document.body; box = box.parentElement) {
          const s = getComputedStyle(box), b = box.getBoundingClientRect();
          if (s.display === "inline") continue;
          if ((painted(s) || s.overflowX !== "visible") && (left < b.left - 1 || right > b.right + 1)) out.add(`"${say}" runs out of ${box.className || box.tagName}`);
        }
      }
      for (const e of document.querySelectorAll<HTMLElement>("main .emb-card :is(input:not([type=checkbox], [type=radio]), select, button, table, th, td)")) {
        const card = e.closest(".emb-card")!, s = getComputedStyle(card), c = card.getBoundingClientRect(), b = e.getBoundingClientRect();
        if (e.checkVisibility() && b.width > 1 && (b.left < c.left + parseFloat(s.paddingLeft) - 1 || b.right > c.right - parseFloat(s.paddingRight) + 1)) out.add(`${e.tagName} "${(e.ariaLabel || e.textContent)!.trim().slice(0, 40)}" is past the edge of its card`);
      }
      if (document.documentElement.scrollWidth > wide + 1) out.add("the page is wider than the screen");
      return [...out];
    });
    wrong.push(...found.map((f) => `${width}×${height}: ${f}`));
  }
  await page.setViewportSize(was);
  expect(wrong, `text and boxes on ${label}`).toEqual([]);
}

/** Full screen while a session's games and videos play (session/fullscreen.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { canFullscreen, enterFullscreen, exitFullscreen, isFullscreen, leavePlayerFullscreen } from "../src/session/fullscreen.ts";
import { FullscreenButton } from "../src/session/SessionPage.tsx";

/** A browser that goes full screen when asked, and reports it the way browsers do. */
function fakeBrowser(opts: { refuse?: boolean } = {}) {
  let el: Element | null = null;
  const change = () => document.dispatchEvent(new Event("fullscreenchange"));
  const request = vi.fn(async () => {
    if (opts.refuse) throw new TypeError("Permissions check failed");
    el = document.documentElement;
    change();
  });
  const exit = vi.fn(async () => {
    el = null;
    change();
  });
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => el });
  Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: request });
  Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
  return { request, exit, escape: () => act(() => { el = null; change(); }) };
}
function noFullscreen() {
  for (const [o, k] of [[document, "fullscreenElement"], [document.documentElement, "requestFullscreen"], [document, "exitFullscreen"]] as const) delete (o as unknown as Record<string, unknown>)[k];
}
const wrap = (ui: React.ReactNode) => render(<PrefsProvider initialLocale="en">{ui}</PrefsProvider>);

describe("full screen during a session", () => {
  beforeEach(noFullscreen);
  afterEach(noFullscreen);

  it("asks for the whole page, without the browser's own bars, and only once", async () => {
    const b = fakeBrowser();
    expect(canFullscreen()).toBe(true);
    expect(await enterFullscreen()).toBe(true);
    expect(b.request).toHaveBeenCalledWith({ navigationUI: "hide" });
    expect(isFullscreen()).toBe(true);
    await enterFullscreen();
    expect(b.request).toHaveBeenCalledTimes(1);
    await exitFullscreen();
    expect(isFullscreen()).toBe(false);
    await exitFullscreen();
    expect(b.exit).toHaveBeenCalledTimes(1);
  });

  it("a refusal by the browser leaves the page as it was and throws nothing", async () => {
    fakeBrowser({ refuse: true });
    expect(await enterFullscreen()).toBe(false);
    expect(isFullscreen()).toBe(false);
  });

  it("does nothing, and shows no button, where the browser has no full screen", async () => {
    expect(canFullscreen()).toBe(false);
    expect(await enterFullscreen()).toBe(false);
    const { container } = wrap(<FullscreenButton />);
    expect(container.textContent).toBe("");
  });

  it("the button shows only while the page is not full screen: after Escape it is back, and brings full screen back", async () => {
    const b = fakeBrowser();
    wrap(<FullscreenButton />);
    const button = screen.getByRole("button", { name: "Full screen" });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(b.request).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Full screen" })).toBeNull();
    // Escape: the browser leaves full screen by itself and says so.
    b.escape();
    expect(screen.getByRole("button", { name: "Full screen" })).toBeTruthy();
  });

  it("when a video ends in the player's own full screen, it steps back to the page so Continue can be seen", async () => {
    // The page is full screen and the video was put on top of it with the player's own button.
    const video = document.createElement("video");
    const stack: Element[] = [document.documentElement, video];
    const exit = vi.fn(async () => void stack.pop());
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => stack.at(-1) ?? null });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    await leavePlayerFullscreen(video);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBe(document.documentElement);
    // The page's own full screen is left alone.
    await leavePlayerFullscreen(video);
    expect(exit).toHaveBeenCalledTimes(1);
    // iPhone: the system player is closed.
    const phone = Object.assign(document.createElement("video"), { webkitDisplayingFullscreen: true, webkitExitFullscreen: vi.fn() });
    await leavePlayerFullscreen(phone);
    expect(phone.webkitExitFullscreen).toHaveBeenCalledTimes(1);
  });
});

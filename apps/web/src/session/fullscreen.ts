/**
 * Full screen while a session's games and videos play: nothing but the activity on the screen, as with F11.
 *
 * A browser only goes full screen in answer to a press or a tap, so entering is asked for from the buttons that start
 * a session or a step; anything else (a timer, a page load) is refused by the browser and that is fine. Escape always
 * leaves full screen (the browser does that itself and it cannot be turned off); the activity keeps going, and a
 * button on the play screen goes back in. Where the browser has no full screen at all (iPhone), nothing is shown.
 */
import { useEffect, useState } from "react";

type FsDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const doc = (): FsDocument | null => (typeof document === "undefined" ? null : (document as FsDocument));

/** Can this browser show the page full screen? */
export function canFullscreen(): boolean {
  const el = doc()?.documentElement as FsElement | undefined;
  return !!el && (typeof el.requestFullscreen === "function" || typeof el.webkitRequestFullscreen === "function");
}

export function isFullscreen(): boolean {
  const d = doc();
  return !!d && !!(d.fullscreenElement ?? d.webkitFullscreenElement);
}

/**
 * Ask for full screen for the whole page, so it stays on from one step to the next. Call it from a click or key
 * handler. Never throws: a refusal (no press behind it, or the browser says no) leaves the page as it was.
 */
export async function enterFullscreen(): Promise<boolean> {
  const el = doc()?.documentElement as FsElement | undefined;
  if (!el || !canFullscreen()) return false;
  if (isFullscreen()) return true;
  try {
    if (typeof el.requestFullscreen === "function") await el.requestFullscreen({ navigationUI: "hide" });
    else await el.webkitRequestFullscreen?.();
    return isFullscreen();
  } catch {
    return false;
  }
}

/** Leave full screen if the page is in it. Never throws. */
export async function exitFullscreen(): Promise<void> {
  const d = doc();
  if (!d || !isFullscreen()) return;
  try {
    if (typeof d.exitFullscreen === "function") await d.exitFullscreen();
    else await d.webkitExitFullscreen?.();
  } catch {
    // Already left, or the browser refused: nothing to do.
  }
}

/**
 * A video player has a full-screen button of its own in some browsers, and it shows the video alone: whatever the
 * page draws over the video (Continue, when it ends) is hidden. This leaves the player's own full screen and nothing
 * else: if the page was full screen underneath, it still is. Never throws.
 */
export async function leavePlayerFullscreen(video: HTMLVideoElement | null): Promise<void> {
  const d = doc();
  if (!d) return;
  const el = d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
  try {
    // Full screen on something other than the page itself: one step back returns to the page.
    if (el && el !== d.documentElement) {
      if (typeof d.exitFullscreen === "function") await d.exitFullscreen();
      else await d.webkitExitFullscreen?.();
    }
    // iPhone and iPad play a video in the system's own player, outside the page.
    const v = video as (HTMLVideoElement & { webkitDisplayingFullscreen?: boolean; webkitExitFullscreen?: () => void }) | null;
    if (v?.webkitDisplayingFullscreen) v.webkitExitFullscreen?.();
  } catch {
    // Already left: nothing to do.
  }
}

/** Whether the page is full screen right now, kept up to date (Escape, F11 and the buttons all report here). */
export function useFullscreen(): boolean {
  const [on, setOn] = useState(isFullscreen);
  useEffect(() => {
    const sync = () => setOn(isFullscreen());
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    sync();
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, []);
  return on;
}

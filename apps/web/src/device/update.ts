/**
 * App updates (offline devices spec §7.1): a new build waits until it is applied, and never in the middle of a
 * session. The session runner reports when a session is running.
 */
import { useSyncExternalStore } from "react";

let running = false;
let pendingReload: (() => void) | null = null;
export function setSessionRunning(on: boolean): void {
  running = on;
  if (!on && pendingReload) {
    const reload = pendingReload;
    pendingReload = null;
    reload();
  }
}

/** A new version took over (perhaps from another window): reload now, or once this window's session ends. */
export function controllerChanged(reload: () => void): void {
  if (running) pendingReload = reload;
  else reload();
}
export const sessionRunning = () => running;

export interface Updater {
  ready(): boolean;
  markReady(): void;
  /** Asks the waiting service worker to take over; refused (false) while a session runs. */
  apply(): boolean;
  subscribe(fn: () => void): () => void;
}

export function createUpdater(post: (msg: { type: "apply-update" }) => void): Updater {
  let isReady = false;
  const subs = new Set<() => void>();
  return {
    ready: () => isReady,
    markReady() {
      isReady = true;
      for (const f of subs) f();
    },
    apply() {
      if (!isReady || running) return false;
      post({ type: "apply-update" });
      return true;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

/** How long after opening a page still counts as just opened: enough to fetch a new version on a slow connection. */
const JUST_OPENED_MS = 60_000;

/**
 * A page that was just opened or refreshed, and not touched since, takes a new version at once: nothing is written in
 * it yet. Not where something is played, because a game may still have parts to load from the version it started with.
 */
export const mayApplyOnOpen = (page: { path: string; touched: boolean; openMs: number }): boolean =>
  !running && !page.touched && page.openMs < JUST_OPENED_MS && !/\/(session|play|preview)(\/|$)/.test(page.path);

const MISSING_KEY = "emb.reloadedForFile";

/** Pages where a game is tried out. Nothing is being written there, so a reload loses nothing. */
const TRYING_A_GAME = /\/(play|preview)(\/|$)/;

/**
 * A game's file could not be loaded. One reload opens the version that has it. Never during a session, never
 * offline, and not twice within a minute, so that a file that is really broken shows its message and doesn't loop.
 */
export function mayReloadForMissingFile(path: string, store: Pick<Storage, "getItem" | "setItem">, now: number, online: boolean): boolean {
  if (running || !online || !TRYING_A_GAME.test(path)) return false;
  try {
    if (now - Number(store.getItem(MISSING_KEY) ?? 0) < 60_000) return false;
    store.setItem(MISSING_KEY, String(now));
    return true;
  } catch {
    return false; // no storage: it could not tell a second time from the first
  }
}

let registration: ServiceWorkerRegistration | null = null;
const shared = createUpdater((msg) => {
  if (registration?.waiting) registration.waiting.postMessage(msg);
  else location.reload(); // it took over already, and this page waits for the person (below)
});

let clicked = false;
const applyNow = () => {
  clicked = true;
  return shared.apply();
};

/** Registers the service worker (not in the demo build) and wires the shared updater. */
export async function registerServiceWorker(): Promise<void> {
  if (import.meta.env.MODE === "demo" || !("serviceWorker" in navigator)) return;
  let touched = false;
  for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => (touched = true), { capture: true, once: true });
  let asked = false; // this page asked by itself, without a click on the button
  let reloaded = false;
  const reload = () => {
    if (reloaded) return;
    reloaded = true;
    location.reload();
  };
  // A game file that left the server with an older version: the newest version has its own copy, so open that one.
  addEventListener("vite:preloadError", () => {
    if (mayReloadForMissingFile(location.pathname, sessionStorage, Date.now(), navigator.onLine)) reload();
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // The browser lets the old version finish first, which can take half a minute. Someone may be typing by then, so
    // the page stays and keeps the button, and reloads only if it needs a file that left with the old version.
    if (asked && touched && !clicked) addEventListener("vite:preloadError", () => controllerChanged(reload));
    else controllerChanged(reload);
  });
  const reg = await navigator.serviceWorker.register("/sw.js").catch(() => null);
  if (!reg) return;
  registration = reg;
  const ready = (w: ServiceWorker) => {
    if (!navigator.serviceWorker.controller) return; // the first install, not an update
    shared.markReady();
    // With another window open the service worker stays waiting, and so does the button in the top bar.
    const ask = () => {
      if (w.state !== "installed" || !mayApplyOnOpen({ path: location.pathname, touched, openMs: performance.now() })) return;
      asked = true;
      w.postMessage({ type: "apply-update-if-alone" });
    };
    ask();
    // Right after a refresh the page that was left can still count as a window, so ask once more.
    setTimeout(ask, 2000);
  };
  const watch = (w: ServiceWorker | null) =>
    w?.addEventListener("statechange", () => {
      if (w.state === "installed") ready(w);
    });
  if (reg.waiting) ready(reg.waiting);
  watch(reg.installing);
  reg.addEventListener("updatefound", () => watch(reg.installing));
}

export function useAppUpdate(): { ready: boolean; apply(): boolean } {
  const ready = useSyncExternalStore(shared.subscribe, shared.ready);
  return { ready, apply: applyNow };
}

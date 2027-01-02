/**
 * The runtime with a stand-in game: the clock waits for the first real
 * interaction, lives end the session, quitting needs the pause menu, and one
 * results envelope comes out with standard metrics.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { GameDefinition, InitContext } from "@emb/game-sdk";
import { boot } from "../src/runtime.ts";
import type { FrameToHost, LaunchParams, ResultEnvelope } from "../src/protocol.ts";
import { stars, stdMetrics } from "../src/stats.ts";

const params = (extra: Partial<LaunchParams> = {}): LaunchParams => ({
  session_mode: "timed_lives",
  duration_s: 120,
  lives: 3,
  difficulty: 3,
  start_level: "from_difficulty",
  hemisphere: "left",
  timer_position: "left",
  practice: "off",
  instructions: "auto",
  lang: "en",
  sound: "off",
  reduce_motion: "on",
  high_contrast: false,
  show_score: true,
  context: "clinic",
  seed: 7,
  input_assist: "none",
  speed_scale: 1,
  ...extra,
});

function fakeGame(onInit: (ctx: InitContext) => void, monochrome = false, inputs: string[] = []): GameDefinition {
  return {
    manifest: { id: "fake", version: "1.0.0", inputs, capabilities: { practice: false, monochrome } } as GameDefinition["manifest"],
    strings: { en: { "instructions.title": "Fake", "instructions.text": "Tap things." } },
    create: () => ({
      init: async (ctx) => onInit(ctx),
      start: () => {},
      pause: () => {},
      resume: () => {},
      end: () => ({ best_streak: 2 }),
      destroy: () => {},
    }),
  };
}

const messages: FrameToHost[] = [];
window.addEventListener("message", (e) => {
  if (e.data && typeof e.data.type === "string" && !["launch", "pause", "resume", "quit"].includes(e.data.type)) messages.push(e.data);
});
/** jsdom doesn't set event.source on postMessage, so host messages are dispatched by hand. */
const send = (data: unknown) => window.dispatchEvent(new MessageEvent("message", { data, source: window }));
const until = async <T>(fn: () => T | undefined, ms = 2000): Promise<T> => {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};

// A game that a test leaves running still sends its heartbeat every second, also when jsdom is gone: then it throws.
const beats: number[] = [], setBeat = window.setInterval.bind(window);
window.setInterval = ((...a: Parameters<typeof setBeat>) => {
  const id = setBeat(...a);
  if (a[1] === 1000) beats.push(id); // not the one jsdom draws its frames with
  return id;
}) as typeof window.setInterval;

afterEach(() => {
  for (const id of beats.splice(0)) window.clearInterval(id);
  messages.length = 0;
  document.body.innerHTML = "";
});

async function launch(p: LaunchParams, monochrome = false): Promise<InitContext> {
  let ctx: InitContext | undefined;
  messages.length = 0;
  boot(fakeGame((c) => (ctx = c), monochrome), window);
  await until(() => messages.find((m) => m.type === "ready"));
  send({ type: "launch", sessionId: "0192f3a0-0000-7000-8000-000000000001", params: p, demo: false });
  await until(() => ctx);
  (document.querySelector("[data-play]") as HTMLButtonElement).click();
  return ctx!;
}

describe("game runtime", () => {
  it("doesn't start the clock until the first real interaction, then ends on the last heart", async () => {
    const ctx = await launch(params());
    await new Promise((r) => setTimeout(r, 60));
    expect(ctx.session.state.activeMs).toBe(0);
    expect(document.querySelector(".hud-timer .time")!.textContent).toBe("2:00");
    ctx.session.qualifyingInteraction();
    await until(() => messages.find((m) => m.type === "started"));
    ctx.session.trial({ trialId: "1", level: 2, stimulusOnMs: 0, responseMs: 800, outcome: "correct", target: { x: 1, y: 1, hemifield: "L" } });
    ctx.session.trial({ trialId: "2", level: 2, stimulusOnMs: 0, responseMs: 900, outcome: "error", target: { x: 1, y: 1, hemifield: "R" } });
    for (let i = 0; i < 3; i++) ctx.session.lifeLossEvent("wrong_tile");
    const ended = await until(() => messages.find((m): m is Extract<FrameToHost, { type: "ended" }> => m.type === "ended"));
    const env: ResultEnvelope = ended.envelope;
    expect(env).toMatchObject({ status: "out_of_lives", end_reason: "lives_depleted", lives_start: 3, lives_lost: 3, lives_remaining: 0, game_id: "fake" });
    expect(env.std).toMatchObject({ trials_total: 2, correct: 1, errors: 1, accuracy: 0.5, left_accuracy: 1, right_accuracy: 0 });
    expect(env.metrics).toEqual({ best_streak: 2 });
    expect(env.started_at).not.toBeNull();
    // The child sees encouragement, never "Game over".
    expect(document.querySelector(".summary h1")!.textContent).toBe("Great effort!");
    expect(messages.filter((m) => m.type === "ended")).toHaveLength(1);
  });

  it("left hemisphere: a warm four-digit clock in the top right corner", async () => {
    await launch(params({ hemisphere: "left", timer_position: "right" }));
    const timer = document.querySelector(".hud-timer")!;
    expect([...timer.classList]).toEqual(expect.arrayContaining(["t-digital", "side-right"]));
    expect(document.querySelector(".hud-hearts")!.classList.contains("side-left")).toBe(true);
    // 2:00 lit as 0, 2, 0, 0 on the seven-segment display.
    const lit = [...timer.querySelectorAll(".lcd .digit")].map((g) => [...g.querySelectorAll(".seg")].map((x) => (x.classList.contains("on") ? 1 : 0)).join(""));
    expect(lit).toEqual(["1111110", "1101101", "1111110", "1111110"]);
    expect(timer.querySelector(".bar")).toBeNull();
  });

  it("right hemisphere: a cold emptying bar in the top left corner, even in Hebrew", async () => {
    await launch(params({ hemisphere: "right", timer_position: "left", lang: "he" }));
    expect(document.documentElement.dir).toBe("rtl");
    const timer = document.querySelector(".hud-timer")!;
    expect([...timer.classList]).toEqual(expect.arrayContaining(["t-bar", "side-left"]));
    expect(document.querySelector(".hud-hearts")!.classList.contains("side-right")).toBe(true);
    expect((timer.querySelector(".bar .fill") as HTMLElement).style.transform).toBe("scaleX(1)"); // full before the first tap
    expect(timer.querySelector(".lcd")).toBeNull();
  });

  it("follows the hemisphere even for steps saved with the old same-side timer, and can hide it", async () => {
    await launch(params({ hemisphere: "right", timer_position: "right" }));
    expect(document.querySelector(".hud-timer")!.classList.contains("side-left")).toBe(true);
    document.body.innerHTML = "";
    await launch(params({ hemisphere: "left", timer_position: "hidden" }));
    expect((document.querySelector(".hud-timer") as HTMLElement).hidden).toBe(true);
  });

  it("black and white: grey tokens for the game and grey HUD, only for games that support it (ADR 0009)", async () => {
    const ctx = await launch(params({ monochrome: true }), true);
    expect(ctx.monochrome).toBe(true);
    for (const hex of [ctx.tokens.g300!, ctx.tokens.g700!, ctx.tokens.heart!]) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      expect(r).toBe(g);
      expect(g).toBe(b);
    }
    expect([...document.querySelectorAll("style")].map((x) => x.textContent).join("")).toContain("#F7F7F7"); // grey clock digits
    document.body.innerHTML = "";
    const plain = await launch(params({ monochrome: true }), false);
    expect(plain.monochrome).toBe(false); // not supported: stays in colour
  });

  it("hides hearts in timed mode, and records mistakes without ending the session", async () => {
    const timed = params({ session_mode: "timed" });
    delete (timed as Partial<LaunchParams>).lives;
    const ctx = await launch(timed);
    ctx.session.qualifyingInteraction();
    for (let i = 0; i < 5; i++) ctx.session.lifeLossEvent("wrong_tile");
    await new Promise((r) => setTimeout(r, 50));
    expect(messages.some((m) => m.type === "ended")).toBe(false);
    expect((document.querySelector(".hud-hearts") as HTMLElement).hidden).toBe(true);
  });

  it("lives = auto: the game's board hearts show in the shared HUD and refill on a new board; no session lives (ADR 0012)", async () => {
    const ctx = await launch(params({ lives: "auto" }));
    const hearts = document.querySelector(".hud-hearts") as HTMLElement;
    ctx.session.boardHearts!(4, 4);
    await new Promise((r) => setTimeout(r, 40));
    expect(hearts.hidden).toBe(false);
    expect(hearts.querySelectorAll(".heart.full")).toHaveLength(4);
    ctx.session.qualifyingInteraction();
    ctx.session.lifeLossEvent("wrong_tile");
    ctx.session.boardHearts!(3, 4);
    await new Promise((r) => setTimeout(r, 40));
    expect(hearts.querySelectorAll(".heart.full")).toHaveLength(3);
    expect(hearts.querySelectorAll(".heart.empty")).toHaveLength(1);
    expect(ctx.session.state.livesRemaining).toBeNull(); // Session Rules leaves the budget to the game
    ctx.session.boardHearts!(5, 5); // a new, bigger board
    await new Promise((r) => setTimeout(r, 40));
    expect(hearts.querySelectorAll(".heart.full")).toHaveLength(5);
    for (let i = 0; i < 12; i++) ctx.session.lifeLossEvent("wrong_tile");
    expect(messages.some((m) => m.type === "ended")).toBe(false); // wrong tiles never end an auto session
  });

  it("ignores board hearts when lives are a session count", async () => {
    const ctx = await launch(params({ lives: 3 }));
    ctx.session.boardHearts!(7, 7);
    await new Promise((r) => setTimeout(r, 40));
    expect(document.querySelectorAll(".hud-hearts .heart")).toHaveLength(3);
  });

  it("a therapist's quit from the host abandons the session with partial results", async () => {
    const ctx = await launch(params());
    ctx.session.qualifyingInteraction();
    send({ type: "quit", by: "therapist" });
    const ended = await until(() => messages.find((m): m is Extract<FrameToHost, { type: "ended" }> => m.type === "ended"));
    expect(ended.envelope).toMatchObject({ status: "abandoned", end_reason: "quit_by_therapist" });
  });

  it("the pause menu stops the clock", async () => {
    const ctx = await launch(params());
    ctx.session.qualifyingInteraction();
    (document.querySelector(".hud-pause") as HTMLButtonElement).click();
    expect(ctx.session.state.paused).toBe(true);
    expect(document.querySelector(".overlay h1")!.textContent).toBe("Paused");
    const at = ctx.session.state.activeMs;
    await new Promise((r) => setTimeout(r, 80));
    expect(ctx.session.state.activeMs).toBe(at);
    (document.querySelector("[data-resume]") as HTMLButtonElement).click(); // reduced motion: "Ready?" + tap
    (document.querySelector("[data-go]") as HTMLButtonElement).click();
    expect(ctx.session.state.paused).toBe(false);
  });
});

describe("a controller", () => {
  it("presses the card's button with A and pauses with Start, only in games that take one (ADR 0072)", async () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [{ connected: true, buttons, axes: [0, 0] }] });
    const press = async (i: number) => {
      buttons[i]!.pressed = true;
      await new Promise((r) => setTimeout(r, 60));
      buttons[i]!.pressed = false;
      await new Promise((r) => setTimeout(r, 60));
    };
    for (const inputs of [["keyboard", "gamepad"], ["keyboard"]]) {
      document.body.innerHTML = "";
      messages.length = 0;
      boot(fakeGame(() => {}, false, inputs), window);
      await until(() => messages.find((m) => m.type === "ready"));
      send({ type: "launch", sessionId: "0192f3a0-0000-7000-8000-000000000002", params: params(), demo: false });
      const play = await until(() => document.querySelector("[data-play]") ?? undefined), takes = inputs.includes("gamepad");
      await new Promise((r) => setTimeout(r, 560));
      await press(0);
      expect(play.isConnected).toBe(!takes);
      await press(9);
      expect(document.querySelector("[data-resume]") !== null).toBe(takes);
    }
    Reflect.deleteProperty(navigator, "getGamepads");
  });
});

describe("a game played with a controller (ADR 0075)", () => {
  it("gets the presses after the card, says how it was played, and pauses when the controller goes away", async () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false })), heard: string[] = [];
    let pads: unknown[] = [{ connected: true, buttons, axes: [0, 0] }];
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => pads });
    const press = async (i: number) => {
      for (const on of [true, false]) {
        buttons[i]!.pressed = on;
        await new Promise((r) => setTimeout(r, 60));
      }
    };
    let ctx!: InitContext;
    messages.length = 0;
    boot(fakeGame((c) => ((ctx = c), c.pad.onPress((b) => heard.push(b))), false, ["gamepad"]), window);
    await until(() => messages.find((m) => m.type === "ready"));
    send({ type: "launch", sessionId: "0192f3a0-0000-7000-8000-000000000003", params: params(), demo: false });
    await until(() => document.querySelector("[data-play]") ?? undefined);
    await new Promise((r) => setTimeout(r, 560));
    await press(0); // answers the card, so the game does not hear it
    ctx.session.qualifyingInteraction();
    await press(0);
    await press(14);
    expect(heard).toEqual(["a", "left"]);
    pads = [null];
    await until(() => document.querySelector("[data-resume]") ?? undefined);
    send({ type: "quit", by: "therapist" });
    const ended = await until(() => messages.find((m) => m.type === "ended"));
    expect((ended as { envelope: ResultEnvelope }).envelope.metrics.played_with).toBe("controller");
    Reflect.deleteProperty(navigator, "getGamepads");
  });
});

describe("standard metrics", () => {
  it("summarises accuracy and reaction times from trials", () => {
    const m = stdMetrics([
      { trialId: "a", level: 1, stimulusOnMs: 0, responseMs: 400, outcome: "correct" },
      { trialId: "b", level: 1, stimulusOnMs: 0, responseMs: 600, outcome: "correct" },
      { trialId: "c", level: 1, stimulusOnMs: 0, responseMs: null, outcome: "timeout" },
      { trialId: "d", level: 1, stimulusOnMs: 0, responseMs: 1000, outcome: "error" },
    ]);
    expect(m).toMatchObject({ trials_total: 4, correct: 2, errors: 1, timeouts: 1, accuracy: 0.5, rt_mean_ms: 500, rt_median_ms: 500, rt_min_ms: 400 });
  });
  it("gives 1–3 stars, never zero", () => {
    expect([null, 0, 0.6, 0.75, 0.9].map(stars)).toEqual([1, 1, 1, 2, 3]);
  });

  it("closes a game with a last card of its own by itself after 3 seconds", async () => {
    let ctx!: InitContext;
    const def = fakeGame((c) => (ctx = c)), create = def.create;
    boot({ ...def, create: () => ({ ...create(), summary: () => ({ title: "All done", lines: ["Found: 3"] }) }) }, window);
    await until(() => messages.find((m) => m.type === "ready"));
    send({ type: "launch", sessionId: "0192f3a0-0000-7000-8000-000000000001", params: params(), demo: false });
    (await until(() => document.querySelector<HTMLElement>("[data-play]") ?? undefined)).click();
    ctx.session.qualifyingInteraction();
    ctx.session.contentExhausted("trial_cap");
    expect((await until(() => messages.find((m) => m.type === "ended"))) as { envelope: ResultEnvelope }).toMatchObject({ envelope: { status: "completed" } });
    expect(document.querySelector("h1")!.textContent).toBe("All done");
    expect(messages.some((m) => m.type === "closed")).toBe(false);
    await until(() => messages.find((m) => m.type === "closed"), 4000);
  });
});

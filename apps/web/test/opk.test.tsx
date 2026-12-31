/** OPK (ADR 0044): the object list follows the picture library, the step player, and the patient's settings. Synthetic data. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryRouter } from "react-router";
import type { LaunchOpkStep, OpkViewInput, StepInput } from "@emb/contracts";
import { CATEGORIES, CATEGORY_HEMISPHERE, PICTURES, pictureSvg } from "@emb/game-sdk/objects";
import { fixationShare, objectTypesFor, OPK_REGIONS, OPK_SETTINGS, PICTURE_CATEGORIES } from "@emb/opk";
import { makeQueryClient, routes } from "../src/App.tsx";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { withPatientLevel } from "../src/routes/protocols/pages.tsx";
import { sceneFor } from "../src/routes/protocols/OpkStepEditor.tsx";
import { fixationBox, OpkStep, sceneOf } from "../src/session/opk/OpkStep.tsx";
import { OpkRenderer, paletteFor, type OpkScene } from "../src/session/opk/render.ts";
import { picturesOf } from "../src/session/opk/pictures.ts";

const CLINIC = "11111111-1111-4111-8111-111111111111";
const PID = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("OPK object types", () => {
  it("offers pictures on the side they belong to in the picture library, and nowhere else", () => {
    for (const side of ["left", "right"] as const) {
      expect([...PICTURE_CATEGORIES[side]].sort()).toEqual(CATEGORIES.filter((c) => CATEGORY_HEMISPHERE[c] === side).sort());
    }
    expect(objectTypesFor("left")).toContain("pictures:letters");
    expect(objectTypesFor("right")).not.toContain("pictures:letters");
    expect(objectTypesFor("right")).toContain("pattern:stripes");
    expect(objectTypesFor("left").slice(-2)).toEqual(["shape:disc", "shape:dots"]);
  });

  it("has pictures to show for every category", () => {
    for (const c of CATEGORIES) expect(picturesOf(c, "en").length, c).toBeGreaterThan(0);
    // Letters follow the language's own alphabet.
    expect(picturesOf("letters", "he").every((p) => p.script === "hebrew")).toBe(true);
  });

  it("draws every SVG picture as valid XML, so it loads as an image", () => {
    const bad = PICTURES.filter((p) => p.source !== "file").filter((p) => {
      const svg = pictureSvg(p);
      return !svg || new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror") !== null;
    });
    expect(bad.map((p) => p.id)).toEqual([]);
  });

  it("draws a step with its region's row: colours only when black and white is off", () => {
    const setting = OPK_SETTINGS["right.frontal.dlpfc"];
    const scene = sceneFor(setting, { object: "pattern:stripes", monochrome: true, bg_type: null, duration_s: 60 });
    expect(scene).toMatchObject({ bg_temperature: "cold", bg_type: "textured", objects_across: 5, directions: ["ltr", "tldbr"], monochrome: true });
    expect(paletteFor(scene)).toMatchObject({ light: "#ffffff", dark: "#000000" });
    const cold = paletteFor({ monochrome: false, bg_temperature: "cold" });
    const warm = paletteFor({ monochrome: false, bg_temperature: "warm" });
    expect(cold.dark).not.toBe(warm.dark);
    expect(OPK_REGIONS).toHaveLength(12);
  });
});

const W = 1180;
const H = 820;
/** Where the middle of each picture is drawn, on a stand-in canvas. */
const drawn = (over: Partial<OpkScene>, t: number): Array<[number, number]> => {
  const at: Array<[number, number]> = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (o, k: string) => (k === "drawImage" ? (_p: unknown, x: number, y: number, w: number, h: number) => at.push([x + w / 2, y + h / 2]) : k === "arc" ? (x: number, y: number) => at.push([x, y]) : (o[k] ?? (() => null))),
    set: (o, k: string, v) => ((o[k] = v), true),
  });
  const canvas = { getContext: () => ctx, getBoundingClientRect: () => ({ width: W, height: H }), width: 0, height: 0 } as unknown as HTMLCanvasElement;
  const scene: OpkScene = { object: "pictures:letters", monochrome: true, bg_temperature: "warm", bg_type: "solid", objects_across: 10, directions: ["rtl"], hz: 2, duration_s: 60, ...over };
  new OpkRenderer(canvas, scene, [{} as CanvasImageSource]).draw(t);
  return at;
};

describe("objects in one line", () => {
  it("keeps every picture on the line through the centre: across, up and on the diagonals", () => {
    for (const [d, off] of [
      ["rtl", (_x: number, y: number) => y - H / 2],
      ["btt", (x: number) => x - W / 2],
      ["trdbl", (x: number, y: number) => x - W / 2 + (y - H / 2)],
      ["bldtr", (x: number, y: number) => x - W / 2 + (y - H / 2)],
    ] as const) {
      for (const t of [0, 0.13, 7.77]) {
        const at = drawn({ directions: [d] }, t);
        expect(at.length, d).toBeGreaterThanOrEqual(9);
        for (const [x, y] of at) expect(off(x, y), d).toBeCloseTo(0, 6);
      }
      // One is exactly in the centre at the start, and again after 1 / Hz seconds.
      for (const t of [0, 0.5]) expect(drawn({ directions: [d] }, t).some(([x, y]) => Math.hypot(x - W / 2, y - H / 2) < 1e-6), `${d} ${t}`).toBe(true);
    }
  });

  it("does the same for every picture type of both sides, and the dotted line", () => {
    for (const side of ["left", "right"] as const) {
      for (const object of objectTypesFor(side).filter((o) => !o.startsWith("pattern:") && o !== "shape:dots")) {
        const at = drawn({ object, objects_across: 5, directions: ["ltr"] }, 0.2);
        expect(at.length, object).toBeGreaterThanOrEqual(5);
        for (const [, y] of at) expect(y, object).toBeCloseTo(H / 2, 6);
      }
    }
  });
});

describe("the dotted screen", () => {
  it("covers the whole screen with dots, one of them in the centre at the start", () => {
    for (const d of ["ltr", "btt", "trdbl"] as const) {
      const at = drawn({ object: "shape:dots", objects_across: 5, directions: [d] }, 0);
      expect(at.some(([x, y]) => Math.hypot(x - W / 2, y - H / 2) < 1e-6), d).toBe(true);
      // Every quarter of the screen has dots.
      for (const right of [true, false]) for (const low of [true, false]) expect(at.some(([x, y]) => x > W / 2 + 60 === right && y > H / 2 + 60 === low), d).toBe(true);
    }
  });
});

describe("the patient's difficulty level", () => {
  it("is where the games of an assigned protocol start; videos and OPK steps are left alone", () => {
    const steps = [
      { game_id: "tunnel-rush", difficulty_start: 3 },
      { step_type: "video", video_id: "v" },
      { step_type: "opk", hemisphere: "left", region_id: "r", duration_s: 60, object: "pattern:stripes" },
    ] as unknown as StepInput[];
    const out = withPatientLevel(steps, 5) as unknown as Array<Record<string, unknown>>;
    expect(out[0]!.difficulty_start).toBe(5);
    expect(out[1]).toEqual(steps[1]);
    expect(out[2]).toEqual(steps[2]);
    expect(withPatientLevel(steps, null)).toBe(steps);
  });
});

const launchStep = (over: Partial<LaunchOpkStep["opk"]> = {}): LaunchOpkStep => ({
  kind: "opk",
  assignment_step_id: "33333333-3333-4333-8333-333333333333",
  ordinal: 1,
  opk: { object: "pattern:stripes", region: "left.frontal.dlpfc", region_label: "DLPFC", side: "left", duration_s: 60, monochrome: true, bg_temperature: "warm", bg_type: "textured", objects_across: 10, directions: ["rtl"], hz: 2, fixation: false, ...over },
  done: false,
});
const renderStep = (step: LaunchOpkStep, onDone: (v: OpkViewInput) => void) =>
  render(
    <PrefsProvider initialLocale="en">
      <OpkStep step={step} plannedSessionId="44444444-4444-4444-8444-444444444444" lang="en" onDone={onDone} />
    </PrefsProvider>,
  );

describe("the OPK step in a session", () => {
  it("always shows Stop; stopping records the step as not finished, once", () => {
    const done = vi.fn();
    renderStep(launchStep(), done);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(done).toHaveBeenCalledTimes(1);
    const view = done.mock.calls[0]![0] as OpkViewInput;
    expect(view).toMatchObject({ completed: false, watched_s: 0, assignment_step_id: "33333333-3333-4333-8333-333333333333" });
    expect(view).not.toHaveProperty("video_id");
  });

  it("shows the fixation object of the step's side, sized as a share of the screen", () => {
    expect(fixationShare("right")).toBeCloseTo(2 * fixationShare("left"));
    const { container, unmount } = renderStep(launchStep({ fixation: true, side: "left" }), vi.fn());
    // jsdom has no layout, so the object has no size and is not drawn; the canvas is there.
    expect(container.querySelector("canvas")).not.toBeNull();
    unmount();
    expect(sceneOf(launchStep({ hz: 3 }).opk).hz).toBe(3);
  });

  it("puts the bullseye in the centre, with the rings (not the dart) as wide as asked", () => {
    const { size, dx, dy } = fixationBox("left", 100);
    expect(size).toBeCloseTo(109.9, 1);
    // The bullseye's place in the picture, after the move, is the middle of the box.
    expect((466.4 / 1024) * size + dx).toBeCloseTo(size / 2, 6);
    expect((556.7 / 1024) * size + dy).toBeCloseTo(size / 2, 6);
    expect(fixationBox("right", 100)).toEqual({ size: 100, dx: 0, dy: 0 });
  });

  it("waits for Start when the device asks for less motion", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
    renderStep(launchStep(), vi.fn());
    expect(screen.getByText(/asks for less motion/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.queryByText(/asks for less motion/)).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  });
});

// ---------------------------------------------------------------- the patient form

interface Call {
  method: string;
  path: string;
  body: any;
}
const patient = (over: Record<string, unknown> = {}) => ({
  id: PID, clinic_id: CLINIC, given_name: "Noa", family_name: "Sample", date_of_birth: `${new Date().getFullYear() - 9}-01-15`, preferred_locale: "en", status: "active", sex: null, handedness: null, alert: null,
  colour_vision_deficiency: false, archived: false, can_play: true, consent_all_guardians: false, needs_guardian: true, is_adult: false, email: null, work_side: "left",
  opk_speed_hz: null, opk_speed_confirmed_by_name: null, opk_speed_confirmed_at: null, opk_fixation: false, difficulty_level: null,
  care_team: [], consents: [], consent_requests: [], guardians: [],
  ...over,
});
function mockServer(p = patient()) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, path: url.pathname, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/v1/me")
      return json(200, { user: { id: "u1", email: "yael@synthetic.test", name: "Yael Bar" }, memberships: [{ clinic_id: CLINIC, organization_id: "o1", role: "therapist", clinic_name: "Synthetic Clinic" }], is_platform_admin: false, mfa: true });
    if (url.pathname === `/v1/patients/${PID}`) return json(200, { patient: p });
    return json(200, {});
  });
  return calls;
}
function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <PrefsProvider initialLocale="en">
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </PrefsProvider>,
  );
  return router;
}
const patchOf = (calls: Call[]) => calls.find((c) => c.method === "PATCH" && c.path === `/v1/patients/${PID}`);

describe("OPK and Resilience on the patient form", () => {
  it("saves a speed of 3 Hz or less without a confirmation, with fixation and the difficulty level", async () => {
    const calls = mockServer();
    renderAt(`/patients/${PID}/edit`);
    fireEvent.change(await screen.findByLabelText("OPK speed"), { target: { value: "0.5" } });
    expect(screen.getByText("One object passes the centre of the screen every two seconds.")).toBeTruthy();
    const speeds = [...(screen.getByLabelText("OPK speed") as HTMLSelectElement).options].map((o) => o.text);
    expect(speeds).toEqual(["Off", "0.5 Hz", "1 Hz", "1.5 Hz", "2 Hz", "2.5 Hz", "3 Hz", "3.5 Hz", "4 Hz"]);
    fireEvent.change(screen.getByLabelText("OPK speed"), { target: { value: "2.5" } });
    expect(screen.getByText(/2.5 objects pass the centre of the screen each second/)).toBeTruthy();
    expect(screen.queryByLabelText(/I confirm/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Fixation"));
    fireEvent.change(screen.getByLabelText("Difficulty level"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(patchOf(calls)).toBeTruthy());
    expect(patchOf(calls)!.body).toMatchObject({ opk_speed_hz: 2.5, opk_fixation: true, difficulty_level: 4 });
    expect(patchOf(calls)!.body).not.toHaveProperty("opk_speed_confirmed");
  });

  it("asks for a confirmation above 3 Hz and does not save without it", async () => {
    const calls = mockServer();
    renderAt(`/patients/${PID}/edit`);
    fireEvent.change(await screen.findByLabelText("OPK speed"), { target: { value: "3.5" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(await screen.findByText("Confirm the speed, or choose 3 Hz or less.")).toBeTruthy();
    expect(patchOf(calls)).toBeUndefined();
    fireEvent.click(screen.getByLabelText("I confirm 3.5 Hz for this patient"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(patchOf(calls)).toBeTruthy());
    expect(patchOf(calls)!.body).toMatchObject({ opk_speed_hz: 3.5, opk_speed_confirmed: true });
  });

  it("keeps a confirmed speed, also a faster one from before the range ended at 4 Hz, without asking again, shows who confirmed it, and shows TBT as not available", async () => {
    const calls = mockServer(patient({ opk_speed_hz: 6, opk_speed_confirmed_by_name: "Yael Bar", opk_speed_confirmed_at: "2026-12-20T10:00:00.000Z" }));
    renderAt(`/patients/${PID}/edit`);
    expect(await screen.findByText(/Confirmed by Yael Bar on/)).toBeTruthy();
    expect(screen.queryByLabelText(/I confirm/)).toBeNull();
    expect((screen.getByLabelText("TBT") as HTMLSelectElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(patchOf(calls)).toBeTruthy());
    expect(patchOf(calls)!.body).toMatchObject({ opk_speed_hz: 6 });
    expect(patchOf(calls)!.body).not.toHaveProperty("opk_speed_confirmed");
  });
});

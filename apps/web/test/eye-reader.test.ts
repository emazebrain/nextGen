/** How the camera's pictures are read (ADR 0063), with a made-up camera, worker and reader. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_LOAD, restAfter, type EyeCamera } from "../src/challenge/eye/reader.ts";

const { pageReader } = vi.hoisted(() => ({ pageReader: vi.fn() }));
vi.mock("../src/challenge/eye/face-reader.ts", () => ({ loadReader: pageReader, readPicture: () => ({ face: true, h: 0.5, yaw: 0, blink: 0 }) }));

/** A browser whose worker is ready (or not) and answers a picture when the test says so. */
let ready = true, asked: Array<() => void> = [], workers = 0;
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    workers += 1;
  }
  postMessage(m: object) {
    if ("files" in m) return void queueMicrotask(() => this.onmessage?.({ data: { ready } }));
    asked.push(() => this.onmessage?.({ data: { reading: { face: true, h: 0.1, yaw: 2, blink: 0 }, work_ms: 10 } }));
  }
  terminate() {}
}
const settle = () => new Promise((r) => setTimeout(r));
let clock = 0, picture: (t: number) => void = () => {};
const track = { stop: vi.fn() };

async function open(): Promise<EyeCamera> {
  vi.resetModules();
  const { openEyeCamera } = await import("../src/challenge/eye/reader.ts");
  const video = { play: async () => {}, readyState: 4, videoWidth: 1280, videoHeight: 720, srcObject: null, requestVideoFrameCallback: (f: (now: number, meta: object) => void) => (picture = (t) => f(t, {})) };
  return openEyeCamera(video as unknown as HTMLVideoElement);
}
beforeEach(() => {
  ready = true;
  asked = [];
  workers = clock = 0;
  pageReader.mockReset().mockResolvedValue({});
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("createImageBitmap", async () => ({}));
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
});
/** One second of a camera that gives 30 pictures. */
async function second(answer = true) {
  for (let i = 0; i < 30; i++) {
    clock = (i * 1000) / 30;
    picture(clock);
    await settle();
    if (answer) asked.splice(0).forEach((f) => f());
    await settle();
  }
}

describe("the camera reader", () => {
  it("in the worker, reads every picture of an ordinary camera during a game", async () => {
    const c = await open();
    c.pace("ride");
    await second();
    expect(c.samples).toHaveLength(30);
    expect(c.samples[3]).toEqual({ t: 100, face: true, h: 0.1, yaw: 2, blink: 0 });
    expect(pageReader).not.toHaveBeenCalled();
    c.stop();
    expect(track.stop).toHaveBeenCalled();
  });
  it("skips the pictures that come while one is being read", async () => {
    const c = await open();
    await second(false);
    expect(asked).toHaveLength(1);
    expect(c.samples).toHaveLength(0);
  });
  it("reads on the page where the worker can't, and leaves the game its time", async () => {
    ready = false;
    const c = await open();
    expect([workers, pageReader.mock.calls.length]).toEqual([1, 1]);
    await second();
    expect(c.samples[0]).toMatchObject({ h: 0.5 });
  });
  it("keeps nothing that arrives after the camera is off", async () => {
    const c = await open();
    picture(0);
    await settle();
    c.stop();
    asked.forEach((f) => f());
    await settle();
    expect(c.samples).toHaveLength(0);
  });
  it("rests in proportion to the work", () => {
    expect(restAfter(10, MAX_LOAD.page.ride)).toBe(40); // 25 a second at most
    expect(restAfter(20, MAX_LOAD.page.ride)).toBe(80); // 12
    expect(restAfter(20, MAX_LOAD.worker.ride)).toBeLessThan(1000 / 30); // all 30
    expect(restAfter(40, MAX_LOAD.worker.ride)).toBe(50); // 20
  });
});

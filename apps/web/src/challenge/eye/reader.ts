/**
 * The camera reader (ADR 0048, 0063): MediaPipe Face Landmarker, run on this device. Each picture becomes a few numbers
 * and is forgotten; nothing is recorded, kept or sent. The library and its model are loaded only when someone turns the
 * camera on, from our own address. Its usage reports to Google are cut out at build time (vite.config.ts).
 */
import loaderPath from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import enginePath from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import workerLoaderPath from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import workerEnginePath from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";
import type { EyeSample } from "./analysis.ts";
import { loadReader, readPicture, type Reading } from "./face-reader.ts";
import type { FromWorker, ToWorker } from "./face-worker.ts";

/**
 * Reading pictures may take at most this share of the time. In the worker it runs beside the game, and a little rest
 * keeps a tablet cool. On the page it takes turns with the game, so during a game it gets little.
 */
export const MAX_LOAD = { worker: { check: 0.9, ride: 0.8 }, page: { check: 0.9, ride: 0.25 } } as const;
/** As many as an ordinary camera gives. */
export const MAX_RATE = 30;
/** How long the next picture waits after one that took `work_ms`, counted from when that one began. A camera is never quite even, so a little early is fine. */
export const restAfter = (work_ms: number, load: number) => Math.max(work_ms / load, 1000 / MAX_RATE - 4);

export type CameraProblem = "denied" | "none" | "busy" | "failed";
export class CameraError extends Error {
  constructor(readonly problem: CameraProblem) {
    super(`camera_${problem}`);
  }
}
const problemOf = (e: unknown): CameraProblem => {
  const name = (e as { name?: string } | null)?.name;
  return name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "none" : name === "NotReadableError" || name === "AbortError" ? "busy" : "failed";
};

interface PictureReader {
  where: keyof typeof MAX_LOAD;
  /** Null = this picture could not be read. */
  read(picture: HTMLVideoElement): Promise<{ reading: Reading | null; work_ms: number }>;
}
const whole = (path: string) => new URL(path, document.baseURI).href;
const model = () => whole(`${import.meta.env.BASE_URL}eye-reader/face_landmarker.task`);

/** Reads in a worker. Fails where the browser can't run the reader there. */
async function inWorker(): Promise<PictureReader> {
  const worker = new Worker(new URL("./face-worker.ts", import.meta.url), { type: "module" });
  const ask = (m: ToWorker, give: Transferable[] = []) =>
    new Promise<FromWorker>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<FromWorker>) => resolve(e.data);
      worker.onerror = () => reject(new Error("worker"));
      worker.postMessage(m, give);
    });
  const first = await ask({ files: { loader: whole(workerLoaderPath), engine: whole(workerEnginePath), model: model() } }).catch(() => null);
  if (!first || !("ready" in first) || !first.ready) {
    worker.terminate();
    throw new Error("worker");
  }
  return {
    where: "worker",
    read: async (video) => {
      const picture = await createImageBitmap(video), r = await ask({ picture }, [picture]);
      return "reading" in r ? r : { reading: null, work_ms: 0 };
    },
  };
}
async function onPage(): Promise<PictureReader> {
  const reader = await loadReader({ loader: whole(loaderPath), engine: whole(enginePath), model: model() }, ["GPU", "CPU"]);
  return {
    where: "page",
    read: async (video) => {
      const began = performance.now(), reading = readPicture(reader, video, video.videoWidth / video.videoHeight);
      return { reading, work_ms: performance.now() - began };
    },
  };
}

let loading: Promise<PictureReader> | null = null;
function pictureReader(): Promise<PictureReader> {
  loading ??= inWorker().catch(onPage);
  loading.catch(() => (loading = null)); // a failed download can be tried again
  return loading;
}

export interface EyeCamera {
  /** Everything read so far, oldest first. */
  readonly samples: EyeSample[];
  /** Forget what was read so far. */
  clear(): void;
  /** check: before the ride, when nothing else moves. ride: leave the time to the game. */
  pace(p: "check" | "ride"): void;
  /** Turns the camera off. Always call it. */
  stop(): void;
}

/** Turns the camera on and starts reading. `preview` shows the picture on this screen only. */
export async function openEyeCamera(preview: HTMLVideoElement): Promise<EyeCamera> {
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError("none");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
  } catch (e) {
    throw new CameraError(problemOf(e));
  }
  let on = true;
  const stop = () => {
    on = false;
    for (const t of stream.getTracks()) t.stop();
    if (preview.srcObject === stream) preview.srcObject = null;
  };
  let reader: PictureReader;
  try {
    preview.srcObject = stream;
    await preview.play();
    reader = await pictureReader();
  } catch {
    stop();
    throw new CameraError("failed");
  }

  let samples: EyeSample[] = [], restUntil = 0, reading = false, load: number = MAX_LOAD[reader.where].check;
  /** One picture at a time: those that come meanwhile are skipped, never queued. */
  const read = async (t: number) => {
    const began = performance.now();
    if (reading || began < restUntil || preview.readyState < 2 || !preview.videoWidth) return;
    reading = true;
    try {
      const r = await reader.read(preview);
      if (on && r.reading) samples.push({ t, ...r.reading });
      restUntil = began + restAfter(r.work_ms, load);
    } catch {
      loading = null; // the worker is gone: the next game starts a new one, and this one has too few pictures
    } finally {
      reading = false;
    }
  };
  if ("requestVideoFrameCallback" in preview) {
    const frame = (now: number, meta: VideoFrameCallbackMetadata) => {
      if (!on) return;
      preview.requestVideoFrameCallback(frame);
      void read(meta.captureTime ?? now);
    };
    preview.requestVideoFrameCallback(frame);
  } else {
    const el = preview as HTMLVideoElement;
    let last = -1;
    const tick = (now: number) => {
      if (!on) return;
      requestAnimationFrame(tick);
      if (el.currentTime !== last) {
        last = el.currentTime;
        void read(now);
      }
    };
    requestAnimationFrame(tick);
  }
  return {
    get samples() {
      return samples;
    },
    clear: () => void (samples = []),
    pace: (p) => void (load = MAX_LOAD[reader.where][p]),
    stop,
  };
}

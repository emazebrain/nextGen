/**
 * The camera reader (ADR 0048): MediaPipe Face Landmarker, run on this device. Each picture becomes a few numbers and
 * is forgotten; nothing is recorded, kept or sent. The library and its model are loaded only when someone turns the
 * camera on, from our own address. Its usage reports to Google are cut out at build time (vite.config.ts).
 */
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { readFace, type EyeSample } from "./analysis.ts";

/** Reading pictures may take at most this share of the time: little during a ride, so the game keeps its frames. */
const MAX_LOAD = { check: 0.9, ride: 0.25 } as const;
/** More pictures than this add nothing to objects that stay for two seconds. */
const MAX_RATE = 30;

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

let loading: Promise<FaceLandmarker> | null = null;
function loadReader(): Promise<FaceLandmarker> {
  loading ??= (async () => {
    const [{ FaceLandmarker: Reader }, model] = await Promise.all([
      import("@mediapipe/tasks-vision"),
      fetch(`${import.meta.env.BASE_URL}eye-reader/face_landmarker.task`).then(async (r) => {
        if (!r.ok) throw new Error(`model ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      }),
    ]);
    // IMAGE, not VIDEO: in VIDEO mode the reader smooths over time, which flattens the quick jumps of the eyes.
    const make = (delegate: "GPU" | "CPU") =>
      Reader.createFromOptions({ wasmLoaderPath, wasmBinaryPath }, { baseOptions: { modelAssetBuffer: model.slice(), delegate }, runningMode: "IMAGE", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
    return make("GPU").catch(() => make("CPU"));
  })();
  loading.catch(() => (loading = null)); // a failed download can be tried again
  return loading;
}

export interface EyeCamera {
  /** Everything read so far, oldest first. */
  readonly samples: EyeSample[];
  /** Forget what was read so far. */
  clear(): void;
  /** check: before the ride, when nothing else moves. ride: leave the time to the game. */
  pace(p: keyof typeof MAX_LOAD): void;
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
  let reader: FaceLandmarker;
  try {
    preview.srcObject = stream;
    await preview.play();
    reader = await loadReader();
  } catch {
    stop();
    throw new CameraError("failed");
  }

  let samples: EyeSample[] = [], restUntil = 0, load: number = MAX_LOAD.check;
  const read = (t: number) => {
    const began = performance.now();
    if (began < restUntil || preview.readyState < 2 || !preview.videoWidth) return;
    const r = reader.detect(preview), points = r.faceLandmarks[0];
    if (points) {
      const score = (name: string) => r.faceBlendshapes[0]?.categories.find((c) => c.categoryName === name)?.score ?? 0;
      samples.push({ t, face: true, ...readFace(points, r.facialTransformationMatrixes[0]?.data, preview.videoWidth / preview.videoHeight), blink: (score("eyeBlinkLeft") + score("eyeBlinkRight")) / 2 });
    } else samples.push({ t, face: false, h: 0, yaw: 0, blink: 0 });
    const work = performance.now() - began;
    restUntil = began + Math.max(work / load, 1000 / MAX_RATE - 4);
  };
  if ("requestVideoFrameCallback" in preview) {
    const frame = (now: number, meta: VideoFrameCallbackMetadata) => {
      if (!on) return;
      preview.requestVideoFrameCallback(frame);
      read(meta.captureTime ?? now);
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
        read(now);
      }
    };
    requestAnimationFrame(tick);
  }
  return {
    get samples() {
      return samples;
    },
    clear: () => void (samples = []),
    pace: (p) => void (load = MAX_LOAD[p]),
    stop,
  };
}

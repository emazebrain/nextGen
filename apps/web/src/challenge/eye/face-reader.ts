/**
 * The part of the camera reader (ADR 0048, 0063) that turns one picture into a few numbers. It runs in a worker of its
 * own (face-worker.ts), or on the page where a browser can't do that.
 */
import type { FaceLandmarker, ImageSource } from "@mediapipe/tasks-vision";
import { readFace, type EyeSample } from "./analysis.ts";

/** Where the reader's files are, as whole addresses. */
export interface ReaderFiles {
  loader: string;
  engine: string;
  model: string;
}
/** What is kept of one picture, without its time. */
export type Reading = Omit<EyeSample, "t">;

export async function loadReader(files: ReaderFiles, delegates: ReadonlyArray<"GPU" | "CPU">): Promise<FaceLandmarker> {
  const [{ FaceLandmarker: Reader }, model] = await Promise.all([
    import("@mediapipe/tasks-vision"),
    fetch(files.model).then(async (r) => {
      if (!r.ok) throw new Error(`model ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    }),
  ]);
  let problem: unknown;
  for (const delegate of delegates)
    try {
      // IMAGE, not VIDEO: in VIDEO mode the reader smooths over time, which flattens the quick jumps of the eyes.
      return await Reader.createFromOptions(
        { wasmLoaderPath: files.loader, wasmBinaryPath: files.engine },
        { baseOptions: { modelAssetBuffer: model.slice(), delegate }, runningMode: "IMAGE", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true },
      );
    } catch (e) {
      problem = e;
    }
  throw problem;
}

export function readPicture(reader: FaceLandmarker, picture: ImageSource, aspect: number): Reading {
  const r = reader.detect(picture), points = r.faceLandmarks[0];
  if (!points) return { face: false, h: 0, yaw: 0, blink: 0 };
  const score = (name: string) => r.faceBlendshapes[0]?.categories.find((c) => c.categoryName === name)?.score ?? 0;
  const { h, yaw, left, right } = readFace(points, r.facialTransformationMatrixes[0]?.data, aspect), lids = { left: score("eyeBlinkLeft"), right: score("eyeBlinkRight") };
  return { face: true, h, yaw, blink: (lids.left + lids.right) / 2, each: { left: { h: left, blink: lids.left }, right: { h: right, blink: lids.right } } }; // physical-ok: a person's eyes
}

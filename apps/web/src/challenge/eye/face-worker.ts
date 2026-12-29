/**
 * Reads the camera's pictures beside the page, so that the reading and the game don't wait for each other (ADR 0063).
 * It gets one picture at a time, answers with a few numbers and forgets the picture. It keeps and sends nothing else.
 */
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { loadReader, readPicture, type ReaderFiles, type Reading } from "./face-reader.ts";

export type ToWorker = { files: ReaderFiles } | { picture: ImageBitmap };
/** `reading` is null for a picture that could not be read. */
export type FromWorker = { ready: boolean } | { reading: Reading | null; work_ms: number };

const page = self as unknown as { postMessage(m: FromWorker): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
let reader: FaceLandmarker | null = null;

page.onmessage = async ({ data }) => {
  if ("files" in data) {
    // The processor, not the graphics chip: that one is drawing the game.
    reader = await loadReader(data.files, ["CPU"]).catch(() => null);
    return page.postMessage({ ready: reader !== null });
  }
  const began = performance.now(), { picture } = data;
  let reading: Reading | null = null;
  try {
    if (reader) reading = readPicture(reader, picture, picture.width / picture.height);
  } catch {
    // This picture is lost; the next one gets its own try.
  } finally {
    picture.close();
  }
  page.postMessage({ reading, work_ms: performance.now() - began });
};

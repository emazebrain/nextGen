/**
 * Makes an uploaded video smaller in the browser, before it is sent: re-encoded at most 1280 × 720, at a bitrate
 * that looks clean for this kind of material — as MP4 (H.264 video, AAC sound) where the browser can make one, and
 * otherwise as WebM (VP9 or VP8 video, Opus sound), which every browser with a video encoder can make. A phone or camera recording usually
 * comes out several times smaller, so it uploads faster, takes less room on the server and downloads faster when a
 * session plays it.
 *
 * MP4/H.264 first: it is the one format every device the families and clinics use will play (iPhones and iPads play
 * WebM only from iOS 17.4). Many browsers cannot encode H.264 or AAC, though (they depend on what the computer's
 * system offers), and a WebM a fifth of the size is better for everyone else than a 200 MB original — the upload
 * dialog says when the result is a WebM.
 *
 * The work is done by the browser's own video encoder, so nothing is sent anywhere while compressing. When the
 * browser cannot do it, or the result would not be smaller, the original file is uploaded as it is.
 */

export interface CompressOutcome {
  /** The file to upload: the compressed one, or the original. */
  file: File;
  compressed: boolean;
  /** What the compressed file is. */
  format?: "mp4" | "webm";
  /**
   * Why the original is used: the browser has no video encoder at all; it cannot read this file's picture or sound;
   * it has no encoder for any format we store; the file is small already; the result was no smaller; it broke.
   */
  reason?: "unsupported" | "cant_read" | "cant_encode" | "small_already" | "not_smaller" | "failed";
  /** For "cant_read", "cant_encode" and "failed": the technical facts, e.g. "picture hevc: no · sound aac: yes". Not translated. */
  detail?: string;
}

const MAX_LONG = 1280;
const MAX_SHORT = 720;
/** Video bitrate for a full 1280 × 720 picture; smaller pictures get proportionally less, down to a floor. */
const FULL_BITRATE = 2_500_000;
const MIN_BITRATE = 800_000;
const AUDIO_BITRATE = 128_000;

/** The size to encode at: never larger than the source, at most 1280 on the long side and 720 on the short, even numbers. */
export function targetSize(width: number, height: number): { width: number; height: number } {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const scale = Math.min(1, MAX_LONG / long, MAX_SHORT / short);
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

export function targetBitrate(width: number, height: number): number {
  return Math.max(MIN_BITRATE, Math.round((FULL_BITRATE * width * height) / (MAX_LONG * MAX_SHORT)));
}

/**
 * Compresses `file`. `onProgress` gets 0–1. Aborting `signal` stops it and rejects with an AbortError.
 * Never rejects for any other reason: a failure means the original is uploaded.
 */
export async function compressVideo(file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<CompressOutcome> {
  const original = (reason: NonNullable<CompressOutcome["reason"]>, detail?: string): CompressOutcome => ({ file, compressed: false, reason, ...(detail ? { detail } : {}) });
  const kind = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase().slice(0, 5) : "?";
  const yn = (ok: boolean) => (ok ? "yes" : "no");
  const aborted = () => new DOMException("aborted", "AbortError");
  if (signal?.aborted) throw aborted();
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") return original("unsupported");
  try {
    const mb = await import("mediabunny");
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack().catch(() => null);
    if (!track) return original("cant_read", `${kind}: no picture found`);
    const sound = await input.getPrimaryAudioTrack().catch(() => null);
    const pictureOk = await track.canDecode().catch(() => false);
    const soundOk = sound ? await sound.canDecode().catch(() => false) : true;
    const facts = `${kind} · picture ${track.codec ?? "unknown"}: ${yn(pictureOk)}${sound ? ` · sound ${sound.codec ?? "unknown"}: ${yn(soundOk)}` : ""}`;
    if (!pictureOk || !soundOk) return original("cant_read", facts);
    const size = targetSize(track.displayWidth, track.displayHeight);
    const bitrate = targetBitrate(size.width, size.height);
    // Already about as small as it would come out, and already an MP4: nothing to gain from encoding it again.
    const seconds = await input.computeDuration().catch(() => 0);
    if (seconds > 0 && file.type === "video/mp4" && (file.size * 8) / seconds <= (bitrate + AUDIO_BITRATE) * 1.2 && Math.max(track.displayWidth, track.displayHeight) <= MAX_LONG) {
      return original("small_already");
    }
    // MP4 when the browser can encode both H.264 and (if there is sound) AAC; otherwise WebM.
    const picture = { width: size.width, height: size.height, quality: new mb.Quality({ bitrate }) };
    const voice = { numberOfChannels: 2, sampleRate: 48000 };
    const mp4 = (await mb.canEncodeVideo("avc", picture)) && (!sound || (await mb.canEncodeAudio("aac", voice)));
    const webmVideo = mp4 ? null : await mb.getFirstEncodableVideoCodec(["vp9", "vp8"], picture);
    if (!mp4 && (!webmVideo || (sound && !(await mb.canEncodeAudio("opus", voice))))) return original("cant_encode", `can make: ${(await mb.getEncodableVideoCodecs().catch(() => [])).join(" ") || "no picture"} / ${(await mb.getEncodableAudioCodecs().catch(() => [])).join(" ") || "no sound"}`);
    const format = mp4 ? "mp4" : "webm";

    const target = new mb.BufferTarget();
    // "in-memory" fast start puts the index at the front of the file, so a session can start playing while it downloads.
    const output = new mb.Output({ format: mp4 ? new mb.Mp4OutputFormat({ fastStart: "in-memory" }) : new mb.WebMOutputFormat(), target });
    const conversion = await mb.Conversion.init({
      input,
      output,
      video: { width: size.width, height: size.height, fit: "contain", codec: mp4 ? "avc" : webmVideo!, quality: new mb.Quality({ bitrate }), forceTranscode: true, allowTransformationMetadata: false },
      audio: { codec: mp4 ? "aac" : "opus", quality: new mb.Quality({ bitrate: AUDIO_BITRATE }), forceTranscode: true },
    });
    // A track the browser cannot carry over would be dropped silently: keep the original instead.
    if (!conversion.isValid || conversion.discardedTracks.length > 0) return original("cant_read", `${facts} · left out: ${conversion.discardedTracks.map((d) => `${d.track.type} ${d.reason}`).join(", ") || "none"}`);
    conversion.onProgress = (p) => onProgress(Math.min(1, Math.max(0, p)));
    const stop = () => void conversion.cancel().catch(() => undefined);
    signal?.addEventListener("abort", stop, { once: true });
    try {
      await conversion.execute();
    } finally {
      signal?.removeEventListener("abort", stop);
    }
    if (signal?.aborted) throw aborted();
    const buffer = target.buffer;
    if (!buffer || buffer.byteLength === 0) return original("failed");
    // Not worth a second generation of encoding for a few percent.
    if (buffer.byteLength >= file.size * 0.9) return original("not_smaller");
    const name = file.name.replace(/\.[^.]+$/, "") + `.${format}`;
    return { file: new File([buffer], name, { type: `video/${format}` }), compressed: true, format };
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw aborted();
    return original("failed", `${kind} · ${String((err as Error)?.name ?? "")} ${String((err as Error)?.message ?? "").slice(0, 120)}`);
  }
}

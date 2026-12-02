/** Uploading a video: the size it is compressed to, and the dialog that shows where the upload stands. */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { compressVideo, targetBitrate, targetSize } from "../src/api/videoCompress.ts";
import { PrefsProvider } from "../src/i18n/index.tsx";
import { VideoUploadDialog, newUploadJob, type UploadJob } from "../src/routes/admin/video-upload-dialog.tsx";

describe("video compression targets", () => {
  it("never enlarges, caps at 1280 × 720 either way up, and keeps the shape", () => {
    expect(targetSize(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(targetSize(3840, 2160)).toEqual({ width: 1280, height: 720 });
    expect(targetSize(1080, 1920)).toEqual({ width: 720, height: 1280 });
    expect(targetSize(640, 360)).toEqual({ width: 640, height: 360 });
    // 4:3 is bound by the short side; sizes are even numbers, as encoders need.
    expect(targetSize(1440, 1080)).toEqual({ width: 960, height: 720 });
    expect(targetSize(853, 479)).toEqual({ width: 854, height: 480 });
  });

  it("gives a smaller picture a smaller bitrate, down to a floor", () => {
    expect(targetBitrate(1280, 720)).toBe(2_500_000);
    expect(targetBitrate(960, 720)).toBe(1_875_000);
    expect(targetBitrate(320, 180)).toBe(800_000);
  });

  it("uploads the original where the browser has no video encoder, instead of failing", async () => {
    const file = new File([new Uint8Array(10)], "clip.mp4", { type: "video/mp4" });
    expect(await compressVideo(file, () => undefined)).toEqual({ file, compressed: false, reason: "unsupported" });
    const stopped = new AbortController();
    stopped.abort();
    await expect(compressVideo(file, () => undefined, stopped.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("the upload dialog", () => {
  // jsdom has no <dialog> behaviour: open it the way the fallback in the component does.
  const show = (job: UploadJob | null, onCancel = vi.fn(), onClose = vi.fn()) => {
    render(
      <PrefsProvider initialLocale="en">
        <VideoUploadDialog job={job} onCancel={onCancel} onClose={onClose} />
      </PrefsProvider>,
    );
    return { onCancel, onClose };
  };
  const file = new File([new Uint8Array(1)], "balance.mov.mp4", { type: "video/mp4" });
  const base = { ...newUploadJob(file, []), originalBytes: 412 * 1_048_576 };

  it("shows every stage, which one is running, and how far the sending is", async () => {
    const { onCancel } = show({ ...base, stage: "uploading", fraction: 0.42, finalBytes: 96 * 1_048_576, compressed: true, sentBytes: 40.3 * 1_048_576, part: 11, parts: 24 });
    const steps = screen.getAllByRole("listitem", { hidden: true });
    expect(steps.map((s) => s.textContent)).toEqual([
      "Saving the details",
      "Making the file smaller · from 412 MB to 96 MB",
      "Sending the file · 42% · 40.3 of 96 MB, part 11 of 24",
      "Putting it together on the server",
      "Publishing",
    ]);
    expect(steps[2]).toHaveAttribute("aria-current", "step");
    expect(screen.getByText(/balance\.mov\.mp4/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel upload", hidden: true }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("says why the original is sent when it was not made smaller, and leaves out stages that do not apply", () => {
    show({ ...newUploadJob(file, ["publishing"]), stage: "uploading", fraction: 0, finalBytes: 1, compressed: false, keptReason: "unsupported" });
    const steps = screen.getAllByRole("listitem", { hidden: true }).map((s) => s.textContent);
    expect(steps).toHaveLength(4);
    expect(steps[1]).toBe("Making the file smaller · this browser can't do it: the original is sent and the server makes it smaller afterwards");
  });

  it("on a failure shows what went wrong at the stage it happened, with Close instead of Cancel", async () => {
    const { onClose } = show({ ...base, stage: "uploading", fraction: 0.1, finalBytes: 1, compressed: false, keptReason: "small_already", error: "The server has no room left for this file." });
    expect(screen.getByRole("heading", { name: "The video wasn't uploaded", hidden: true })).toBeInTheDocument();
    expect(screen.getByText("The server has no room left for this file.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel upload", hidden: true })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close", hidden: true }));
    expect(onClose).toHaveBeenCalled();
  });
});

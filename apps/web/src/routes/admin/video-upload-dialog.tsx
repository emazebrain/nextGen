/**
 * The upload of a video file, shown as it happens: saving the details, making the file smaller, sending it, putting
 * it together on the server, publishing. One dialog over the form, so nobody has to scroll to see where it stands.
 */
import { useEffect, useId, useRef } from "react";
import { Check, CircleAlert, Loader } from "lucide-react";
import { Alert, Button } from "@emb/ui";
import { useT, type MessageId } from "../../i18n/index.tsx";

export const UPLOAD_STAGES = ["saving", "compressing", "uploading", "joining", "publishing"] as const;
export type UploadStage = (typeof UPLOAD_STAGES)[number];

export interface UploadJob {
  fileName: string;
  /** The stage being worked on; null once everything is done. */
  stage: UploadStage | null;
  /** Stages this upload will not go through (publishing, when the video stays a draft). */
  skip: UploadStage[];
  /** 0–1 within the current stage, where the stage can tell. */
  fraction: number | null;
  originalBytes: number;
  /** Set once compressing is over: what is being sent, and whether it was made smaller. */
  finalBytes: number | null;
  compressed: boolean | null;
  keptReason: "unsupported" | "cant_read" | "cant_encode" | "small_already" | "not_smaller" | "failed" | null;
  /** Set when the compressed file is a WebM, which older iPhones and iPads do not play. */
  webm: boolean;
  /** Technical facts about why the original is sent, for whoever looks into it. */
  keptDetail: string | null;
  sentBytes: number;
  part: number;
  parts: number;
  /** Shown instead of progress; the dialog then offers Close. */
  error: string | null;
}

export const newUploadJob = (file: File, skip: UploadStage[]): UploadJob => ({
  fileName: file.name, stage: "saving", skip, fraction: null, originalBytes: file.size, finalBytes: null, compressed: null, keptReason: null, webm: false, keptDetail: null, sentBytes: 0, part: 0, parts: 0, error: null,
});

const mb = (bytes: number) => (bytes >= 1_048_576 * 100 ? Math.round(bytes / 1_048_576) : Math.round((bytes / 1_048_576) * 10) / 10);

export function VideoUploadDialog({ job, onCancel, onClose }: { job: UploadJob | null; onCancel: () => void; onClose: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const open = job !== null;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
    } else if (!open && d.open) {
      if (typeof d.close === "function") d.close();
      else d.removeAttribute("open");
    }
  }, [open]);
  const stages = UPLOAD_STAGES.filter((s) => !job?.skip.includes(s));
  const at = job?.stage ? stages.indexOf(job.stage) : stages.length;
  const pct = job?.fraction != null ? Math.round(job.fraction * 100) : null;
  return (
    <dialog
      ref={ref}
      className="emb-dialog upload-dialog"
      aria-labelledby={titleId}
      // Escape must not throw away an upload by accident: it closes the dialog only once there is nothing running.
      onCancel={(e) => {
        e.preventDefault();
        if (job?.error) onClose();
      }}
    >
      <h2 id={titleId} className="emb-dialog__title">
        {t(job?.error ? "videos.up.failed" : "videos.up.title")}
      </h2>
      {job && (
        <>
          <p className="upload-dialog__file">
            <bdi>{job.fileName}</bdi> <span className="app-muted">· {t("videos.up.mb", { mb: mb(job.originalBytes) })}</span>
          </p>
          <ol className="plainlist upload-dialog__steps">
            {stages.map((s, i) => {
              const state = job.error && i === at ? "error" : i < at ? "done" : i === at ? "now" : "todo";
              return (
                <li key={s} className={`upload-dialog__step upload-dialog__step--${state}`} aria-current={state === "now" ? "step" : undefined}>
                  <span className="upload-dialog__mark" aria-hidden="true">
                    {state === "done" ? <Check size={16} /> : state === "now" ? <Loader size={16} className="upload-dialog__spin" /> : state === "error" ? <CircleAlert size={16} /> : null}
                  </span>
                  <span className="upload-dialog__label">
                    {t(`videos.up.stage.${s}` as MessageId)}
                    {state === "now" && pct !== null ? <span className="emb-tnum"> · {pct}%</span> : null}
                    {s === "compressing" && job.compressed === true && job.finalBytes !== null ? (
                      <span className="app-muted"> · {t("videos.up.smaller", { from: mb(job.originalBytes), to: mb(job.finalBytes) })}{job.webm ? ` · ${t("videos.up.webm")}` : ""}</span>
                    ) : null}
                    {s === "compressing" && job.compressed === false && job.keptReason ? <span className="app-muted"> · {t(`videos.up.kept.${job.keptReason}` as MessageId)}{job.keptDetail ? <span dir="ltr"> ({job.keptDetail})</span> : null}</span> : null}
                    {s === "uploading" && state === "now" && job.finalBytes ? (
                      <span className="app-muted"> · {t("videos.up.sent", { sent: mb(job.sentBytes), total: mb(job.finalBytes), part: job.part, parts: job.parts })}</span>
                    ) : null}
                  </span>
                  {state === "now" && <progress className="upload-dialog__bar" max={1} {...(job.fraction != null ? { value: job.fraction } : {})} aria-label={t(`videos.up.stage.${s}` as MessageId)} />}
                </li>
              );
            })}
          </ol>
          {job.error ? <Alert tone="danger">{job.error}</Alert> : <p className="app-muted">{t("videos.up.keepOpen")}</p>}
          <div className="emb-dialog__actions">
            {job.error ? (
              <Button onClick={onClose}>{t("common.close")}</Button>
            ) : (
              <Button variant="secondary" onClick={onCancel}>
                {t("videos.up.cancel")}
              </Button>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}

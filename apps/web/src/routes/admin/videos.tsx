/**
 * The video library for platform admins (ADR 0018): add a YouTube link or upload a file, give it titles, tag the
 * brain regions it works on, publish. Therapists pick published videos into protocols.
 */
import { VideoReachDialog, videoInUse } from "./video-reach.tsx";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Eye, EyeOff, Film, Trash2 } from "lucide-react";
import { Alert, Button, Card, Chip, ConfirmDialog, DataList, EmptyState, MazeLoader, PageHeader, SelectField, TextAreaField, TextField, type Column } from "@emb/ui";
import { youtubeId, type VideoInput, type VideoSummary } from "@emb/contracts";
import { ApiError } from "../../api/http.ts";
import { TemporaryFilesNotice } from "../music.tsx";
import { uploadVideoFile, useBrainRegions, useConvertVideo, videoImpact, type VideoImpact, useDeleteVideo, useMe, useSaveVideo, useSetVideoStatus, useVideo, useVideoAudienceOptions, useVideos } from "../../api/queries.ts";
import { usePrefs, useT, type MessageId } from "../../i18n/index.tsx";
import { useTitle } from "../../lib/title.ts";
import { LoadError } from "../shared.tsx";
import { RegionTagPicker, useRegionChip, useRegionTree } from "./RegionPicker.tsx";
import { compressVideo, type CompressOutcome } from "../../api/videoCompress.ts";
import { useStorageCheck } from "../../api/upload.ts";
import { VideoUploadDialog, newUploadJob, type UploadJob } from "./video-upload-dialog.tsx";

const AGES = Array.from({ length: 16 }, (_, i) => i + 3);

function NotAllowed() {
  const t = useT();
  return (
    <div className="app-page">
      <EmptyState icon={<Film size={32} aria-hidden="true" />} title={t("videos.notAllowed")}>
        {t("videos.notAllowedHint")}
      </EmptyState>
    </div>
  );
}

export function VideoSourceChip({ video }: { video: Pick<VideoSummary, "needs_internet"> }) {
  const t = useT();
  return video.needs_internet ? <Chip tone="warning">{t("videos.needsInternet")}</Chip> : <Chip tone="success">{t("videos.onDevice")}</Chip>;
}

export function VideoRegionChips({ video, max = 2 }: { video: Pick<VideoSummary, "regions">; max?: number }) {
  const t = useT();
  const { locale } = usePrefs();
  const regions = useBrainRegions(locale);
  const tree = useRegionTree(regions.data);
  const chip = useRegionChip();
  if (!video.regions.length) return <span className="app-muted">{t("videos.noRegions")}</span>;
  return (
    <span className="chips">
      {video.regions.slice(0, max).map((r) => (
        <Chip key={r.id}>{chip(r, tree)}</Chip>
      ))}
      {video.regions.length > max && <Chip>{t("videos.moreRegions", { count: video.regions.length - max })}</Chip>}
    </span>
  );
}

export function formatDuration(s: number | null) {
  if (!s) return "";
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * How much room the server has for uploaded files. A warning when a large video may not fit, so the reason for a
 * failed upload is on the screen before it is tried.
 */
/** "38 MB" or "1.2 GB": megabytes until a gigabyte, so a small disk does not read as "0 GB". */
function fileSize(bytes: number, locale: string): string {
  const mb = bytes / 1_048_576;
  const unit = (n: number, u: string, digits: number) => new Intl.NumberFormat(locale, { style: "unit", unit: u, maximumFractionDigits: digits }).format(n);
  return mb < 1000 ? unit(mb, "megabyte", 0) : unit(bytes / 1_073_741_824, "gigabyte", 1);
}

function StorageLine() {
  const t = useT();
  const me = useMe();
  const { locale } = usePrefs();
  const q = useStorageCheck(!!me.data?.is_platform_admin);
  const st = q.data?.storage;
  if (!st || st.free_bytes === null) return null;
  const low = st.free_bytes < 1.5 * 1_073_741_824;
  const text = t("videos.storage", { free: fileSize(st.free_bytes, locale), total: fileSize(st.total_bytes ?? 0, locale), used: fileSize(st.files_bytes, locale) });
  if (!low) return <p className="app-muted">{text}</p>;
  return (
    <Alert tone={st.free_bytes < 200 * 1_048_576 ? "danger" : "warning"}>
      {text} {t("videos.storageLow")}
    </Alert>
  );
}

export function VideosAdminPage() {
  const t = useT();
  const me = useMe();
  const { locale } = usePrefs();
  const navigate = useNavigate();
  const videos = useVideos({ lang: locale, all: true }, !!me.data?.is_platform_admin);
  const setStatus = useSetVideoStatus();
  const remove = useDeleteVideo();
  const [ask, setAsk] = useState<{ video: VideoSummary; what: "deactivate" | "delete" } | null>(null);
  // Deleting a video that templates or protocols use: what it reaches is shown first (ADR 0033).
  const [reach, setReach] = useState<{ video: VideoSummary; impact: VideoImpact } | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const askDelete = async (v: VideoSummary) => {
    setChecking(v.id);
    try {
      const impact = await videoImpact(v.id);
      if (videoInUse(impact)) setReach({ video: v, impact });
      else setAsk({ video: v, what: "delete" });
    } catch {
      setFailed(t("videos.err.save"));
    } finally {
      setChecking(null);
    }
  };
  const [failed, setFailed] = useState<string | null>(null);
  useTitle(t("videos.title"));
  if (!me.data?.is_platform_admin) return <NotAllowed />;
  const used = (v: VideoSummary) => (v.usage ? v.usage.templates + v.usage.protocols + v.usage.views : 0);
  const done = { onSuccess: () => setAsk(null), onError: (err: unknown) => { setAsk(null); setFailed(t(err instanceof ApiError && err.code === "needs_file" ? "videos.err.file" : "videos.err.save")); } };
  const statusTone = { published: "success", draft: "neutral", archived: "warning" } as const;
  const columns: Column<VideoSummary>[] = [
    { id: "title", header: t("videos.col.title"), primary: true, cell: (v) => v.title },
    { id: "source", header: t("videos.col.source"), cell: (v) => <VideoSourceChip video={v} /> },
    { id: "regions", header: t("videos.col.regions"), cell: (v) => <VideoRegionChips video={v} /> },
    { id: "length", header: t("videos.col.length"), numeric: true, cell: (v) => formatDuration(v.duration_s) },
    { id: "size", header: t("videos.col.size"), numeric: true, cell: (v) => (v.stored_bytes ? <span className="video-actions__nowrap">{fileSize(v.stored_bytes, locale)}</span> : "–") },
    { id: "status", header: t("videos.col.status"), cell: (v) => (
        <>
          <Chip tone={statusTone[v.status]}>{t(`videos.status.${v.status}`)}</Chip>
          {v.file_missing && <> <Chip tone="danger">{t("videos.fileMissing")}</Chip></>}
          {v.conversion && <> <Chip tone={v.conversion === "pending" ? "warning" : "danger"}>{t(`videos.conversion.${v.conversion}`)}</Chip></>}
        </>
      ),
    },
    {
      id: "audience",
      header: t("videos.col.audience"),
      cell: (v) => {
        const a = v.audience;
        if (!a || a.organization_ids.length + a.clinic_ids.length === 0) return <span className="app-muted">{t("videos.audience.everyone")}</span>;
        const parts = [a.organization_ids.length ? t("videos.audience.some", { count: a.organization_ids.length }) : "", a.clinic_ids.length ? t("videos.audience.clinics", { count: a.clinic_ids.length }) : ""].filter(Boolean);
        return <Chip tone="brand">{parts.join(", ")}</Chip>;
      },
    },
    { id: "used", header: t("videos.col.used"), cell: (v) => <span className="app-muted video-actions__nowrap">{v.usage && used(v) > 0
            ? [v.usage.protocols ? t("videos.used", { count: v.usage.protocols }) : "", v.usage.templates ? t("videos.usedTemplates", { count: v.usage.templates }) : ""].filter(Boolean).join(", ") || t("videos.watchedOnly")
            : t("videos.notUsed")}</span> },
    {
      id: "actions",
      header: <span className="emb-vh">{t("videos.col.actions")}</span>,
      cell: (v) => (
        <span className="video-actions">
          {v.status === "published" && (
            <Button variant="ghost" className="video-actions__btn" aria-label={t("videos.deactivate.title", { title: v.title })} title={t("videos.deactivate")} onClick={() => setAsk({ video: v, what: "deactivate" })} icon={<EyeOff size={18} aria-hidden="true" />} />
          )}
          {v.status === "archived" && (
            <Button variant="ghost" className="video-actions__btn" aria-label={t("videos.activate.name", { title: v.title })} title={t("videos.activate")} loading={setStatus.isPending && setStatus.variables?.id === v.id} onClick={() => setStatus.mutate({ id: v.id, status: "published" }, done)} icon={<Eye size={18} aria-hidden="true" />} />
          )}
          <Button variant="ghost" className="video-actions__btn" aria-label={t("videos.delete.name", { title: v.title })} title={t("videos.delete")} loading={checking === v.id} onClick={() => void askDelete(v)} icon={<Trash2 size={18} aria-hidden="true" />} />
        </span>
      ),
    },
  ];
  return (
    <div className="app-page">
      <PageHeader
        title={t("videos.title")}
        description={t("videos.description")}
        actions={
          <Button onClick={() => navigate("/admin/videos/new")} icon={<Film size={18} aria-hidden="true" />}>
            {t("videos.add")}
          </Button>
        }
      />
      <StorageLine />
      {failed && <Alert tone="danger">{failed}</Alert>}
      <ConfirmDialog
        open={ask?.what === "deactivate"}
        title={t("videos.deactivate.title", { title: ask?.video.title ?? "" })}
        confirmLabel={t("videos.deactivate")}
        cancelLabel={t("common.cancel")}
        busy={setStatus.isPending}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && setStatus.mutate({ id: ask.video.id, status: "archived" }, done)}
      >
        {t("videos.deactivate.body")}
      </ConfirmDialog>
      <ConfirmDialog
        open={ask?.what === "delete"}
        tone="danger"
        title={t("videos.delete.title", { title: ask?.video.title ?? "" })}
        confirmLabel={t("videos.delete.confirm")}
        cancelLabel={t("common.cancel")}
        busy={remove.isPending}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && remove.mutate({ id: ask.video.id }, done)}
      >
        {t("videos.delete.body")}
      </ConfirmDialog>
      <VideoReachDialog
        impact={reach?.impact ?? null}
        what="delete"
        title={reach?.video.title ?? ""}
        busy={remove.isPending}
        onCancel={() => setReach(null)}
        onConfirm={(notify) => reach && remove.mutate({ id: reach.video.id, notify }, { onSuccess: () => setReach(null), onError: () => { setReach(null); setFailed(t("videos.err.save")); } })}
      />
      {videos.isPending ? (
        <MazeLoader label={t("common.loading")} />
      ) : videos.isError ? (
        <LoadError error={videos.error} retry={() => void videos.refetch()} />
      ) : videos.data.length === 0 ? (
        <EmptyState icon={<Film size={32} aria-hidden="true" />} title={t("videos.empty")} />
      ) : (
        <Card padded={false}>
          <DataList
            rows={videos.data}
            columns={columns}
            getRowKey={(v) => v.id}
            caption={t("videos.caption")}
            getRowHref={(v) => `/admin/videos/${v.id}`}
            renderLink={({ href, className, children }) => (
              <Link to={href} className={className}>
                {children}
              </Link>
            )}
          />
        </Card>
      )}
    </div>
  );
}

interface Draft {
  source: "upload" | "youtube";
  youtube_url: string;
  title_en: string;
  title_he: string;
  description_en: string;
  description_he: string;
  region_ids: string[];
  age_min: string;
  age_max: string;
  status: "draft" | "published" | "archived";
  duration_s: number | null;
  /** A YouTube video's length as typed (m:ss); the page can't read it from YouTube. */
  duration_text: string;
  /** Who may find the video: everyone, or only the organisations (all their clinics) and single clinics ticked. */
  limited: boolean;
  org_ids: string[];
  clinic_ids: string[];
}

const empty: Draft = { source: "upload", youtube_url: "", title_en: "", title_he: "", description_en: "", description_he: "", region_ids: [], age_min: "", age_max: "", status: "draft", duration_s: null, duration_text: "", limited: false, org_ids: [], clinic_ids: [] };

function fromVideo(v: VideoSummary): Draft {
  return {
    source: v.source,
    youtube_url: v.youtube_id ? `https://www.youtube.com/watch?v=${v.youtube_id}` : "",
    title_en: v.titles.en ?? "",
    title_he: v.titles.he ?? "",
    description_en: v.descriptions.en ?? "",
    description_he: v.descriptions.he ?? "",
    region_ids: v.regions.map((r) => r.id),
    age_min: v.age_min?.toString() ?? "",
    age_max: v.age_max?.toString() ?? "",
    status: v.status,
    duration_s: v.duration_s,
    duration_text: v.source === "youtube" && v.duration_s ? formatDuration(v.duration_s) : "",
    limited: !!v.audience && v.audience.organization_ids.length + v.audience.clinic_ids.length > 0,
    org_ids: v.audience?.organization_ids ?? [],
    clinic_ids: v.audience?.clinic_ids ?? [],
  };
}

/** "1:30" or "90" → 90; empty → null (unknown); anything else → undefined (invalid). */
export function parseClock(text: string): number | null | undefined {
  const s = text.trim();
  if (!s) return null;
  const m = /^(?:(\d{1,3}):)?(\d{1,4})$/.exec(s);
  if (!m) return undefined;
  if (m[1] !== undefined && Number(m[2]) > 59) return undefined;
  const total = Number(m[1] ?? 0) * 60 + Number(m[2]);
  return total > 0 && total <= 86400 ? total : undefined;
}

/**
 * The server won't publish an upload that has no file yet. With a file waiting, save it as a draft first, upload,
 * then publish; the first save's id is kept so a failed upload retried from the same form doesn't add a second video.
 */
export function savePlan(o: { want: "draft" | "published" | "archived"; hasFile: boolean; pendingFile: boolean }): { first: "draft" | "published" | "archived"; publishAfter: boolean } {
  if (o.want === "published" && o.pendingFile && !o.hasFile) return { first: "draft", publishAfter: true };
  return { first: o.want, publishAfter: false };
}

/** Reads a local video file's length before it is uploaded. */
function fileDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement("video");
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration) : null);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    el.src = url;
  });
}

export function VideoEditorPage() {
  const t = useT();
  const me = useMe();
  const { locale } = usePrefs();
  const { id: rawId } = useParams();
  const id = rawId && rawId !== "new" ? rawId : null;
  const navigate = useNavigate();
  const existing = useVideo(id, locale);
  const regions = useBrainRegions(locale);
  const tree = useRegionTree(regions.data);
  const save = useSaveVideo();
  const convert = useConvertVideo();
  // A video still saved as a draft can be deleted (not one that is published or archived, or in use).
  const remove = useDeleteVideo();
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A video that was never used anywhere can be deleted for good; one in use can only be made inactive.
  const usage = existing.data?.usage;
  const inUse = !!usage && usage.templates + usage.protocols + usage.views > 0;
  const deletable = !!id && !!existing.data && !inUse;
  const audienceOptions = useVideoAudienceOptions(!!me.data?.is_platform_admin);
  const [draft, setDraft] = useState<Draft>(empty);
  const [file, setFile] = useState<File | null>(null);
  const [job, setJob] = useState<UploadJob | null>(null);
  const aborter = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const savedId = useRef<string | null>(null);
  const savedHasFile = useRef(false);
  useTitle(t(id ? "videos.edit" : "videos.add"));
  useEffect(() => {
    if (existing.data) setDraft(fromVideo(existing.data));
  }, [existing.data]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const ytInvalid = draft.source === "youtube" && draft.youtube_url.trim() !== "" && !youtubeId(draft.youtube_url);
  const busy = save.isPending || (job !== null && !job.error);

  const input = useMemo<VideoInput>(
    () => ({
      source: draft.source,
      ...(draft.source === "youtube" ? { youtube_url: draft.youtube_url } : {}),
      titles: { ...(draft.title_en.trim() ? { en: draft.title_en } : {}), ...(draft.title_he.trim() ? { he: draft.title_he } : {}) },
      descriptions: { ...(draft.description_en.trim() ? { en: draft.description_en } : {}), ...(draft.description_he.trim() ? { he: draft.description_he } : {}) },
      region_ids: draft.region_ids,
      age_min: draft.age_min ? Number(draft.age_min) : null,
      age_max: draft.age_max ? Number(draft.age_max) : null,
      status: draft.status,
      duration_s: draft.source === "youtube" ? (parseClock(draft.duration_text) ?? null) : draft.duration_s,
      audience: draft.limited ? { organization_ids: draft.org_ids, clinic_ids: draft.clinic_ids } : { organization_ids: [], clinic_ids: [] },
    }),
    [draft],
  );

  if (!me.data?.is_platform_admin) return <NotAllowed />;
  if (id && existing.isPending) return <MazeLoader label={t("common.loading")} />;
  if (id && existing.isError) return <LoadError error={existing.error} retry={() => void existing.refetch()} />;

  // Saving a video that templates or protocols use: what it reaches is shown first, and the admin may have the
  // people affected emailed (ADR 0033). `approved` carries their answer into the save that follows.
  const [reach, setReach] = useState<VideoImpact | null>(null);
  const approved = useRef<boolean | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setIssues({});
    const vid = id ?? savedId.current;
    const hasFile = !!existing.data?.has_file || savedHasFile.current;
    if (draft.source === "upload" && !hasFile && !file) {
      setIssues({ file: t("videos.err.file") });
      return;
    }
    if (draft.limited && draft.org_ids.length + draft.clinic_ids.length === 0) {
      setIssues({ audience: t("videos.audience.pick") });
      return;
    }
    if (draft.source === "youtube" && parseClock(draft.duration_text) === undefined) {
      setIssues({ duration_s: t("videos.err.duration_s") });
      return;
    }
    if (id && approved.current === null) {
      try {
        const impact = await videoImpact(id);
        if (videoInUse(impact)) return setReach(impact);
      } catch {
        return setError(t("videos.err.save"));
      }
    }
    const notify = approved.current ?? false;
    approved.current = null;
    const uploading = !!file && draft.source === "upload";
    const plan = savePlan({ want: draft.status, hasFile, pendingFile: uploading });
    const step = (patch: Partial<UploadJob>) => setJob((j) => (j ? { ...j, ...patch } : j));
    const abort = new AbortController();
    aborter.current = abort;
    if (uploading) setJob(newUploadJob(file, plan.publishAfter ? [] : ["publishing"]));
    try {
      const saved = await save.mutateAsync({ id: vid, input: { ...input, status: plan.first }, lang: locale, notify });
      savedId.current = saved.id;
      if (uploading) {
        // Make the file smaller in the browser first; when that cannot be done the original goes up as it is.
        step({ stage: "compressing", fraction: 0 });
        const made: CompressOutcome = import.meta.env.MODE === "demo" ? { file, compressed: false, reason: "unsupported" } : await compressVideo(file, (fraction) => step({ fraction }), abort.signal);
        step({ stage: "uploading", fraction: 0, finalBytes: made.file.size, compressed: made.compressed, keptReason: made.reason ?? null, webm: made.format === "webm", keptDetail: made.detail ?? null });
        await uploadVideoFile(
          saved.id,
          made.file,
          (p) => step(p.phase === "joining" ? { stage: "joining", fraction: null, sentBytes: p.sentBytes } : { stage: "uploading", fraction: p.fraction, sentBytes: p.sentBytes, part: p.part, parts: p.parts }),
          abort.signal,
          // The browser could not make it smaller: the server does, after the upload.
          !made.compressed && made.reason !== "small_already" && made.reason !== "not_smaller",
        );
        savedHasFile.current = true;
        setFile(null);
      }
      if (plan.publishAfter) {
        step({ stage: "publishing", fraction: null });
        await save.mutateAsync({ id: saved.id, input, lang: locale });
      }
      navigate("/admin/videos");
    } catch (err) {
      // Cancelled by the person: close the dialog and leave the form as it is.
      if (abort.signal.aborted) {
        setJob(null);
        return;
      }
      const say = (text: string) => (uploading ? step({ error: text }) : setError(text));
      if (err instanceof ApiError && err.issues.length) {
        const map: Record<string, string> = {};
        for (const i of err.issues) {
          const field = i.code === "needs_file" ? "file" : i.path.split(".")[0]!;
          map[field] = t(`videos.err.${field}` as MessageId);
        }
        setIssues(map);
        setJob(null);
      } else if (err instanceof ApiError && (err.status === 413 || err.status === 415)) say(t(err.status === 413 ? "videos.err.tooLarge" : "videos.err.type"));
      else if (err instanceof ApiError && err.code === "storage_full") say(t("videos.err.storageFull"));
      else if (err instanceof ApiError && err.code === "network") say(t("videos.err.network"));
      else say(t(uploading ? "videos.err.upload" : "videos.err.save"));
    }
  };

  return (
    <div className="app-page">
      <PageHeader title={t(id ? "videos.edit" : "videos.add")} eyebrow={<Link to="/admin/videos">{t("videos.title")}</Link>} />
      <TemporaryFilesNotice />
      <StorageLine />
      <VideoUploadDialog job={job} onCancel={() => aborter.current?.abort()} onClose={() => setJob(null)} />
      <VideoReachDialog
        impact={reach}
        what="edit"
        title={existing.data?.title ?? ""}
        busy={false}
        onCancel={() => setReach(null)}
        onConfirm={(notify) => {
          approved.current = notify;
          setReach(null);
          formRef.current?.requestSubmit();
        }}
      />
      <form ref={formRef} className="video-editor" onSubmit={onSubmit} noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <Card>
          <fieldset className="choice choice--row">
            <legend className="emb-field__label">{t("videos.source")}</legend>
            {(["upload", "youtube"] as const).map((s) => (
              <label key={s} className={draft.source === s ? "choice__option is-selected" : "choice__option"}>
                <input type="radio" name="source" value={s} checked={draft.source === s} onChange={() => set("source", s)} />
                <span>{t(`videos.source.${s}`)}</span>
              </label>
            ))}
          </fieldset>
          {draft.source === "youtube" ? (
            <TextField
              label={t("videos.youtubeUrl")}
              dir="ltr"
              inputMode="url"
              value={draft.youtube_url}
              onChange={(e) => set("youtube_url", e.target.value)}
              error={ytInvalid || issues.youtube_url ? t("videos.err.youtube_url") : undefined}
              hint={t("videos.youtubeHint")}
            />
          ) : null}
          {draft.source === "youtube" ? (
            <TextField
              label={t("videos.length")}
              dir="ltr"
              inputMode="numeric"
              value={draft.duration_text}
              onChange={(e) => set("duration_text", e.target.value)}
              error={issues.duration_s ?? (parseClock(draft.duration_text) === undefined ? t("videos.err.duration_s") : undefined)}
              hint={t("videos.lengthHint")}
            />
          ) : (
            <div className={issues.file ? "emb-field emb-field--invalid" : "emb-field"}>
              <label className="emb-field__label" htmlFor="video-file">
                {t("videos.file")}
              </label>
              <input
                id="video-file"
                type="file"
                accept="video/mp4,video/webm"
                aria-describedby="video-file-hint"
                onChange={async (e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFile(f);
                  if (f) set("duration_s", await fileDuration(f));
                }}
              />
              <p id="video-file-hint" className="emb-field__hint">
                {existing.data?.has_file ? t("videos.fileReplace") : t("videos.fileHint")}
              </p>
              {issues.file && <p className="emb-field__error">{issues.file}</p>}
              {id && existing.data?.has_file && !file && (
                <div className="video-editor__convert">
                  {existing.data.conversion === "pending" ? (
                    <p className="emb-field__hint" role="status">
                      {t("videos.conversion.pendingLong")}
                    </p>
                  ) : (
                    <>
                      {existing.data.conversion === "failed" && <p className="emb-field__error">{t("videos.conversion.failedLong")}</p>}
                      {convert.isError && <p className="emb-field__error">{t(convert.error instanceof ApiError && convert.error.code === "converter_unavailable" ? "videos.conversion.unavailable" : "videos.err.save")}</p>}
                      <Button type="button" variant="secondary" loading={convert.isPending} onClick={() => convert.mutate(id)}>
                        {t("videos.conversion.start")}
                      </Button>
                      <p className="emb-field__hint">{t("videos.conversion.hint")}</p>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </Card>
        <Card>
          <div className="video-editor__pair video-editor__pair--two">
            <TextField label={t("videos.titleEn")} dir="ltr" value={draft.title_en} onChange={(e) => set("title_en", e.target.value)} error={issues.titles} maxLength={160} />
            <TextField label={t("videos.titleHe")} dir="rtl" value={draft.title_he} onChange={(e) => set("title_he", e.target.value)} maxLength={160} />
            <TextAreaField label={t("videos.descEn")} dir="ltr" rows={2} value={draft.description_en} onChange={(e) => set("description_en", e.target.value)} maxLength={2000} />
            <TextAreaField label={t("videos.descHe")} dir="rtl" rows={2} value={draft.description_he} onChange={(e) => set("description_he", e.target.value)} maxLength={2000} />
          </div>
          <div className="video-editor__pair">
            <SelectField label={t("videos.ageMin")} value={draft.age_min} onChange={(e) => set("age_min", e.target.value)}>
              <option value="">{t("videos.anyAge")}</option>
              {AGES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </SelectField>
            <SelectField label={t("videos.ageMax")} value={draft.age_max} onChange={(e) => set("age_max", e.target.value)}>
              <option value="">{t("videos.anyAge")}</option>
              {AGES.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </SelectField>
          </div>
          {issues.age_max && <p className="emb-field__error">{issues.age_max}</p>}
        </Card>
        <Card>{regions.isPending ? <MazeLoader label={t("common.loading")} /> : <RegionTagPicker tree={tree} value={draft.region_ids} onChange={(ids) => set("region_ids", ids)} />}</Card>
        <Card>
          <fieldset className="choice choice--row">
            <legend className="emb-field__label">{t("videos.audience.label")}</legend>
            {([false, true] as const).map((limited) => (
              <label key={String(limited)} className={draft.limited === limited ? "choice__option is-selected" : "choice__option"}>
                <input type="radio" name="audience" checked={draft.limited === limited} onChange={() => set("limited", limited)} />
                <span>{t(limited ? "videos.audience.chosen" : "videos.audience.everyone")}</span>
              </label>
            ))}
          </fieldset>
          <p className="emb-field__hint">{t("videos.audience.hint")}</p>
          {draft.limited &&
            (audienceOptions.isPending ? (
              <MazeLoader label={t("common.loading")} />
            ) : (
              <div className="video-audience">
                {(audienceOptions.data ?? []).map((o) => {
                  const whole = draft.org_ids.includes(o.id);
                  return (
                    <fieldset key={o.id} className="video-audience__org">
                      <legend>
                        <label className="video-audience__pick">
                          <input
                            type="checkbox"
                            checked={whole}
                            onChange={(e) =>
                              setDraft((d) => ({
                                ...d,
                                org_ids: e.target.checked ? [...d.org_ids, o.id] : d.org_ids.filter((x) => x !== o.id),
                                // The whole organisation covers its clinics: single ticks under it are dropped.
                                clinic_ids: e.target.checked ? d.clinic_ids.filter((x) => !o.clinics.some((k) => k.id === x)) : d.clinic_ids,
                              }))
                            }
                          />
                          <span>
                            <bdi>{o.name}</bdi> <span className="app-muted">· {t("videos.audience.wholeOrg", { count: o.clinics.length })}</span>
                          </span>
                        </label>
                      </legend>
                      {o.clinics.map((k) => (
                        <label key={k.id} className="video-audience__pick">
                          <input
                            type="checkbox"
                            checked={whole || draft.clinic_ids.includes(k.id)}
                            disabled={whole}
                            onChange={(e) => setDraft((d) => ({ ...d, clinic_ids: e.target.checked ? [...d.clinic_ids, k.id] : d.clinic_ids.filter((x) => x !== k.id) }))}
                          />
                          <bdi>{k.name}</bdi>
                        </label>
                      ))}
                    </fieldset>
                  );
                })}
              </div>
            ))}
          {issues.audience && <p className="emb-field__error">{issues.audience}</p>}
        </Card>
        <Card>
          <fieldset className="choice choice--row">
            <legend className="emb-field__label">{t("videos.col.status")}</legend>
            {(["draft", "published", "archived"] as const).map((s) => (
              <label key={s} className={draft.status === s ? "choice__option is-selected" : "choice__option"}>
                <input type="radio" name="status" value={s} checked={draft.status === s} onChange={() => set("status", s)} />
                <span>{t(`videos.status.${s}`)}</span>
              </label>
            ))}
          </fieldset>
        </Card>
        <div className="video-editor__actions">
          <Button type="submit" loading={busy} disabled={ytInvalid}>
            {t("videos.save")}
          </Button>
          <Button variant="secondary" onClick={() => navigate("/admin/videos")} disabled={busy}>
            {t("common.cancel")}
          </Button>
          {deletable && (
            <Button variant="danger" className="video-editor__delete" onClick={() => setConfirmDelete(true)} disabled={busy} icon={<Trash2 size={18} aria-hidden="true" />}>
              {t("videos.delete")}
            </Button>
          )}
        </div>
      </form>
      <ConfirmDialog
        open={confirmDelete}
        tone="danger"
        title={t("videos.delete.title", { title: existing.data?.title ?? "" })}
        confirmLabel={t("videos.delete.confirm")}
        cancelLabel={t("common.cancel")}
        busy={remove.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() =>
          id &&
          remove.mutate({ id }, {
            onSuccess: () => navigate("/admin/videos"),
            onError: (err) => {
              setConfirmDelete(false);
              setError(t("videos.deleteDraft.failed"));
            },
          })
        }
      >
        {t("videos.delete.body")}
      </ConfirmDialog>
    </div>
  );
}

/** The patient's running protocols (design doc §5.5): progress, next session, steps, pause/stop. */
import { useState } from "react";
import { Link } from "react-router";
import { useIntl } from "react-intl";
import { Pause, Pencil, Play, Plus, Square } from "lucide-react";
import { Button, Card, Chip, ConfirmDialog, MazeLoader, SelectField } from "@emb/ui";
import { useRunningAssignments, useUpdateAssignment, useVideo } from "../../api/queries.ts";
import { ApiError } from "../../api/http.ts";
import { isOpkStep, isVideoStep, type AssignmentView } from "@emb/contracts";
import { formatDuration } from "../admin/videos.tsx";
import { findGame, localText } from "../../games/registry.ts";
import { useT, usePrefs } from "../../i18n/index.tsx";
import { calendarDate } from "../../lib/format.ts";
import { LoadError } from "../shared.tsx";
import { useStepSummary } from "../protocols/steps.tsx";
import { useOpkSummary } from "../protocols/OpkStepEditor.tsx";
import { useClinic } from "../../lib/clinic.tsx";
import { HomeAccountNotice } from "../billing.tsx";

type Place = "clinic" | "home";

/**
 * The patient's running protocols in two sections, office and home (ADR 0065). Each protocol has its own sessions,
 * progress and levels. Office sessions are started here by a therapist; home sessions only from the parent portal.
 */
export function ProtocolCards({ patientId, archived, canPlay }: { patientId: string; archived: boolean; canPlay: boolean }) {
  const t = useT();
  const running = useRunningAssignments(patientId);
  if (running.isPending) return <MazeLoader label={t("common.loading")} />;
  if (running.isError) return <LoadError error={running.error} retry={() => void running.refetch()} />;
  const of = (setting: AssignmentView["setting"]) => running.data.filter((a) => a.setting === setting);
  const shared = of("mixed");
  const programs = (list: AssignmentView[]) => list.map((a) => <Program key={a.id} a={a} patientId={patientId} archived={archived} canPlay={canPlay} />);

  return (
    <>
      {/* From before a protocol could be for one place only: one shared list of sessions, until it is moved or ends. */}
      {shared.length > 0 && (
        <Card as="section" labelledBy="p-protocol-mixed">
          <h2 id="p-protocol-mixed" className="app-cardtitle">
            {t("protocol.place.mixed")}
          </h2>
          <p className="app-muted">{t("protocol.place.mixedHint")}</p>
          {programs(shared)}
        </Card>
      )}
      {(["clinic", "home"] as const).map((place) => {
        const list = of(place);
        if (archived && list.length === 0) return null;
        return (
          <Card key={place} as="section" labelledBy={`p-protocol-${place}`}>
            <div className="app-cardrow">
              <h2 id={`p-protocol-${place}`} className="app-cardtitle">
                {t(`protocol.place.${place}`)}
              </h2>
              {!archived && (
                <Link to={`/patients/${patientId}/assign?place=${place}`} className="emb-btn emb-btn--secondary">
                  <Plus size={18} aria-hidden="true" />
                  <span>{t(`protocol.assign.${place}`)}</span>
                </Link>
              )}
            </div>
            <p className="app-muted">{t(`protocol.place.${place}Hint`)}</p>
            {list.length === 0 ? <p className="protocol-none">{t(`protocol.place.${place}None`)}</p> : programs(list)}
          </Card>
        );
      })}
    </>
  );
}

function Program({ a, patientId, archived, canPlay }: { a: AssignmentView; patientId: string; archived: boolean; canPlay: boolean }) {
  // Only therapists start sessions (a manager manages the plan but does not run it).
  const { canRunSessions } = useClinic();
  const t = useT();
  const intl = useIntl();
  const { locale } = usePrefs();
  const summary = useStepSummary();
  const opkSummary = useOpkSummary();
  const update = useUpdateAssignment(patientId);
  const [stopping, setStopping] = useState(false);

  const live = a.sessions.filter((s) => s.status !== "cancelled");
  const done = live.filter((s) => s.status === "done").length;
  const next = live.find((s) => s.status === "planned" || s.status === "in_progress");
  const week = next?.week ?? a.weeks;
  // What the family did with home sessions: skipped ones, and ones played after their planned day.
  const skipped = live.filter((s) => s.status === "skipped").length;
  const lateOnes = live.filter((s) => s.status === "done" && (s.days_late ?? 0) > 0);
  const worst = Math.max(0, ...lateOnes.map((s) => s.days_late ?? 0));

  return (
    <section className="program" aria-labelledby={`p-${a.id}`}>
      <div className="app-cardrow">
        <h3 id={`p-${a.id}`} className="program__name">
          <bdi>{a.name}</bdi>
        </h3>
        {a.status === "paused" && <Chip tone="warning">{t("protocol.paused")}</Chip>}
      </div>
      <p>{t("protocol.progress", { week, weeks: a.weeks, done, total: live.length })}</p>
      <div className="meter" aria-hidden="true">
        <span style={{ inlineSize: `${live.length ? (done / live.length) * 100 : 0}%` }} />
      </div>
      {(skipped > 0 || lateOnes.length > 0) && (
        <p className="app-muted protocol-late">
          {[skipped > 0 ? t("protocol.skipped", { n: skipped }) : null, lateOnes.length > 0 ? t("protocol.playedLate", { n: lateOnes.length, days: worst }) : null].filter(Boolean).join(" · ")}
        </p>
      )}
      <p className="app-muted">
        {next ? t("protocol.next", { date: intl.formatDate(calendarDate(next.planned_date), { weekday: "long", day: "numeric", month: "long" }) }) : t("protocol.noneLeft")}
      </p>
      {a.last_change && <p className="app-muted">{t("protocol.lastChange", { date: intl.formatDate(a.last_change.at, { day: "numeric", month: "long", year: "numeric" }), name: a.last_change.by ?? "—" })}</p>}
      <ol className="psteps">
        {a.steps.map((s) => (
          <li key={s.id}>
            {isVideoStep(s) ? (
              <VideoStepName videoId={s.video_id} />
            ) : isOpkStep(s) ? (
              <>
                <span className="step__name">{t("opk.name")}</span>
                <span className="app-muted">{opkSummary(s)}</span>
              </>
            ) : (
              <>
                <span className="step__name">{findGame(s.game_id) ? localText(findGame(s.game_id)!.manifest.name, locale) : s.game_id}</span>
                <span className="app-muted">{summary({ ...s, difficulty_start: s.current_difficulty })}</span>
              </>
            )}
          </li>
        ))}
      </ol>
      {!archived && (
        <div className="protocol-where">
          <SelectField
            label={t("protocol.where")}
            value={a.setting}
            disabled={update.isPending}
            onChange={(e) => update.mutate({ id: a.id, setting: e.target.value as Place })}
          >
            {([...(a.setting === "mixed" ? (["mixed"] as const) : []), "clinic", "home"] as const).map((s) => (
              <option key={s} value={s}>{t("builder.settingValue", { s })}</option>
            ))}
          </SelectField>
          {update.isError && <p role="alert" className="protocol-where__hint">{t(update.error instanceof ApiError && update.error.code === "already_assigned" ? "protocol.where.twin" : "errors.generic")}</p>}
          {a.setting === "clinic" && <HomeAccountNotice patientId={patientId} setting="home" before />}
        </div>
      )}
      {!archived && (
        <div className="pform__actions">
          {a.status === "active" && a.setting !== "home" && next && canPlay && canRunSessions && (
            <Link to={`/session/${next.id}`} className="emb-btn emb-btn--primary">
              <Play size={18} aria-hidden="true" />
              <span>{t("run.startSession", { seq: next.seq })}</span>
            </Link>
          )}
          {a.status === "active" ? (
            <Button variant="secondary" icon={<Pause size={18} aria-hidden="true" />} loading={update.isPending} onClick={() => update.mutate({ id: a.id, status: "paused" })}>
              {t("protocol.pause")}
            </Button>
          ) : (
            <Button variant="secondary" icon={<Play size={18} aria-hidden="true" />} loading={update.isPending} onClick={() => update.mutate({ id: a.id, status: "active" })}>
              {t("protocol.resume")}
            </Button>
          )}
          {a.can_edit_template && a.template_id && (
            <Link to={`/protocols/${a.template_id}/edit?patient=${patientId}`} className="emb-btn emb-btn--ghost">
              <Pencil size={18} aria-hidden="true" />
              <span>{t("protocol.edit")}</span>
            </Link>
          )}
          <Button variant="ghost" icon={<Square size={18} aria-hidden="true" />} onClick={() => setStopping(true)}>
            {t("protocol.stop")}
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={stopping}
        title={t("protocol.stop.title", { name: a.name })}
        confirmLabel={t("protocol.stop")}
        cancelLabel={t("common.cancel")}
        tone="danger"
        busy={update.isPending}
        onCancel={() => setStopping(false)}
        onConfirm={() => update.mutate({ id: a.id, status: "cancelled" }, { onSuccess: () => setStopping(false) })}
      >
        {t("protocol.stop.body")}
      </ConfirmDialog>
    </section>
  );
}

function VideoStepName({ videoId }: { videoId: string }) {
  const t = useT();
  const { locale } = usePrefs();
  const v = useVideo(videoId, locale);
  return (
    <>
      <span className="step__name">▶ {v.data?.title ?? t("common.loading")}</span>
      <span className="app-muted">{[t("step.video"), v.data ? formatDuration(v.data.duration_s) : null].filter(Boolean).join(" · ")}</span>
    </>
  );
}

/**
 * Who a template is for, and making it general (ADR 0034).
 *
 * A template made in an organisation is private to that organisation. Its maker may put it forward to be made
 * general; the system admin approves it, declines it or asks for changes in writing. This file has the maker's side
 * (the tick box and where it stands), the admin's side (the decision), and the notes both write.
 */
import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { GeneralStatus, TemplateDetail, TemplateReviewNote, TemplateSummary } from "@emb/contracts";
import { Alert, Button, Card, CheckboxField, Chip, TextAreaField } from "@emb/ui";
import { apiGet, apiSend } from "../../api/http.ts";
import { useT, usePrefs } from "../../i18n/index.tsx";

export function useTemplateReviews(enabled: boolean) {
  const { locale } = usePrefs();
  return useQuery({ queryKey: ["templates", "reviews", locale], queryFn: ({ signal }) => apiGet<{ templates: TemplateSummary[] }>(`/v1/admin/template-reviews?lang=${locale}`, { signal }).then((r) => r.templates), enabled, retry: false });
}

function useNotes(templateId: string) {
  return useQuery({ queryKey: ["template", templateId, "notes"], queryFn: ({ signal }) => apiGet<{ notes: TemplateReviewNote[] }>(`/v1/templates/${templateId}/review-notes`, { signal }).then((r) => r.notes), retry: false });
}

const TONE = { pending: "warning", approved: "success", changes_requested: "warning", declined: "danger" } as const;

/** The chip on a template card: where it stands, or who it is for. */
export function SharingChip({ tpl }: { tpl: Pick<TemplateSummary, "general_status" | "visibility" | "in_my_organization" | "organization_name"> & { clinic_id?: string | null } }) {
  const t = useT();
  if (tpl.clinic_id == null) return <Chip>{tpl.organization_name ? t("sharing.forOrg", { name: tpl.organization_name }) : t("protocols.platform.chip")}</Chip>;
  if (tpl.in_my_organization === false) return <Chip tone="success">{t("sharing.status.approved")}</Chip>;
  if (tpl.general_status) return <Chip tone={TONE[tpl.general_status]}>{t(`sharing.status.${tpl.general_status}`)}</Chip>;
  return <Chip>{t("sharing.private")}</Chip>;
}

/** What was said so far, oldest first, and a box to add to it. */
function Notes({ templateId, canWrite }: { templateId: string; canWrite: boolean }) {
  const t = useT();
  const { locale } = usePrefs();
  const qc = useQueryClient();
  const notes = useNotes(templateId);
  const [text, setText] = useState("");
  const add = useMutation({
    mutationFn: (body: string) => apiSend("POST", `/v1/templates/${templateId}/review-notes`, { body }),
    onSuccess: () => {
      setText("");
      void qc.invalidateQueries({ queryKey: ["template", templateId, "notes"] });
    },
  });
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const list = notes.data ?? [];
  return (
    <div className="sharing-notes">
      {list.length > 0 && (
        <ol className="plainlist sharing-notes__list" aria-label={t("sharing.notes")}>
          {list.map((n) => (
            <li key={n.id} className={n.by_admin ? "sharing-note sharing-note--admin" : "sharing-note"}>
              <p className="sharing-note__who">
                <strong>{n.by_admin ? t("sharing.admin") : (n.author_name ?? "")}</strong> <span className="app-muted">· {when(n.created_at)}</span>
                {n.decision && (
                  <>
                    {" "}
                    <Chip tone={TONE[n.decision]}>{t(`sharing.status.${n.decision}`)}</Chip>
                  </>
                )}
              </p>
              {n.body && <p className="sharing-note__body">{n.body}</p>}
            </li>
          ))}
        </ol>
      )}
      {canWrite && (
        // Not a <form>: this sits inside the template's own form.
        <div className="sharing-notes__form">
          <TextAreaField label={t("sharing.reply")} hint={t("sharing.replyHint")} rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          {add.isError && <p className="emb-field__error">{t("errors.generic")}</p>}
          <Button type="button" variant="secondary" loading={add.isPending} disabled={!text.trim()} onClick={() => text.trim() && add.mutate(text.trim())}>
            {t("sharing.send")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The maker's side: private by default, a tick box to make it general, and where that stands. */
export function SharingCard({ existing, general, onGeneral }: { existing?: TemplateDetail | undefined; general: boolean; onGeneral: (v: boolean) => void }) {
  const t = useT();
  const titleId = useId();
  const status: GeneralStatus | null = existing?.general_status ?? null;
  return (
    <Card as="section" labelledBy={titleId}>
      <h2 id={titleId} className="app-cardtitle">
        {t("sharing.title")}
      </h2>
      <p className="app-muted">{t("sharing.privateLong")}</p>
      <CheckboxField label={t("sharing.makeGeneral")} hint={t("sharing.makeGeneralHint")} checked={general} onChange={(e) => onGeneral(e.target.checked)} />
      {status && general && (
        <Alert tone={status === "declined" ? "danger" : status === "approved" ? "info" : "warning"} title={t(`sharing.status.${status}`)}>
          {t(`sharing.explain.${status}`)}
        </Alert>
      )}
      {status && !general && <p className="emb-field__hint">{t("sharing.takeBack")}</p>}
      {existing && status && <Notes templateId={existing.id} canWrite />}
    </Card>
  );
}

/** The system admin's side: go through the template, then approve it, ask for changes, or decline it. */
export function ReviewPanel({ template, onDone }: { template: TemplateDetail; onDone: () => void }) {
  const t = useT();
  const titleId = useId();
  const qc = useQueryClient();
  const [comment, setComment] = useState("");
  const [needsComment, setNeedsComment] = useState(false);
  const decide = useMutation({
    mutationFn: (decision: Exclude<GeneralStatus, "pending">) => apiSend<{ template: TemplateDetail }>("POST", `/v1/admin/templates/${template.id}/review`, { decision, comment }),
    onSuccess: (r) => {
      setComment("");
      qc.setQueryData(["template", template.id], r.template);
      void qc.invalidateQueries({ queryKey: ["templates"] });
      void qc.invalidateQueries({ queryKey: ["template", template.id, "notes"] });
      onDone();
    },
  });
  const status = template.general_status;
  if (!status) return null;
  const go = (decision: Exclude<GeneralStatus, "pending">) => {
    if (decision === "changes_requested" && !comment.trim()) return setNeedsComment(true);
    setNeedsComment(false);
    decide.mutate(decision);
  };
  return (
    <Card as="section" labelledBy={titleId} className="sharing-review">
      <h2 id={titleId} className="app-cardtitle">
        {t("sharing.review.title")} <Chip tone={TONE[status]}>{t(`sharing.status.${status}`)}</Chip>
      </h2>
      <p className="app-muted">{t("sharing.review.lead", { owner: template.owner_name ?? "", organization: template.organization_name ?? "", clinic: template.clinic_name ?? "" })}</p>
      <Notes templateId={template.id} canWrite={false} />
      <TextAreaField
        label={t("sharing.review.comment")}
        hint={t("sharing.review.commentHint")}
        rows={3}
        maxLength={2000}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        {...(needsComment ? { error: t("sharing.review.commentNeeded") } : {})}
      />
      {decide.isError && <p className="emb-field__error">{t("errors.generic")}</p>}
      <div className="sharing-review__actions">
        <Button type="button" loading={decide.isPending && decide.variables === "approved"} disabled={decide.isPending} onClick={() => go("approved")}>
          {t("sharing.review.approve")}
        </Button>
        <Button type="button" variant="secondary" loading={decide.isPending && decide.variables === "changes_requested"} disabled={decide.isPending} onClick={() => go("changes_requested")}>
          {t("sharing.review.changes")}
        </Button>
        <Button type="button" variant="danger" loading={decide.isPending && decide.variables === "declined"} disabled={decide.isPending} onClick={() => go("declined")}>
          {t("sharing.review.decline")}
        </Button>
      </div>
    </Card>
  );
}

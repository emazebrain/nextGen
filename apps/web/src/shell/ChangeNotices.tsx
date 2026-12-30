/**
 * One-time messages: "the system admin changed a template (or a video) you use, and some of your protocols changed
 * with it" (ADR 0033). Shown once, the next time the person opens the app; "Got it" marks them seen. They name the
 * template or video and give a count, never a patient.
 */
import { useEffect, useId, useRef } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@emb/ui";
import { apiGet, apiSend } from "../api/http.ts";
import { useT } from "../i18n/index.tsx";

export interface ChangeNotice {
  id: string;
  kind: "template_changed" | "video_changed" | "video_removed" | "template_approved" | "template_changes_requested" | "template_declined" | "protocol_edited" | "patients_need_therapist" | "patient_deletion_requested" | "patient_deletion_approved" | "patient_deletion_declined";
  subject: string;
  protocols: number;
  templates?: number;
  created_at: string;
}

export function ChangeNotices() {
  const t = useT();
  const qc = useQueryClient();
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const q = useQuery({ queryKey: ["change-notices"], queryFn: ({ signal }) => apiGet<{ notices: ChangeNotice[] }>("/v1/notices", { signal }).then((r) => r.notices), staleTime: 5 * 60_000, retry: false });
  const seen = useMutation({
    mutationFn: (ids: string[]) => apiSend("POST", "/v1/notices/seen", { ids }),
    // Gone from the screen at once, whether or not the server has answered: it must never come back in a loop.
    onMutate: () => qc.setQueryData(["change-notices"], []),
  });
  const notices = q.data ?? [];
  const open = notices.length > 0;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const done = () => seen.mutate(notices.map((n) => n.id));
  return (
    <dialog
      ref={ref}
      className="emb-dialog change-notices"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        done();
      }}
    >
      <h2 id={titleId} className="emb-dialog__title">
        {t(notices.some((n) => n.kind === "protocol_edited") ? "notices.titlePlain" : "notices.title", { count: notices.length })}
      </h2>
      {open && (
        <ul className="plainlist change-notices__list">
          {notices.map((n) => (
            <li key={n.id}>
              <p className="change-notices__what">{n.kind === "patients_need_therapist" ? t("notices.patients_need_therapist", { count: n.protocols }) : t(`notices.${n.kind}`, { name: n.subject })}</p>
              {n.kind === "patients_need_therapist" && <p className="app-muted">{t("notices.needTherapistWhy", { name: n.subject })}</p>}
              {n.kind === "template_changed" && <p className="app-muted">{t("notices.protocols", { count: n.protocols })} {t("notices.kept")}</p>}
              {n.kind === "protocol_edited" && <p className="app-muted">{t("notices.protocolEditedWhat", { count: n.protocols })}</p>}
              {n.kind === "video_changed" && <p className="app-muted">{t("notices.videoUses", { count: n.protocols })}</p>}
              {n.kind.startsWith("template_") && n.kind !== "template_changed" && <p className="app-muted">{t("notices.templateAnswer")}</p>}
              {n.kind === "video_removed" && (
                <p className="app-muted">
                  {n.protocols > 0 && <>{t("notices.removedProtocols", { count: n.protocols })}. </>}
                  {(n.templates ?? 0) > 0 && <>{t("notices.removedTemplates", { count: n.templates ?? 0 })}. </>}
                  {t("notices.removedKept")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="emb-dialog__actions">
        <Link to={notices.every((n) => n.kind.startsWith("template_") && n.kind !== "template_changed") ? "/protocols" : "/patients"} className="app-textlink" onClick={done}>
          {t(notices.every((n) => n.kind.startsWith("template_") && n.kind !== "template_changed") ? "notices.lookTemplates" : "notices.look")}
        </Link>
        <Button onClick={done}>{t("notices.gotIt")}</Button>
      </div>
    </dialog>
  );
}

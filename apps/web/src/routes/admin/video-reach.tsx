/**
 * "This change reaches…" for a video the system admin is about to change or delete (ADR 0033): how many templates
 * and patient protocols use it, what will happen to them, and the choice to email the people affected.
 */
import { useEffect, useState } from "react";
import { CheckboxField, ConfirmDialog } from "@emb/ui";
import type { VideoImpact } from "../../api/queries.ts";
import { useT } from "../../i18n/index.tsx";

export const videoInUse = (i: VideoImpact | null | undefined): boolean => !!i && i.templates + i.not_started + i.in_progress > 0;

export function VideoReachDialog({ impact, what, title, busy, onCancel, onConfirm }: { impact: VideoImpact | null; what: "edit" | "delete"; title: string; busy: boolean; onCancel: () => void; onConfirm: (notify: boolean) => void }) {
  const t = useT();
  const [notify, setNotify] = useState(false);
  // Each time it opens the box starts unticked: an email is always a fresh decision.
  useEffect(() => {
    if (impact) setNotify(false);
  }, [impact]);
  const protocols = impact ? impact.not_started + impact.in_progress : 0;
  return (
    <ConfirmDialog
      open={!!impact}
      {...(what === "delete" ? { tone: "danger" as const } : {})}
      title={t(what === "delete" ? "videos.reach.deleteTitle" : "videos.reach.editTitle", { title })}
      confirmLabel={t(what === "delete" ? "videos.delete.confirm" : "videos.reach.save")}
      cancelLabel={t("common.cancel")}
      busy={busy}
      onCancel={onCancel}
      onConfirm={() => onConfirm(notify)}
    >
      {impact && (
        <div className="builder-reach">
          <p>{t("videos.reach.lead", { protocols, templates: impact.templates, clinics: impact.clinics })}</p>
          <ul>
            {what === "delete" ? (
              <>
                {protocols > 0 && <li>{t("videos.reach.deleteProtocols", { count: protocols })}</li>}
                {impact.templates > 0 && <li>{t("videos.reach.deleteTemplates", { count: impact.templates })}</li>}
                <li>{t("videos.reach.deleteHistory")}</li>
              </>
            ) : (
              <li>{t("videos.reach.editProtocols", { count: protocols })}</li>
            )}
          </ul>
          <p className="app-muted">{t("videos.reach.message")}</p>
          <CheckboxField label={t("builder.reach.notify")} hint={t("videos.reach.notifyHint")} checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        </div>
      )}
    </ConfirmDialog>
  );
}

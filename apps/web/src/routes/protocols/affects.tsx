/**
 * Before an edit of a template is saved: every patient who has it running, by name, and what the edit does to their
 * therapy (ADR 0066). Saving changes it for all of them; the only other choice is to cancel.
 */
import { Alert, Chip, ConfirmDialog } from "@emb/ui";
import type { TemplateReach } from "@emb/contracts";
import { useT } from "../../i18n/index.tsx";
import { fullName } from "../shared.tsx";

export const patientsIn = (r: TemplateReach): number => new Set(r.protocols.map((p) => p.patient_id)).size;

export function AffectsDialog({ reach, name, changed, busy, onCancel, onConfirm }: { reach: TemplateReach | null; name: string; changed: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const t = useT();
  const count = reach ? patientsIn(reach) : 0;
  return (
    <ConfirmDialog
      open={!!reach}
      title={t("builder.affects.title", { count })}
      confirmLabel={t("builder.affects.save", { count })}
      cancelLabel={t("common.cancel")}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      {reach && (
        <div className="builder-reach">
          {changed && <Alert tone="warning">{t("builder.affects.changed")}</Alert>}
          <p>{t("builder.affects.lead", { count, name })}</p>
          {/* Scrolls when long, so the buttons stay in view; focusable so the keyboard can scroll it. */}
          <ul className="affects-list" aria-label={t("builder.affects.list")} tabIndex={0}>
            {reach.protocols.map((p) => (
              <li key={p.assignment_id}>
                <span className="affects-list__who">
                  <bdi>{fullName(p)}</bdi>
                  <Chip>{t("builder.affects.place", { s: p.setting })}</Chip>
                  {p.status === "paused" && <Chip tone="warning">{t("protocol.paused")}</Chip>}
                </span>
                {p.differs && <span className="affects-list__note">{t("builder.affects.differs")}</span>}
                {p.session_open && <span className="affects-list__note">{t("builder.affects.open")}</span>}
              </li>
            ))}
          </ul>
          <p className="app-muted">{t("builder.affects.kept")}</p>
          {reach.others > 0 && <p className="app-muted">{t("builder.affects.others", { count: reach.others })}</p>}
        </div>
      )}
    </ConfirmDialog>
  );
}

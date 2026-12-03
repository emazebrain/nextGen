/**
 * Deleting a staff member for good, in three steps (ADR 0035): the Delete button; what deleting does and cannot be
 * undone; then typing the person's email address to confirm. Used by the system admin's, the organisation admin's
 * and the clinic manager's staff lists. The server decides who may delete whom and checks the typed address again.
 */
import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { Alert, Button, MazeLoader, SelectField, TextField } from "@emb/ui";
import { ApiError, apiGet, apiSend } from "../api/http.ts";
import { useT } from "../i18n/index.tsx";

interface Impact {
  patients: number;
  clinics: number;
  message_threads: number;
  tablets: number;
  last_manager_of: number;
}
interface Loaded {
  user: { email: string; full_name: string };
  impact: Impact;
  /** Therapists of the same clinics who could take over this person's patients. */
  handover?: { id: string; full_name: string; patients: number }[];
}

/** Step one: the button. It opens the rest. */
export function DeleteUserButton({ user, onDeleted, iconOnly = false }: { user: { id: string; full_name: string }; onDeleted: (name: string) => void; iconOnly?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" icon={<Trash2 size={16} aria-hidden="true" />} aria-label={t("deleteUser.buttonFor", { name: user.full_name })} title={t("deleteUser.button")} onClick={() => setOpen(true)}>
        {iconOnly ? undefined : t("deleteUser.button")}
      </Button>
      {open && (
        <DeleteUserDialog
          user={user}
          onClose={() => setOpen(false)}
          onDeleted={() => {
            setOpen(false);
            onDeleted(user.full_name);
          }}
        />
      )}
    </>
  );
}

function DeleteUserDialog({ user, onClose, onDeleted }: { user: { id: string; full_name: string }; onClose: () => void; onDeleted: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hintId = useId();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [refused, setRefused] = useState<"forbidden" | "error" | null>(null);
  const [step, setStep] = useState<2 | 3>(2);
  const [typed, setTyped] = useState("");
  // Who takes over their patients: "" = nobody chosen (the clinic's managers are told instead).
  const [handover, setHandover] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d || d.open) return;
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", ""); // a browser without modal dialogs still shows it
  }, []);
  useEffect(() => {
    let gone = false;
    apiGet<Loaded>(`/v1/staff/${user.id}/deletion`).then(
      (r) => !gone && setLoaded(r),
      (err: unknown) => !gone && setRefused(err instanceof ApiError && err.status === 403 ? "forbidden" : "error"),
    );
    return () => {
      gone = true;
    };
  }, [user.id]);

  const matches = !!loaded && typed.trim().toLowerCase() === loaded.user.email.toLowerCase();
  const remove = async () => {
    if (!matches || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await apiSend("DELETE", `/v1/staff/${user.id}`, { confirm: typed.trim(), ...(handover ? { handover_to: handover } : {}) });
      // Every list that might show the person.
      void qc.invalidateQueries();
      onDeleted();
    } catch (err) {
      setFailed(t(err instanceof ApiError && err.code === "confirm_mismatch" ? "deleteUser.mismatch" : err instanceof ApiError && err.status === 403 ? "deleteUser.notAllowed" : "errors.generic"));
      setBusy(false);
    }
  };
  const i = loaded?.impact;

  return (
    <dialog
      ref={ref}
      className="emb-dialog delete-user"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id={titleId} className="emb-dialog__title">
        {t("deleteUser.title", { name: user.full_name })}
      </h2>
      {refused ? (
        <>
          <Alert tone={refused === "forbidden" ? "warning" : "danger"}>{t(refused === "forbidden" ? "deleteUser.notAllowed" : "errors.generic")}</Alert>
          <div className="emb-dialog__actions">
            <Button variant="secondary" onClick={onClose}>
              {t("common.close")}
            </Button>
          </div>
        </>
      ) : !loaded || !i ? (
        <MazeLoader label={t("common.loading")} />
      ) : step === 2 ? (
        <>
          <p className="delete-user__step">{t("deleteUser.step", { n: 2 })}</p>
          <Alert tone="danger" title={t("deleteUser.permanent")}>
            {t("deleteUser.permanentBody")}
          </Alert>
          <h3 className="delete-user__h">{t("deleteUser.erased")}</h3>
          <ul className="delete-user__list">
            <li>{t("deleteUser.erased.signIn")}</li>
            <li>{t("deleteUser.erased.email")}</li>
            <li>{t("deleteUser.erased.access", { count: i.clinics })}</li>
            {i.patients > 0 && <li>{t("deleteUser.erased.patients", { count: i.patients })}</li>}
            {i.tablets > 0 && <li>{t("deleteUser.erased.tablets", { count: i.tablets })}</li>}
            {i.message_threads > 0 && <li>{t("deleteUser.erased.threads", { count: i.message_threads })}</li>}
            {i.last_manager_of > 0 && <li>{t("deleteUser.erased.lastManager", { count: i.last_manager_of })}</li>}
          </ul>
          {i.patients > 0 && (
            <div className="delete-user__handover">
              <SelectField label={t("deleteUser.handover", { count: i.patients })} aria-describedby={hintId} value={handover} onChange={(e) => setHandover(e.target.value)}>
                <option value="">{t("deleteUser.handoverLater")}</option>
                {(loaded.handover ?? []).map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.full_name}
                  </option>
                ))}
              </SelectField>
              <p id={hintId} className="emb-field__hint">
                {t(handover ? "deleteUser.handoverHint" : "deleteUser.handoverNone")}
              </p>
            </div>
          )}
          <h3 className="delete-user__h">{t("deleteUser.kept")}</h3>
          <p>{t("deleteUser.keptBody", { name: loaded.user.full_name })}</p>
          <p className="app-muted">{t("deleteUser.comeBack")}</p>
          <div className="emb-dialog__actions">
            <Button variant="secondary" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" onClick={() => setStep(3)}>
              {t("deleteUser.continue")}
            </Button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void remove();
          }}
        >
          <p className="delete-user__step">{t("deleteUser.step", { n: 3 })}</p>
          <p>
            {t("deleteUser.typeLead", { name: loaded.user.full_name })} <bdi dir="ltr" className="delete-user__email">{loaded.user.email}</bdi>
          </p>
          <TextField
            label={t("deleteUser.typeLabel")}
            type="text"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            {...(failed ? { error: failed } : {})}
          />
          <div className="emb-dialog__actions">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="danger" loading={busy} disabled={!matches}>
              {t("deleteUser.confirm")}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}

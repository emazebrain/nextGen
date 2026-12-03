/**
 * Deleting a patient's record (ADR 0036). Always started from inside the child's own record, so there is never a
 * question of which child is meant; confirmed by typing the child's full name. Three steps: the menu item; what
 * happens and what is kept; the typed name. A therapist's request waits for a manager; an approved deletion can be
 * cancelled for 30 days and is then closed for good. The record is kept, not erased, unless it was made by mistake
 * and holds nothing.
 */
import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PatientDetail } from "@emb/contracts";
import { Alert, Button, CheckboxField, MazeLoader, TextAreaField, TextField } from "@emb/ui";
import { ApiError, apiGet, apiSend } from "../../api/http.ts";
import { useIntl } from "react-intl";
import { useT } from "../../i18n/index.tsx";
import { fullName } from "../shared.tsx";

export interface DeletionState {
  role: "manager" | "therapist";
  impact: { sessions: number; consents: number; guardians: number; portal_accounts: number; protocols: number; reports: number; messages: number; empty_record: boolean } | null;
  request: { status: "requested" | "approved"; reason: string | null; requested_at: string; closes_on: string | null; requested_by_name: string | null; mine: boolean; closed_for_good: boolean } | null;
}

/** Where the record stands. `data` is undefined for someone who may not ask (a 403), which is not an error here. */
export function usePatientDeletion(patientId: string) {
  return useQuery({
    queryKey: ["patient", patientId, "deletion"],
    queryFn: ({ signal }) =>
      apiGet<DeletionState>(`/v1/patients/${patientId}/deletion`, { signal }).catch((err: unknown) => {
        if (err instanceof ApiError && (err.status === 403 || err.status === 404)) return null;
        throw err;
      }),
    retry: false,
  });
}

/** What is waiting or under way, with what the reader can do about it. */
export function DeletionBanner({ patient, state }: { patient: PatientDetail; state: DeletionState }) {
  const t = useT();
  const intl = useIntl();
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["patient", patient.id] });
    void qc.invalidateQueries({ queryKey: ["patients"] });
  };
  const decide = useMutation({ mutationFn: (approve: boolean) => apiSend("POST", `/v1/patients/${patient.id}/deletion/decide`, { approve }), onSuccess: refresh });
  const cancel = useMutation({ mutationFn: () => apiSend("POST", `/v1/patients/${patient.id}/deletion/cancel`), onSuccess: refresh });
  const r = state.request;
  if (!r) return null;
  const manager = state.role === "manager";
  const date = r.closes_on ? intl.formatDate(new Date(`${r.closes_on}T12:00:00`), { day: "numeric", month: "long", year: "numeric" }) : "";
  const failed = (decide.isError || cancel.isError) && <p className="emb-field__error">{t("errors.generic")}</p>;
  if (r.status === "requested") {
    return (
      <Alert
        tone="warning"
        title={t("delRecord.banner.requested", { name: r.requested_by_name ?? "" })}
        action={
          manager ? (
            <span className="delrecord__actions">
              <Button variant="danger" loading={decide.isPending && decide.variables === true} disabled={decide.isPending} onClick={() => decide.mutate(true)}>
                {t("delRecord.approve")}
              </Button>
              <Button variant="secondary" loading={decide.isPending && decide.variables === false} disabled={decide.isPending} onClick={() => decide.mutate(false)}>
                {t("delRecord.decline")}
              </Button>
            </span>
          ) : undefined
        }
      >
        {r.reason && <p>{t("delRecord.reasonGiven", { reason: r.reason })}</p>}
        <p>{t(manager ? "delRecord.banner.requestedManager" : "delRecord.banner.requestedWaiting")}</p>
        {failed}
      </Alert>
    );
  }
  if (r.closed_for_good) return <Alert tone="info" title={t("delRecord.banner.closed")}>{t("delRecord.banner.closedBody")}</Alert>;
  return (
    <Alert
      tone="warning"
      title={t("delRecord.banner.approved", { date })}
      action={
        manager ? (
          <Button variant="secondary" loading={cancel.isPending} onClick={() => cancel.mutate()}>
            {t("delRecord.cancelDeletion")}
          </Button>
        ) : undefined
      }
    >
      <p>{t("delRecord.banner.approvedBody")}</p>
      {failed}
    </Alert>
  );
}

/** Steps two and three. Step one is the menu item that opens this. */
export function DeletePatientDialog({ patient, state, onClose }: { patient: PatientDetail; state: DeletionState; onClose: () => void }) {
  const t = useT();
  const intl = useIntl();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [step, setStep] = useState<2 | 3>(2);
  const [reason, setReason] = useState("");
  const [mistake, setMistake] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d || d.open) return;
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
  }, []);

  const name = fullName(patient);
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const matches = norm(typed) === norm(name);
  const manager = state.role === "manager";
  const i = state.impact;
  const canErase = manager && !!i?.empty_record;
  const born = intl.formatDate(new Date(`${patient.date_of_birth}T12:00:00`), { day: "numeric", month: "long", year: "numeric" });
  const guardians = patient.guardians.map((g) => g.full_name).join(", ");

  const remove = async () => {
    if (!matches || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      const res = await apiSend<{ status: "requested" | "approved" | "erased" }>("POST", `/v1/patients/${patient.id}/deletion`, { confirm: typed.trim(), reason: reason.trim() || undefined, ...(mistake && canErase ? { mistake: true } : {}) });
      void qc.invalidateQueries({ queryKey: ["patients"] });
      if (res.status === "erased") {
        // Nothing is left to show.
        void navigate("/patients");
      } else {
        // Requested or approved: the record stays on screen, now with a banner saying where it stands.
        void qc.invalidateQueries({ queryKey: ["patient", patient.id] });
        onClose();
      }
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setFailed(t(code === "confirm_mismatch" ? "delRecord.mismatch" : code === "not_empty" ? "delRecord.notEmpty" : code === "already_open" ? "delRecord.alreadyOpen" : "errors.generic"));
      setBusy(false);
    }
  };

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
        {t("delRecord.title", { name })}
      </h2>
      {/* Which child, unmistakably: siblings can share a guardian, and two children can share a name. */}
      <dl className="delrecord__who">
        <div>
          <dt>{t("delRecord.who.name")}</dt>
          <dd>
            <bdi>{name}</bdi>
          </dd>
        </div>
        <div>
          <dt>{t("delRecord.who.born")}</dt>
          <dd>{born}</dd>
        </div>
        {guardians && (
          <div>
            <dt>{t("delRecord.who.guardians")}</dt>
            <dd>
              <bdi>{guardians}</bdi>
            </dd>
          </div>
        )}
      </dl>
      {!i ? (
        <MazeLoader label={t("common.loading")} />
      ) : step === 2 ? (
        <>
          <p className="delete-user__step">{t("deleteUser.step", { n: 2 })}</p>
          <h3 className="delete-user__h">{t("delRecord.happens")}</h3>
          <ul className="delete-user__list">
            {!manager && <li>{t("delRecord.happens.approval")}</li>}
            <li>{t("delRecord.happens.archived")}</li>
            {i.portal_accounts > 0 && <li>{t("delRecord.happens.family", { count: i.portal_accounts })}</li>}
            <li>{t("delRecord.happens.window")}</li>
            <li>{t("delRecord.happens.forGood")}</li>
          </ul>
          <h3 className="delete-user__h">{t("deleteUser.kept")}</h3>
          <p>{t("delRecord.kept", { sessions: i.sessions, consents: i.consents, reports: i.reports })}</p>
          <TextAreaField label={t("delRecord.reason")} hint={t("delRecord.reasonHint")} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          {canErase && <CheckboxField label={t("delRecord.mistake")} hint={t("delRecord.mistakeHint")} checked={mistake} onChange={(e) => setMistake(e.target.checked)} />}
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
          {mistake && canErase && <Alert tone="danger" title={t("deleteUser.permanent")}>{t("delRecord.erasePermanent")}</Alert>}
          <p>{t("delRecord.typeLead")}</p>
          <TextField label={t("delRecord.typeLabel")} type="text" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} {...(failed ? { error: failed } : {})} />
          <div className="emb-dialog__actions">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="danger" loading={busy} disabled={!matches}>
              {t(mistake && canErase ? "delRecord.confirmErase" : manager ? "delRecord.confirmClose" : "delRecord.confirmAsk")}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}

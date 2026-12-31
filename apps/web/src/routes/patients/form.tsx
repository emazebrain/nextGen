/**
 * Add or edit a patient (design doc §5.3): name and date of birth are enough;
 * everything else is optional and tucked under "More details". The same zod
 * schema the API uses checks the form before it is sent.
 */
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { useIntl } from "react-intl";
import { OPK_SPEEDS, speedNeedsConfirmation } from "@emb/opk";
import { createPatient, isAdult, LOCALES, SEXES, HANDEDNESS, type CreatePatient, type Locale } from "@emb/contracts";
import { TONE_AGE_GROUPS } from "@emb/tones";
import { Alert, Button, Card, CheckboxField, MazeLoader, PageHeader, SelectField, TextAreaField, TextField } from "@emb/ui";
import { ApiError, apiSend } from "../../api/http.ts";
import { useCreatePatient, useMe, usePatient, useStaff, useUpdatePatient, type PatientDetail } from "../../api/queries.ts";
import { useT, usePrefs, type MessageId } from "../../i18n/index.tsx";
import { useClinic } from "../../lib/clinic.tsx";
import { useTitle } from "../../lib/title.ts";
import { fullName, LoadError } from "../shared.tsx";
import { NeedsConnection, useNeedsConnection } from "../../device/OfflineBanner.tsx";

type Draft = {
  given_name: string;
  family_name: string;
  date_of_birth: string;
  preferred_locale: Locale;
  sex: string;
  handedness: string;
  alert: string;
  colour_vision_deficiency: boolean;
  therapist_id: string;
  tones_enabled: boolean;
  music_enabled: boolean;
  work_side: "" | "left" | "right";
  tone_age_group: string;
  /** For a patient of 18 or over: a legal guardian approves; unticked, the patient does (ADR 0043). */
  needs_guardian: boolean;
  /** The patient's own email address, when they answer for themself. */
  email: string;
  /** OPK speed in Hz ("" = off), whether a speed above 3 Hz was confirmed on this form, and the fixation object. */
  opk_speed: string;
  opk_confirmed: boolean;
  opk_fixation: boolean;
  /** Resilience: the level the games of this patient's protocols start at ("" = the protocol's own). */
  difficulty_level: string;
};
type Errors = Partial<Record<keyof Draft | "form", MessageId>>;

const messageFor = (path: string): MessageId =>
  path === "date_of_birth" ? "errors.dob" : path === "email" ? "errors.email" : path === "phone" ? "errors.phone" : "errors.required";

export function issuesToErrors(issues: Array<{ path: string | PropertyKey[] }>): Errors {
  const out: Errors = {};
  for (const i of issues) {
    const path = Array.isArray(i.path) ? String(i.path[0] ?? "") : String(i.path).split(".")[0]!;
    if (path && !(path in out)) (out as Record<string, MessageId>)[path] = messageFor(path);
  }
  return out;
}

export function NewPatientPage() {
  return <PatientFormPage />;
}

export function EditPatientPage() {
  const { id = "" } = useParams();
  const patient = usePatient(id);
  const t = useT();
  if (patient.isPending) return <MazeLoader label={t("common.loading")} />;
  if (patient.isError) return <LoadError error={patient.error} retry={() => void patient.refetch()} />;
  return <PatientFormPage existing={patient.data} />;
}

function PatientFormPage({ existing }: { existing?: PatientDetail }) {
  const offline = useNeedsConnection();
  const t = useT();
  const navigate = useNavigate();
  const { locale } = usePrefs();
  const { clinicId, isManager } = useClinic();
  const me = useMe();
  const staff = useStaff(clinicId, isManager && !existing);
  const create = useCreatePatient();
  const update = useUpdatePatient(existing?.id ?? "");
  const intl = useIntl();
  const [errors, setErrors] = useState<Errors>({});
  const [duplicate, setDuplicate] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => ({
    given_name: existing?.given_name ?? "",
    family_name: existing?.family_name ?? "",
    date_of_birth: existing?.date_of_birth ?? "",
    preferred_locale: existing?.preferred_locale ?? (locale as Locale),
    sex: existing?.sex ?? "",
    handedness: existing?.handedness ?? "",
    alert: existing?.alert ?? "",
    colour_vision_deficiency: existing?.colour_vision_deficiency ?? false,
    therapist_id: "",
    tones_enabled: (existing as unknown as { tones_enabled?: boolean })?.tones_enabled ?? false,
    music_enabled: (existing as unknown as { music_enabled?: boolean })?.music_enabled ?? false,
    work_side: existing?.work_side ?? "",
    tone_age_group: String((existing as unknown as { tone_age_group?: number | null })?.tone_age_group ?? ""),
    // A new adult patient answers for themself unless the box is ticked; an existing patient keeps what is recorded.
    needs_guardian: existing?.needs_guardian ?? false,
    email: existing?.email ?? "",
    opk_speed: existing?.opk_speed_hz ? String(existing.opk_speed_hz) : "",
    opk_confirmed: false,
    opk_fixation: existing?.opk_fixation ?? false,
    difficulty_level: existing?.difficulty_level ? String(existing.difficulty_level) : "",
  }));
  const title = existing ? t("patientForm.editTitle") : t("patientForm.newTitle");
  useTitle(title);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
    if (duplicate && (k === "given_name" || k === "family_name" || k === "date_of_birth")) setDuplicate(false);
  };

  const therapists = (staff.data ?? []).filter((s) => s.roles.includes("therapist"));
  // Managers pick the primary therapist: themselves if they also treat patients, else the first therapist.
  const chosenTherapist = isManager && !existing
    ? draft.therapist_id || (therapists.some((s) => s.id === me.data?.user.id) ? me.data!.user.id : (therapists[0]?.id ?? ""))
    : "";
  const busy = create.isPending || update.isPending;
  const adult = isAdult(draft.date_of_birth);
  // Under 18 a guardian is always needed, whatever the box said before the date of birth was typed.
  const ownConsent = adult && !draft.needs_guardian;

  // A speed above 3 Hz is confirmed by the person who sets it; the same speed saved again keeps its confirmation.
  const opkHz = draft.opk_speed ? Number(draft.opk_speed) : null;
  // A speed set before the range became 0.5–4 Hz (ADR 0071) stays in this patient's list, so saving does not change it.
  const opkStored = existing?.opk_speed_hz ?? null;
  const opkSpeeds = opkStored === null || OPK_SPEEDS.includes(opkStored) ? OPK_SPEEDS : [...OPK_SPEEDS, opkStored];
  const opkNeedsConfirm = speedNeedsConfirmation(opkHz) && opkHz !== (existing?.opk_speed_hz ?? null);

  const submit = async (e: FormEvent, allowDuplicate = false) => {
    e.preventDefault();
    if (opkNeedsConfirm && !draft.opk_confirmed) {
      setErrors({ opk_confirmed: "patientForm.opkConfirmNeeded", form: "errors.fieldsInvalid" });
      requestAnimationFrame(() => document.getElementById("pf-opk-confirm")?.focus());
      return;
    }
    const body: CreatePatient = {
      clinic_id: existing?.clinic_id ?? clinicId ?? "",
      given_name: draft.given_name,
      family_name: draft.family_name,
      date_of_birth: draft.date_of_birth,
      preferred_locale: draft.preferred_locale,
      sex: (draft.sex || null) as CreatePatient["sex"],
      handedness: (draft.handedness || null) as CreatePatient["handedness"],
      alert: draft.alert.trim() || null,
      colour_vision_deficiency: draft.colour_vision_deficiency,
      ...(ownConsent ? { needs_guardian: false, email: draft.email.trim() } : adult || existing ? { needs_guardian: true } : {}),
      ...(chosenTherapist ? { therapist_id: chosenTherapist } : {}),
      ...(allowDuplicate ? { allow_duplicate: true } : {}),
    };
    const parsed = createPatient.safeParse(body);
    if (!parsed.success) {
      setErrors({ ...issuesToErrors(parsed.error.issues), form: "errors.fieldsInvalid" });
      requestAnimationFrame(() => (document.querySelector('[aria-invalid="true"]') as HTMLElement | null)?.focus());
      return;
    }
    setErrors({});
    const sound = {
      work_side: draft.work_side || null,
      tones_enabled: draft.tones_enabled,
      music_enabled: draft.music_enabled,
      tone_age_group: draft.tone_age_group ? Number(draft.tone_age_group) : null,
      opk_speed_hz: opkHz,
      ...(opkNeedsConfirm ? { opk_speed_confirmed: true } : {}),
      opk_fixation: draft.opk_fixation,
      difficulty_level: draft.difficulty_level ? Number(draft.difficulty_level) : null,
    };
    try {
      if (existing) {
        const { clinic_id: _c, therapist_id: _t, allow_duplicate: _a, ...patch } = parsed.data;
        await update.mutateAsync({ ...patch, ...sound });
        navigate(`/patients/${existing.id}`, { state: { flash: "saved" } });
      } else {
        const { id } = await create.mutateAsync(parsed.data);
        // The side and sound settings are saved right after: the child exists by now, so a failure here must not
        // look like the child was not added.
        if (sound.work_side || sound.tones_enabled || sound.music_enabled || sound.opk_speed_hz || sound.opk_fixation || sound.difficulty_level) await apiSend("PATCH", `/v1/patients/${id}`, sound).catch(() => undefined);
        navigate(`/patients/${id}`, { state: { flash: ownConsent ? "createdSelf" : "created" } });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "possible_duplicate") setDuplicate(true);
      else if (err instanceof ApiError && err.code === "clinic_restricted") setErrors({ form: "account.blocked.patients" });
      else if (err instanceof ApiError && err.code === "patient_email_required") setErrors({ email: "errors.email", form: "errors.fieldsInvalid" });
      else if (err instanceof ApiError && err.code === "guardian_email_taken") setErrors({ email: "patientForm.emailTaken", form: "errors.fieldsInvalid" });
      else if (err instanceof ApiError && err.code === "not_adult") setErrors({ date_of_birth: "patientForm.notAdult", form: "errors.fieldsInvalid" });
      else if (err instanceof ApiError && err.status === 400) setErrors({ ...issuesToErrors(err.issues), form: "errors.fieldsInvalid" });
      else if (err instanceof ApiError && err.status === 403) setErrors({ form: "errors.forbidden" });
      else setErrors({ form: err instanceof ApiError && err.status === 0 ? "errors.network" : "errors.generic" });
    }
  };

  const err = (k: keyof Draft) => (errors[k] ? t(errors[k]!) : undefined);
  const backTo = existing ? `/patients/${existing.id}` : "/patients";

  return (
    <div className="app-page app-page--narrow">
      <Link to={backTo} className="app-textlink app-back">
        <ArrowLeft size={18} aria-hidden="true" className="emb-flip-rtl" />
        {existing ? <bdi>{fullName(existing)}</bdi> : t("patient.back")}
      </Link>
      <PageHeader title={title} description={existing ? undefined : t("patientForm.intro")} />
      <Card>
        <form className="pform" onSubmit={(e) => void submit(e)} noValidate>
          {errors.form && <Alert tone="danger">{t(errors.form)}</Alert>}
          {duplicate && (
            <Alert
              tone="warning"
              title={t("patientForm.duplicate.title")}
              action={
                <Button variant="secondary" onClick={(e) => void submit(e as unknown as FormEvent, true)} loading={busy}>
                  {t("patientForm.duplicate.action")}
                </Button>
              }
            >
              {t("patientForm.duplicate.body")}
            </Alert>
          )}
          <div className="pform__row">
            <TextField label={t("patientForm.givenName")} name="given_name" autoComplete="off" value={draft.given_name} onChange={(e) => set("given_name", e.target.value)} error={err("given_name")} />
            <TextField label={t("patientForm.familyName")} name="family_name" autoComplete="off" value={draft.family_name} onChange={(e) => set("family_name", e.target.value)} error={err("family_name")} />
          </div>
          <div className="pform__row">
            <TextField
              label={t("patientForm.dob")}
              name="date_of_birth"
              type="date"
              max={new Date().toISOString().slice(0, 10)}
              value={draft.date_of_birth}
              onChange={(e) => set("date_of_birth", e.target.value)}
              error={err("date_of_birth")}
            />
            <SelectField label={t("patientForm.language")} name="preferred_locale" value={draft.preferred_locale} onChange={(e) => set("preferred_locale", e.target.value as Locale)}>
              {LOCALES.map((l) => (
                <option key={l} value={l} lang={l}>
                  {t(`language.${l}`)}
                </option>
              ))}
            </SelectField>
          </div>
          {/* 18 or over: a guardian is needed only when the clinic says so (ADR 0043). */}
          {adult && (
            <>
              <CheckboxField label={t("patientForm.needsGuardian")} hint={t("patientForm.needsGuardianHint")} checked={draft.needs_guardian} onChange={(e) => set("needs_guardian", e.target.checked)} />
              {ownConsent && (
                <TextField
                  label={t("patientForm.email")}
                  hint={t("patientForm.emailHint")}
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  dir="ltr"
                  required
                  value={draft.email}
                  onChange={(e) => set("email", e.target.value)}
                  error={err("email")}
                />
              )}
              {existing && existing.needs_guardian && ownConsent && <Alert tone="warning">{t("patientForm.toOwnConsent")}</Alert>}
              {existing && !existing.needs_guardian && draft.needs_guardian && <Alert tone="warning">{t("patientForm.toGuardian")}</Alert>}
            </>
          )}
          {isManager && !existing && (
            <SelectField label={t("patientForm.therapist")} name="therapist_id" value={chosenTherapist} onChange={(e) => set("therapist_id", e.target.value)}>
              {therapists.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                </option>
              ))}
            </SelectField>
          )}
          <details className="pform__more" open={!!existing}>
            <summary>{t("patientForm.more")}</summary>
            <div className="pform__moreBody">
              <div className="pform__row">
                <SelectField label={t("patientForm.sex")} name="sex" value={draft.sex} onChange={(e) => set("sex", e.target.value)}>
                  <option value="">{t("common.notSet")}</option>
                  {SEXES.map((s) => (
                    <option key={s} value={s}>
                      {t("patientForm.sexValue", { sex: s })}
                    </option>
                  ))}
                </SelectField>
                <SelectField label={t("patientForm.handedness")} name="handedness" value={draft.handedness} onChange={(e) => set("handedness", e.target.value)}>
                  <option value="">{t("common.notSet")}</option>
                  {HANDEDNESS.map((h) => (
                    <option key={h} value={h}>
                      {t("patientForm.handValue", { hand: h })}
                    </option>
                  ))}
                </SelectField>
              </div>
              <TextAreaField label={t("patientForm.alert")} hint={t("patientForm.alertHint")} name="alert" maxLength={500} rows={2} value={draft.alert} onChange={(e) => set("alert", e.target.value)} />
              <CheckboxField label={t("patientForm.cvd")} hint={t("patientForm.cvdHint")} checked={draft.colour_vision_deficiency} onChange={(e) => set("colour_vision_deficiency", e.target.checked)} />
              {/* One choice for the child; tones and music both follow it (ADR 0039). */}
              <SelectField label={t("patientForm.side")} name="work_side" value={draft.work_side} onChange={(e) => set("work_side", e.target.value as Draft["work_side"])} aria-describedby="pf-side-hint">
                <option value="">{t("common.notSet")}</option>
                <option value="right">{t("patientForm.sideValue", { side: "right" })}</option>
                <option value="left">{t("patientForm.sideValue", { side: "left" })}</option>
              </SelectField>
              <p id="pf-side-hint" className="emb-field__hint">{t("patientForm.sideHint")}</p>
              {!draft.work_side && (draft.music_enabled || draft.tones_enabled) && <Alert tone="warning">{t("patientForm.sideNeeded")}</Alert>}
              <CheckboxField label={t("patientForm.music")} hint={t("patientForm.musicHint")} checked={draft.music_enabled} onChange={(e) => set("music_enabled", e.target.checked)} />
              <CheckboxField label={t("patientForm.tones")} hint={t("patientForm.tonesHint")} checked={draft.tones_enabled} onChange={(e) => set("tones_enabled", e.target.checked)} />
              {draft.tones_enabled && (
                <SelectField label={t("patientForm.toneAgeGroup")} name="tone_age_group" value={draft.tone_age_group} onChange={(e) => set("tone_age_group", e.target.value)}>
                  <option value="">{t("patientForm.toneAgeGroupAuto")}</option>
                  {TONE_AGE_GROUPS.map((g) => (
                    <option key={g.id} value={String(g.id)}>{g.label}</option>
                  ))}
                </SelectField>
              )}
              <fieldset className="stepedit__fieldset">
                <legend className="emb-field__label">{t("patientForm.opkSection")}</legend>
                <SelectField
                  label={t("patientForm.opkSpeed")}
                  name="opk_speed"
                  value={draft.opk_speed}
                  onChange={(e) => setDraft((d) => ({ ...d, opk_speed: e.target.value, opk_confirmed: false }))}
                  aria-describedby="pf-opk-hint"
                >
                  <option value="">{t("patientForm.opkOff")}</option>
                  {opkSpeeds.map((hz) => (
                    <option key={hz} value={String(hz)}>
                      {t("patientForm.opkHz", { hz })}
                    </option>
                  ))}
                </SelectField>
                <p id="pf-opk-hint" className="emb-field__hint">{t(opkHz === null ? "patientForm.opkOffHint" : opkHz === 0.5 ? "patientForm.opkSpeedHintHalf" : "patientForm.opkSpeedHint", { hz: opkHz ?? 0 })}</p>
                {opkNeedsConfirm && (
                  <Alert tone="warning">
                    <CheckboxField
                      id="pf-opk-confirm"
                      label={t("patientForm.opkConfirm", { hz: opkHz ?? 0 })}
                      hint={t("patientForm.opkConfirmHint")}
                      checked={draft.opk_confirmed}
                      onChange={(e) => set("opk_confirmed", e.target.checked)}
                      aria-invalid={errors.opk_confirmed ? true : undefined}
                    />
                    {errors.opk_confirmed && <p className="emb-field__error" role="alert">{t(errors.opk_confirmed)}</p>}
                  </Alert>
                )}
                {!opkNeedsConfirm && speedNeedsConfirmation(opkHz) && existing?.opk_speed_confirmed_at && (
                  <p className="app-muted">
                    {t("patientForm.opkConfirmedBy", {
                      name: existing.opk_speed_confirmed_by_name ?? "—",
                      date: intl.formatDate(new Date(existing.opk_speed_confirmed_at), { day: "numeric", month: "long", year: "numeric" }),
                    })}
                  </p>
                )}
                <CheckboxField label={t("patientForm.opkFixation")} hint={t("patientForm.opkFixationHint")} checked={draft.opk_fixation} onChange={(e) => set("opk_fixation", e.target.checked)} />
              </fieldset>
              <fieldset className="stepedit__fieldset">
                <legend className="emb-field__label">{t("patientForm.resilienceSection")}</legend>
                <SelectField label={t("patientForm.difficultyLevel")} name="difficulty_level" value={draft.difficulty_level} onChange={(e) => set("difficulty_level", e.target.value)} aria-describedby="pf-level-hint">
                  <option value="">{t("common.notSet")}</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={String(n)}>
                      {n}
                    </option>
                  ))}
                </SelectField>
                <p id="pf-level-hint" className="emb-field__hint">{t("patientForm.difficultyLevelHint")}</p>
                <SelectField label={t("patientForm.tbt")} name="tbt" value="" disabled aria-describedby="pf-tbt-hint" onChange={() => undefined}>
                  <option value="">{t("patientForm.tbtSoon")}</option>
                </SelectField>
                <p id="pf-tbt-hint" className="emb-field__hint">{t("patientForm.tbtHint")}</p>
              </fieldset>
            </div>
          </details>
          <div className="pform__actions">
            <Link to={backTo} className="emb-btn emb-btn--secondary">
              {t("common.cancel")}
            </Link>
            {offline && <NeedsConnection />}
            <Button type="submit" loading={busy} disabled={offline}>
              {existing ? t("patientForm.submitEdit") : t("patientForm.submitNew")}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

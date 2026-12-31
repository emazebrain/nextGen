/**
 * Patients, guardians and consent (design doc §5.3, §11.3). These schemas
 * validate API input and type the app's forms, so both sides agree.
 */
import { z } from "zod";

export const LOCALES = ["he", "en", "ar", "ru", "fr", "es", "zh"] as const;
export const SEXES = ["female", "male", "other", "undisclosed"] as const;
export const HANDEDNESS = ["left", "right", "mixed"] as const;
export const RELATIONSHIPS = ["mother", "father", "parent", "grandparent", "legal_guardian", "foster_parent", "other"] as const;
/** "treatment" is the legal record's word; the UI calls it "clinic sessions". */
export const CONSENT_PURPOSES = ["treatment", "home_program", "messaging", "research_deidentified"] as const;
export const PATIENT_STATUSES = ["pending_consent", "consent_legacy", "active", "inactive", "discharged"] as const;

/** Bumped whenever the consent wording changes; stored on every consent row. */
export const CONSENT_POLICY_VERSION = "draft-2026-10";

export type Locale = (typeof LOCALES)[number];
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];
export type PatientStatus = (typeof PATIENT_STATUSES)[number];
export type Relationship = (typeof RELATIONSHIPS)[number];
/** The patient's own record among the guardians: an adult who answers for themself (ADR 0043). Never chosen in a form. */
export const SELF = "self" as const;

/** 18 or over on a given day ("YYYY-MM-DD", default today): old enough to answer for themself. */
export function isAdult(dateOfBirth: string, today: string = new Date().toLocaleDateString("en-CA")): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!m) return false;
  return `${Number(m[1]) + 18}-${m[2]}-${m[3]}` <= today;
}

const name = z.string().trim().min(1).max(100);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/** A date of birth: a real calendar date, not in the future, child or adult up to 120 years. */
export const dateOfBirth = isoDate.refine((s) => {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  const valid = dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  const now = new Date();
  return valid && dt.getTime() <= now.getTime() && y >= now.getUTCFullYear() - 120;
}, "invalid_date_of_birth");

const emailEarly = z.string().trim().max(254).regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "invalid_email");
/** For a patient aged 18 or over (ADR 0043). */
const adultFields = {
  /** A legal guardian approves and signs in for the patient. Always true under 18; an adult's default is false. */
  needs_guardian: z.boolean().optional(),
  /** The patient's own email address: how they are asked to consent and how they sign in. Required when no guardian is needed. */
  email: emailEarly.nullable().optional(),
};

/** OPK and Resilience settings on the patient (OPK design 2026-12-15; ADR 0044). */
const opkFields = {
  /** OPK speed in Hz (objects crossing the centre each second). null = OPK is off for this patient.
   * New speeds go up to 4 (ADR 0071); the API takes a faster one only when it is the speed the patient already has. */
  opk_speed_hz: z.number().multipleOf(0.5).min(0.5).max(10).nullable().optional(),
  /** Sent as true when the speed is above 3 Hz: the person saving confirms they chose it knowingly. */
  opk_speed_confirmed: z.boolean().optional(),
  /** A fixation object in the centre of the screen while an OPK plays. */
  opk_fixation: z.boolean().optional(),
  /** Resilience: the level the games of this patient's protocols start at. null = the protocol's own levels. */
  difficulty_level: z.number().int().min(1).max(5).nullable().optional(),
};

const patientFields = {
  given_name: name,
  family_name: name,
  date_of_birth: dateOfBirth,
  preferred_locale: z.enum(LOCALES),
  sex: z.enum(SEXES).nullable().optional(),
  handedness: z.enum(HANDEDNESS).nullable().optional(),
  alert: z.string().trim().max(500).nullable().optional(),
  colour_vision_deficiency: z.boolean().optional(),
};

export const createPatient = z.object({
  clinic_id: uuid,
  ...patientFields,
  /** Primary therapist. Defaults to the creator; only managers may choose someone else. */
  therapist_id: uuid.optional(),
  ...adultFields,
  /** Set after the user has seen the duplicate warning and chose to continue. */
  allow_duplicate: z.boolean().optional(),
});
export type CreatePatient = z.infer<typeof createPatient>;

export const updatePatient = z
  .object({
    ...patientFields,
    /** Therapists may mark a patient inactive or discharged; "active" re-checks consent. */
    status: z.enum(["active", "inactive", "discharged"]),
    /** Override the auto-computed tone age group for this patient (null = use DOB). */
    tone_age_group: z.number().int().min(1).max(20).nullable(),
    /** Enable pulsed background tones during all sessions for this patient. */
    tones_enabled: z.boolean(),
    /** Play background music during all sessions for this patient; the tune follows the child's side. */
    music_enabled: z.boolean(),
    /** The side of the brain this child's sessions work on; tones and music follow it. Null = not chosen (ADR 0039). */
    work_side: z.enum(["left", "right"]).nullable(),
    /** Every legal guardian must consent before sessions can start; off means one is enough (ADR 0037). */
    consent_all_guardians: z.boolean(),
    ...adultFields,
    ...opkFields,
  })
  .partial();
export type UpdatePatient = z.infer<typeof updatePatient>;

export const CONSENT_REQUEST_STATUSES = ["pending", "completed", "cancelled"] as const;
export type ConsentRequestStatus = (typeof CONSENT_REQUEST_STATUSES)[number];

const email = z.string().trim().max(254).regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "invalid_email");
const phone = z.string().trim().regex(/^\+?[0-9 ()-]{6,20}$/, "invalid_phone");

export const guardianFields = z.object({
  full_name: name,
  relationship: z.enum(RELATIONSHIPS),
  is_legal_guardian: z.boolean(),
  email: email.nullable().optional(),
  phone: phone,
  address: z.string().trim().max(500).nullable().optional(),
  preferred_locale: z.enum(LOCALES),
});
export type GuardianInput = z.infer<typeof guardianFields>;

/** Guardian entry for the consent request form (therapist fills this). */
const consentGuardianEntry = z.object({
  full_name: name,
  email: email,
  relationship: z.enum(RELATIONSHIPS),
  phone: phone.nullable().optional(),
  preferred_locale: z.enum(LOCALES),
});

/** Request consent via email: 1 or 2 guardians, or the patient themself when they need no guardian (ADR 0043). */
export const requestConsent = z
  .object({
    guardians: z.array(consentGuardianEntry).max(2).default([]),
    to_patient: z.boolean().optional(),
  })
  .refine((v) => (v.to_patient ? v.guardians.length === 0 : v.guardians.length >= 1), "no_recipient");
export type RequestConsent = z.infer<typeof requestConsent>;

/** Submit consent from the public page (guardian signs). */
export const submitConsent = z.object({
  full_name: name,
  email: email,
  phone: phone.nullable().optional(),
  locale: z.enum(LOCALES),
});
export type SubmitConsent = z.infer<typeof submitConsent>;

export const recordConsent = z.object({
  guardian_id: uuid,
  /** The guardian's typed full name: their signature. */
  signer_name: name,
  /** The language the consent text was shown in. */
  locale: z.enum(LOCALES),
  decisions: z
    .object(Object.fromEntries(CONSENT_PURPOSES.map((p) => [p, z.enum(["granted", "withdrawn"]).optional()])) as Record<ConsentPurpose, z.ZodOptional<z.ZodEnum<{ granted: "granted"; withdrawn: "withdrawn" }>>>)
    .refine((d) => Object.values(d).some(Boolean), "no_decisions"),
});
export type RecordConsent = z.infer<typeof recordConsent>;

// ---- Response shapes

export interface PatientListItem {
  id: string;
  clinic_id: string;
  given_name: string;
  family_name: string;
  date_of_birth: string;
  status: PatientStatus;
  has_alert: boolean;
  archived: boolean;
  /** Names of the therapists the patient is assigned to (current care team), primary first. */
  therapists?: string[];
}

export interface GuardianView {
  id: string;
  full_name: string;
  /** "self": this is the patient's own record (an adult who answers for themself). */
  relationship: Relationship | typeof SELF;
  is_legal_guardian: boolean;
  email: string | null;
  phone: string | null;
  address: string | null;
  preferred_locale: Locale;
  /** True when the guardian has created a parent portal account. */
  has_portal_account: boolean;
  /** True when this guardian's own latest decision on clinic sessions is "granted". */
  consented: boolean;
}

export interface ConsentState {
  purpose: ConsentPurpose;
  decision: "granted" | "withdrawn";
  signed_at: string;
  signer_name: string | null;
  guardian_name: string | null;
  captured_by_name: string | null;
}

export interface PatientDetail {
  id: string;
  clinic_id: string;
  given_name: string;
  family_name: string;
  date_of_birth: string;
  preferred_locale: Locale;
  status: PatientStatus;
  sex: (typeof SEXES)[number] | null;
  handedness: (typeof HANDEDNESS)[number] | null;
  alert: string | null;
  colour_vision_deficiency: boolean;
  archived: boolean;
  can_play: boolean;
  /** Every legal guardian must consent before sessions can start; false means one is enough. */
  consent_all_guardians: boolean;
  /** A legal guardian approves and signs in for the patient; false: an adult patient does so themself (ADR 0043). */
  needs_guardian: boolean;
  /** 18 or over today, by the clinic's calendar. */
  is_adult: boolean;
  /** The patient's own email address, when they answer for themself. */
  email: string | null;
  /** OPK speed in Hz; null = OPK is off for this patient. */
  opk_speed_hz: number | null;
  /** Who confirmed a speed above 3 Hz, and when; null otherwise. */
  opk_speed_confirmed_by_name: string | null;
  opk_speed_confirmed_at: string | null;
  opk_fixation: boolean;
  /** Resilience: the starting level of the games in this patient's protocols; null = not set. */
  difficulty_level: number | null;
  /** The side of the brain this child's sessions work on; tones and music follow it. Null = not chosen. */
  work_side: "left" | "right" | null;
  care_team: Array<{ user_id: string; full_name: string; role: "primary" | "secondary" | "assistant" }>;
  guardians: GuardianView[];
  consents: ConsentState[];
  consent_requests: ConsentRequestView[];
}

export interface ConsentRequestView {
  id: string;
  guardian_id: string;
  guardian_name: string;
  guardian_email: string;
  status: ConsentRequestStatus;
  sent_at: string;
  completed_at: string | null;
}

/** Data returned by the public GET /v1/consent/:token endpoint. */
export interface PublicConsentData {
  clinic_name: string;
  patient_first_name: string;
  guardian_name: string;
  guardian_email: string;
  /** The person asked to sign is the patient (an adult who answers for themself). */
  is_self: boolean;
  locale: Locale;
  policy_version: string;
  purposes: typeof CONSENT_PURPOSES;
}

export interface StaffMember {
  id: string;
  full_name: string;
  email: string;
  roles: string[];
}

/**
 * Email module — invitation emails via Resend HTTP API (spec §Email).
 *
 * Uses Resend's REST API (https://api.resend.com) over HTTPS — no SMTP
 * needed, so it works on Railway and other hosts that block outbound SMTP.
 * Falls back to a no-op mailer when RESEND_API_KEY is not configured, so the
 * API still works in development without email credentials.
 *
 * **No patient data in emails.** The invitation mentions no clinic name, no
 * organization name, and no role — just the platform name and credentials.
 */
import { randomBytes } from "node:crypto";

// ---------------------------------------------------------------------------
// Temporary password generation
// ---------------------------------------------------------------------------

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const ALL = LOWER + UPPER + DIGITS;

/** Generate a random 16-character password with at least one of each class. */
export function generateTempPassword(): string {
  // Start with base64url random bytes, then guarantee all three classes.
  const chars = randomBytes(16).toString("base64url").slice(0, 16).split("");
  // Replace the last three chars to ensure at least one of each class.
  const rb = randomBytes(3);
  chars[chars.length - 3] = LOWER[rb[0]! % LOWER.length]!;
  chars[chars.length - 2] = UPPER[rb[1]! % UPPER.length]!;
  chars[chars.length - 1] = DIGITS[rb[2]! % DIGITS.length]!;
  return chars.join("");
}

// ---------------------------------------------------------------------------
// Mailer
// ---------------------------------------------------------------------------

export interface MailerConfig {
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  // Legacy SMTP vars — kept so createMailer(process.env) doesn't need changes
  // in server.ts. Ignored when RESEND_API_KEY is set.
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURE?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
}

export interface Mailer {
  available: boolean;
  sendInvitation(
    to: string,
    name: string,
    tempPassword: string,
    loginUrl: string,
  ): Promise<boolean>;
  sendConsentRequest(
    to: string,
    clinicName: string,
    consentUrl: string,
    locale: string,
    /** The person asked is the patient (an adult who answers for themself), not a guardian. */
    forSelf?: boolean,
  ): Promise<boolean>;
  sendPasswordReset(
    to: string,
    resetUrl: string,
  ): Promise<boolean>;
  sendPortalInvite(
    to: string,
    clinicName: string,
    portalUrl: string,
    locale: string,
  ): Promise<boolean>;
  /** "Your statement is ready" to a clinic's billing contact: the clinic's name, the month, the amount and the due date only. */
  sendStatementReady?(to: string, info: StatementEmail): Promise<boolean>;
  /** Any other billing message to a clinic's billing contact (account state, new prices). Composed by billingNote. */
  sendBillingNote?(to: string, message: { subject: string; text: string; html: string }): Promise<boolean>;
}

export interface StatementEmail {
  clinicName: string;
  /** "2027-01" */
  month: string;
  /** "EMB-2027-00012" */
  number: string;
  totalCents: number;
  /** "2027-02-15" */
  dueDate: string;
  url: string;
  locale: string;
  /** Which message: the statement is ready (default), a reminder before the due date, overdue, the final notice, or a receipt. */
  kind?: "issued" | "reminder" | "overdue" | "final" | "receipt";
  /** What is left to pay (reminder, overdue, final, receipt). */
  balanceCents?: number;
  /** receipt: the payment received. */
  paidCents?: number;
  /** final: the day from which new patients and protocols may be blocked. "2027-03-08" */
  restrictDate?: string;
}

const RESEND_API_URL = "https://api.resend.com/emails";

export function createMailer(env: MailerConfig): Mailer {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) {
    return {
      available: false,
      async sendInvitation() {
        console.warn("[email] RESEND_API_KEY not configured — invitation email not sent");
        return false;
      },
      async sendConsentRequest() {
        console.warn("[email] RESEND_API_KEY not configured — consent request email not sent");
        return false;
      },
      async sendPasswordReset() {
        console.warn("[email] RESEND_API_KEY not configured — password reset email not sent");
        return false;
      },
      async sendPortalInvite() {
        console.warn("[email] RESEND_API_KEY not configured — portal invite email not sent");
        return false;
      },
      async sendStatementReady() {
        console.warn("[email] RESEND_API_KEY not configured — statement email not sent");
        return false;
      },
      async sendBillingNote() {
        console.warn("[email] RESEND_API_KEY not configured — billing email not sent");
        return false;
      },
    };
  }

  const from = env.EMAIL_FROM ?? "eMazeBrain <onboarding@resend.dev>";

  return {
    available: true,
    async sendInvitation(to, name, tempPassword, loginUrl) {
      try {
        const res = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [to],
            subject: "You've been invited to eMazeBrain",
            text: invitationText(name, tempPassword, loginUrl),
            html: invitationHtml(name, tempPassword, loginUrl),
          }),
        });
        if (!res.ok) {
          const body = await res.text();
          console.error(`[email] Resend API error (${res.status}):`, body);
          return false;
        }
        const data = await res.json();
        console.log("[email] Invitation sent via Resend, id:", (data as { id?: string }).id);
        return true;
      } catch (err) {
        console.error("[email] Failed to send invitation:", err);
        return false;
      }
    },

    async sendConsentRequest(to, clinicName, consentUrl, _locale, forSelf = false) {
      try {
        const res = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [to],
            subject: forSelf ? "Consent requested for your activities" : "Consent requested for your child's activities",
            text: consentRequestText(clinicName, consentUrl, forSelf),
            html: consentRequestHtml(clinicName, consentUrl, forSelf),
          }),
        });
        if (!res.ok) {
          const body = await res.text();
          console.error(`[email] Resend API error (${res.status}):`, body);
          return false;
        }
        const data = await res.json();
        console.log("[email] Consent request sent via Resend, id:", (data as { id?: string }).id);
        return true;
      } catch (err) {
        console.error("[email] Failed to send consent request:", err);
        return false;
      }
    },

    async sendPasswordReset(to, resetUrl) {
      try {
        const res = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [to],
            subject: "Reset your eMazeBrain password",
            text: passwordResetText(resetUrl),
            html: passwordResetHtml(resetUrl),
          }),
        });
        if (!res.ok) {
          const body = await res.text();
          console.error(`[email] Resend API error (${res.status}):`, body);
          return false;
        }
        const data = await res.json();
        console.log("[email] Password reset sent via Resend, id:", (data as { id?: string }).id);
        return true;
      } catch (err) {
        console.error("[email] Failed to send password reset:", err);
        return false;
      }
    },

    async sendPortalInvite(to, clinicName, portalUrl, _locale) {
      try {
        const res = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: [to],
            subject: "You have a new message",
            text: portalInviteText(portalUrl),
            html: portalInviteHtml(portalUrl),
          }),
        });
        if (!res.ok) {
          const body = await res.text();
          console.error(`[email] Resend API error (${res.status}):`, body);
          return false;
        }
        const data = await res.json();
        console.log("[email] Portal invite sent via Resend, id:", (data as { id?: string }).id);
        return true;
      } catch (err) {
        console.error("[email] Failed to send portal invite:", err);
        return false;
      }
    },

    async sendBillingNote(to, m) {
      try {
        const res = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from, to: [to], subject: m.subject, text: m.text, html: m.html }),
        });
        if (!res.ok) {
          console.error(`[email] Resend API error (${res.status}):`, await res.text());
          return false;
        }
        return true;
      } catch (err) {
        console.error("[email] Failed to send billing email:", err);
        return false;
      }
    },

    async sendStatementReady(to, info) {
      try {
        const m = statementMessage(info);
        const res = await fetch(RESEND_API_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from, to: [to], subject: m.subject, text: m.text, html: m.html }),
        });
        if (!res.ok) {
          console.error(`[email] Resend API error (${res.status}):`, await res.text());
          return false;
        }
        return true;
      } catch (err) {
        console.error("[email] Failed to send statement email:", err);
        return false;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Email templates — no patient data, no clinic/org/role info (spec §Email)
// ---------------------------------------------------------------------------

function invitationText(name: string, tempPassword: string, loginUrl: string): string {
  return [
    `Hello ${name},`,
    "",
    "You've been invited to eMazeBrain.",
    "",
    `Your temporary password is: ${tempPassword}`,
    "",
    "Please sign in and change your password immediately:",
    loginUrl,
    "",
    "This password is temporary and must be changed on your first sign-in.",
    "",
    "— The eMazeBrain Team",
  ].join("\n");
}

function invitationHtml(name: string, tempPassword: string, loginUrl: string): string {
  // Simple inline CSS, mobile-friendly. No external resources.
  return `<!DOCTYPE html>
<html dir="ltr" lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f5f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:32px auto;background:#ffffff;border-radius:8px;padding:32px">
<tr><td>
  <h1 style="font-size:20px;margin:0 0 16px">Welcome to eMazeBrain</h1>
  <p style="font-size:15px;line-height:1.5;color:#333">Hello ${escapeHtml(name)},</p>
  <p style="font-size:15px;line-height:1.5;color:#333">You've been invited to eMazeBrain.</p>
  <p style="font-size:15px;line-height:1.5;color:#333">Your temporary password is:</p>
  <p style="font-size:18px;font-family:monospace;background:#f0f0f0;padding:12px;border-radius:4px;text-align:center;letter-spacing:1px">${escapeHtml(tempPassword)}</p>
  <p style="font-size:15px;line-height:1.5;color:#333">Please sign in and change your password immediately:</p>
  <p style="text-align:center;margin:24px 0"><a href="${escapeHtml(loginUrl)}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-size:15px">Sign In</a></p>
  <p style="font-size:13px;color:#666">This password is temporary and must be changed on your first sign-in.</p>
</td></tr>
</table>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------------------
// Consent request email templates — NO patient data (spec §Email, HIPAA safe harbor)
// ---------------------------------------------------------------------------

/** Whose participation the consent is for: the reader's own, or their child's. Says nothing about the patient. */
const consentWhose = (forSelf: boolean) => (forSelf ? "your participation" : "your child's participation");

function consentRequestText(clinicName: string, consentUrl: string, forSelf = false): string {
  return [
    "Hello,",
    "",
    `You have been asked to provide consent for ${consentWhose(forSelf)} in game-based activities at ${clinicName}.`,
    "",
    "Please open the link below to review and sign the consent form:",
    consentUrl,
    "",
    "If you did not expect this email, you can safely ignore it.",
    "",
    "— The eMazeBrain Team",
  ].join("\n");
}

function consentRequestHtml(clinicName: string, consentUrl: string, forSelf = false): string {
  return `<!DOCTYPE html>
<html dir="ltr" lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f5f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:32px auto;background:#ffffff;border-radius:8px;padding:32px">
<tr><td>
  <h1 style="font-size:20px;margin:0 0 16px">eMazeBrain — Consent Request</h1>
  <p style="font-size:15px;line-height:1.5;color:#333">Hello,</p>
  <p style="font-size:15px;line-height:1.5;color:#333">You have been asked to provide consent for ${consentWhose(forSelf)} in game-based activities at <strong>${escapeHtml(clinicName)}</strong>.</p>
  <p style="font-size:15px;line-height:1.5;color:#333">Please review and sign the consent form:</p>
  <p style="text-align:center;margin:24px 0"><a href="${escapeHtml(consentUrl)}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-size:15px">Review &amp; Sign Consent</a></p>
  <p style="font-size:13px;color:#666">If you did not expect this email, you can safely ignore it.</p>
</td></tr>
</table>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Password reset email templates — NO patient data (spec §Email)
// ---------------------------------------------------------------------------

function passwordResetText(resetUrl: string): string {
  return [
    "Hello,",
    "",
    "We received a request to reset your eMazeBrain password.",
    "",
    "Click the link below to choose a new password:",
    resetUrl,
    "",
    "This link expires in one hour. If you didn't request a password reset, you can safely ignore this email.",
    "",
    "— The eMazeBrain Team",
  ].join("\n");
}

function passwordResetHtml(resetUrl: string): string {
  return `<!DOCTYPE html>
<html dir="ltr" lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f5f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:32px auto;background:#ffffff;border-radius:8px;padding:32px">
<tr><td>
  <h1 style="font-size:20px;margin:0 0 16px">Reset Your Password</h1>
  <p style="font-size:15px;line-height:1.5;color:#333">Hello,</p>
  <p style="font-size:15px;line-height:1.5;color:#333">We received a request to reset your eMazeBrain password.</p>
  <p style="font-size:15px;line-height:1.5;color:#333">Click the button below to choose a new password:</p>
  <p style="text-align:center;margin:24px 0"><a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-size:15px">Reset Password</a></p>
  <p style="font-size:13px;color:#666">This link expires in one hour. If you didn't request a password reset, you can safely ignore this email.</p>
</td></tr>
</table>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Portal invite email templates — NO patient data (§5.10, CLAUDE.md rule 7)
// Subject is generic ("You have a new message") — no child names or diagnoses.
// ---------------------------------------------------------------------------

function portalInviteText(portalUrl: string): string {
  return [
    "Hello,",
    "",
    "You've been invited to join eMazeBrain's parent portal.",
    "",
    "Create your account to track your child's progress and communicate with their therapist:",
    portalUrl,
    "",
    "If you did not expect this email, you can safely ignore it.",
    "",
    "— The eMazeBrain Team",
  ].join("\n");
}

function portalInviteHtml(portalUrl: string): string {
  return `<!DOCTYPE html>
<html dir="ltr" lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f5f5f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:32px auto;background:#ffffff;border-radius:8px;padding:32px">
<tr><td>
  <h1 style="font-size:20px;margin:0 0 16px">Join the Parent Portal</h1>
  <p style="font-size:15px;line-height:1.5;color:#333">Hello,</p>
  <p style="font-size:15px;line-height:1.5;color:#333">You've been invited to join eMazeBrain's parent portal, where you can track your child's progress and communicate with their therapist.</p>
  <p style="text-align:center;margin:24px 0"><a href="${escapeHtml(portalUrl)}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;text-decoration:none;border-radius:6px;font-size:15px">Create Your Account</a></p>
  <p style="font-size:13px;color:#666">If you did not expect this email, you can safely ignore it.</p>
</td></tr>
</table>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Billing: "your statement is ready". Carries the clinic's name, the month, the amount and the due date; never a
// patient's or a therapist's name. The detail is behind sign-in, at the link.
// ---------------------------------------------------------------------------

export function statementMessage(info: StatementEmail): { subject: string; text: string; html: string } {
  const he = info.locale === "he";
  const lang = he ? "he-IL" : "en-US";
  const kind = info.kind ?? "issued";
  const [y, mo] = info.month.split("-").map(Number);
  const monthName = new Intl.DateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y!, mo! - 1, 1)));
  const date = (iso: string) => new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  const due = date(info.dueDate);
  const left = money(info.balanceCents ?? info.totalCents);
  const name = info.clinicName;
  const en: Record<typeof kind, { subject: string; body: string[] }> = {
    issued: { subject: `Your eMazeBrain statement for ${monthName} is ready`, body: [`The statement for ${name} for ${monthName} is ready.`, ``, `Statement: ${info.number}`, `Amount: ${money(info.totalCents)}`, `Due by: ${due}`] },
    reminder: { subject: `Reminder: your eMazeBrain statement for ${monthName} is due ${due}`, body: [`A reminder that the statement for ${name} for ${monthName} is due soon.`, ``, `Statement: ${info.number}`, `Left to pay: ${left}`, `Due by: ${due}`] },
    overdue: { subject: `Payment is overdue: eMazeBrain statement for ${monthName}`, body: [`The statement for ${name} for ${monthName} was due on ${due} and has not been paid in full.`, ``, `Statement: ${info.number}`, `Left to pay: ${left}`, ``, `If you have already paid, thank you: please reply so we can match the payment.`] },
    final: {
      subject: `Final notice: eMazeBrain statement for ${monthName}`,
      body: [`The statement for ${name} for ${monthName} was due on ${due} and is still unpaid.`, ``, `Statement: ${info.number}`, `Left to pay: ${left}`, ``, ...(info.restrictDate ? [`If it is not settled by ${date(info.restrictDate)}, adding new patients and protocols at the clinic may be paused. Sessions of existing patients continue as usual.`, ``] : []), `Please contact us if there is a problem with the statement or you need more time.`],
    },
    receipt: { subject: `Payment received: eMazeBrain statement for ${monthName}`, body: [`Thank you. We received ${money(info.paidCents ?? 0)} for ${name}, statement ${info.number} (${monthName}).`, ``, `Left to pay: ${left}`] },
  };
  const heb: Record<typeof kind, { subject: string; body: string[] }> = {
    issued: { subject: `החשבון של ${name} לחודש ${monthName} מוכן`, body: [`החשבון של ${name} לחודש ${monthName} מוכן.`, ``, `מספר חשבון: ${info.number}`, `סכום: ${money(info.totalCents)}`, `לתשלום עד: ${due}`] },
    reminder: { subject: `תזכורת: החשבון לחודש ${monthName} לתשלום עד ${due}`, body: [`תזכורת: מועד התשלום של החשבון של ${name} לחודש ${monthName} מתקרב.`, ``, `מספר חשבון: ${info.number}`, `נותר לתשלום: ${left}`, `לתשלום עד: ${due}`] },
    overdue: { subject: `התשלום באיחור: החשבון לחודש ${monthName}`, body: [`מועד התשלום של החשבון של ${name} לחודש ${monthName} היה ${due}, והוא לא שולם במלואו.`, ``, `מספר חשבון: ${info.number}`, `נותר לתשלום: ${left}`, ``, `אם כבר שילמתם, תודה: נא להשיב להודעה כדי שנוכל לשייך את התשלום.`] },
    final: {
      subject: `הודעה אחרונה: החשבון לחודש ${monthName}`,
      body: [`מועד התשלום של החשבון של ${name} לחודש ${monthName} היה ${due}, והוא עדיין לא שולם.`, ``, `מספר חשבון: ${info.number}`, `נותר לתשלום: ${left}`, ``, ...(info.restrictDate ? [`אם החשבון לא יוסדר עד ${date(info.restrictDate)}, ייתכן שהוספת מטופלים ופרוטוקולים חדשים במרפאה תושהה. מפגשים של מטופלים קיימים ימשיכו כרגיל.`, ``] : []), `נא לפנות אלינו אם יש בעיה בחשבון או אם דרוש זמן נוסף.`],
    },
    receipt: { subject: `התשלום התקבל: החשבון לחודש ${monthName}`, body: [`תודה. קיבלנו ${money(info.paidCents ?? 0)} עבור ${name}, חשבון ${info.number} (${monthName}).`, ``, `נותר לתשלום: ${left}`] },
  };
  const m = (he ? heb : en)[kind];
  const lines = [he ? `שלום,` : `Hello,`, ``, ...m.body, ``, he ? `לצפייה בפירוט המלא (נדרשת כניסה למערכת):` : `See the full breakdown (sign-in required):`, info.url, ``, `eMazeBrain`];
  const html = `<div dir="${he ? "rtl" : "ltr"}" style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.6;color:#111827">${lines
    .map((l) => (l === info.url ? `<p><a href="${escapeHtml(l)}">${escapeHtml(l)}</a></p>` : l === "" ? "" : `<p style="margin:0 0 4px">${escapeHtml(l)}</p>`))
    .join("")}</div>`;
  return { subject: m.subject, text: lines.join("\n"), html };
}

/** A billing message that is not about one statement. Carries the clinic's name, prices and dates only. */
export type BillingNote =
  | { kind: "account"; clinicName: string; state: "active" | "restricted" | "suspended"; url: string; locale: string }
  | { kind: "prices"; clinicName: string; packageName: string; month: string; licenceCents: number; homeCents: number; steps: Array<{ from_minute: number; mills_per_minute: number }>; url: string; locale: string };

export function billingNote(n: BillingNote): { subject: string; text: string; html: string } {
  const he = n.locale === "he";
  const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
  const perMinute = (mills: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(mills / 1000);
  let subject: string;
  let body: string[];
  if (n.kind === "account") {
    const en = {
      restricted: [`Adding new patients and protocols at ${n.clinicName} is paused because of an unpaid statement.`, `Sessions of existing patients continue as usual, in the clinic and at home.`, ``, `To lift this, settle the open statement or contact us.`],
      suspended: [`Sessions at ${n.clinicName} are paused because of an unpaid statement. New patients and protocols cannot be added.`, `Your records are kept and can still be read.`, ``, `To lift this, settle the open statement or contact us.`],
      active: [`${n.clinicName} is fully active again. Thank you.`],
    }[n.state];
    const heb = {
      restricted: [`הוספת מטופלים ופרוטוקולים חדשים ב${n.clinicName} מושהית בגלל חשבון שלא שולם.`, `מפגשים של מטופלים קיימים ממשיכים כרגיל, במרפאה ובבית.`, ``, `כדי להסיר את ההגבלה יש להסדיר את החשבון הפתוח או לפנות אלינו.`],
      suspended: [`המפגשים ב${n.clinicName} מושהים בגלל חשבון שלא שולם. אי אפשר להוסיף מטופלים ופרוטוקולים חדשים.`, `הרשומות שלכם נשמרות ואפשר להמשיך לקרוא אותן.`, ``, `כדי להסיר את ההשהיה יש להסדיר את החשבון הפתוח או לפנות אלינו.`],
      active: [`${n.clinicName} שוב פעילה במלואה. תודה.`],
    }[n.state];
    subject = he
      ? { restricted: `${n.clinicName}: הוספת מטופלים חדשים מושהית`, suspended: `${n.clinicName}: המפגשים מושהים`, active: `${n.clinicName}: המרפאה פעילה שוב` }[n.state]
      : { restricted: `${n.clinicName}: adding new patients is paused`, suspended: `${n.clinicName}: sessions are paused`, active: `${n.clinicName}: your clinic is active again` }[n.state];
    body = he ? heb : en;
  } else {
    const [y, mo] = n.month.split("-").map(Number);
    const monthName = new Intl.DateTimeFormat(he ? "he-IL" : "en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y!, mo! - 1, 1)));
    const steps = n.steps.map((s, i) => {
      const next = n.steps[i + 1];
      const range = next ? `${s.from_minute.toLocaleString("en-US")}–${(next.from_minute - 1).toLocaleString("en-US")}` : `${s.from_minute.toLocaleString("en-US")}+`;
      return he ? `דקות ${range}: ${perMinute(s.mills_per_minute)} לדקה` : `Minutes ${range}: ${perMinute(s.mills_per_minute)} a minute`;
    });
    subject = he ? `${n.clinicName}: המחירים החל מ${monthName}` : `${n.clinicName}: your prices from ${monthName}`;
    body = he
      ? [`החל מ${monthName} המחירים של ${n.clinicName} הם לפי חבילת ${n.packageName}:`, ``, `רישיון מטפל/ת לחודש: ${money(n.licenceCents)}`, `חשבון ביתי לחודש: ${money(n.homeCents)}`, ...steps, ``, `חודשים קודמים נשארים במחירים שלהם.`]
      : [`From ${monthName}, the prices for ${n.clinicName} follow the ${n.packageName} package:`, ``, `Therapist licence, per month: ${money(n.licenceCents)}`, `At-home account, per month: ${money(n.homeCents)}`, ...steps, ``, `Earlier months keep their prices.`];
  }
  const lines = [he ? `שלום,` : `Hello,`, ``, ...body, ``, he ? `פרטים נוספים במסך החיוב (נדרשת כניסה למערכת):` : `More in your Billing section (sign-in required):`, n.url, ``, `eMazeBrain`];
  const html = `<div dir="${he ? "rtl" : "ltr"}" style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.6;color:#111827">${lines
    .map((l) => (l === n.url ? `<p><a href="${escapeHtml(l)}">${escapeHtml(l)}</a></p>` : l === "" ? "" : `<p style="margin:0 0 4px">${escapeHtml(l)}</p>`))
    .join("")}</div>`;
  return { subject, text: lines.join("\n"), html };
}

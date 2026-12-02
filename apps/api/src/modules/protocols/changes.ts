/**
 * What a system admin's change reaches, and telling the people it reaches (ADR 0033).
 *
 * A change to a template (or a video) can alter protocols already given to patients. Before saving, the admin is
 * shown how many; after saving, everyone affected gets a one-time message the next time they open the app, and an
 * email too if the admin ticked "notify". Messages name the template or video and give a count — never a patient.
 */
import type pg from "pg";
import type { Mailer } from "../../email.ts";

export interface Impact {
  /** Active protocols nobody has started: these are rebuilt from the template. */
  not_started: number;
  /** Active protocols already under way: these keep the steps they started with. */
  in_progress: number;
  clinics: number;
  organizations: number;
}

/** Protocols given from this template that are still active: counts only. Null for anyone but the platform admin. */
export async function templateImpact(db: pg.PoolClient, templateId: string): Promise<Impact | null> {
  const admin = (await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`)).rows[0]!.a;
  if (!admin) return null;
  // The admin cannot read patients' protocols; the function counts them without showing any (migration 0063).
  const { rows } = await db.query<Impact>(`SELECT * FROM app.template_impact($1)`, [templateId]);
  return rows[0] ?? { not_started: 0, in_progress: 0, clinics: 0, organizations: 0 };
}

export type ChangeKind = "template_changed" | "video_changed" | "video_removed";

export interface Recipient { user_id: string; email: string; locale: string; protocols: number; templates?: number }
export interface Recorded { noticeId: string; recipients: Recipient[] }

/**
 * Rebuilds every protocol given from this template that nobody has started, and leaves the one-time message for
 * the people those protocols belong to (all inside the database: app.template_rebuild_unstarted). Returns who was
 * told, so emails can follow once the change is safely saved; null when no protocol was changed.
 */
export async function rebuildUnstarted(db: pg.PoolClient, templateId: string): Promise<Recorded | null> {
  return recipientsOf(db, (await db.query<{ id: string | null }>(`SELECT app.template_rebuild_unstarted($1) AS id`, [templateId])).rows[0]?.id);
}

/** Who a recorded message went to (the admin may read these: staff, never patients). */
export async function recipientsOf(db: pg.PoolClient, noticeId: string | null | undefined): Promise<Recorded | null> {
  if (!noticeId) return null;
  const { rows } = await db.query<Recipient>(
    `SELECT r.user_id, u.email, u.preferred_locale::text AS locale, r.protocols, r.templates
       FROM app.change_notice_recipient r JOIN app.app_user u ON u.id = r.user_id WHERE r.notice_id = $1`,
    [noticeId],
  );
  return { noticeId, recipients: rows };
}

/** One sentence on what the change did to this person's work, for the email and (in the same words) the app. */
function effect(kind: ChangeKind, protocols: number, templates: number, he: boolean): string[] {
  const n = (count: number, one: string, many: string) => (count === 1 ? one : many.replace("#", String(count)));
  const out: string[] = [];
  if (kind === "template_changed") {
    out.push(he ? n(protocols, "פרוטוקול אחד שלכם שעדיין לא התחיל עודכן בהתאם.", "# פרוטוקולים שלכם שעדיין לא התחילו עודכנו בהתאם.") : n(protocols, "One of your protocols that had not started yet was updated to match.", "# of your protocols that had not started yet were updated to match."));
    out.push(he ? "פרוטוקולים שכבר התחילו נשארו כפי שהיו." : "Protocols already under way were left as they were.");
  } else if (kind === "video_changed") {
    out.push(he ? n(protocols, "פרוטוקול אחד שלכם משתמש בו ויציג את הגרסה המעודכנת.", "# פרוטוקולים שלכם משתמשים בו ויציגו את הגרסה המעודכנת.") : n(protocols, "One of your protocols uses it and will show the updated version.", "# of your protocols use it and will show the updated version."));
  } else {
    if (protocols > 0) out.push(he ? n(protocols, "הוא הוסר מפרוטוקול אחד שלכם.", "הוא הוסר מ־# פרוטוקולים שלכם.") : n(protocols, "It was taken out of one of your protocols.", "It was taken out of # of your protocols."));
    if (templates > 0) out.push(he ? n(templates, "הוא הוסר מתבנית אחת שלכם.", "הוא הוסר מ־# תבניות שלכם.") : n(templates, "It was taken out of one of your templates.", "It was taken out of # of your templates."));
    out.push(he ? "מפגשים שכבר התקיימו נשארים רשומים כפי שהיו." : "Sessions already played stay on record as they were.");
  }
  return out;
}

/** The email for a change. Names the template or video and a count; nothing about any patient (invariant 7). */
export function changeEmail(kind: ChangeKind, subject: string, counts: { protocols: number; templates?: number }, locale: string, appUrl?: string): { subject: string; text: string; html: string } {
  const he = locale === "he";
  const what = {
    template_changed: he ? `תבנית הפרוטוקול "${subject}" עודכנה` : `The protocol template "${subject}" was changed`,
    video_changed: he ? `הסרטון "${subject}" עודכן` : `The video "${subject}" was changed`,
    video_removed: he ? `הסרטון "${subject}" הוסר` : `The video "${subject}" was removed`,
  }[kind];
  const lines = [he ? `${what} על ידי מנהל המערכת.` : `${what} by the system admin.`, ...effect(kind, counts.protocols, counts.templates ?? 0, he), ``, he ? `היכנסו למערכת כדי לעבור על הפרוטוקולים.` : `Sign in to look over your protocols.`];
  if (appUrl) lines.push(appUrl);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return { subject: what, text: lines.join("\n"), html: `<div dir="${he ? "rtl" : "ltr"}">${lines.map((l) => (l ? `<p>${esc(l)}</p>` : "")).join("")}</div>` };
}

/** Sends the emails for a recorded change. Never throws; returns how many went out. */
export async function emailChange(pool: pg.Pool, mailer: Mailer | undefined, appUrl: string | undefined, kind: ChangeKind, subject: string, recorded: Recorded): Promise<number> {
  // The mailer's one general "send this message" call; the name is historical.
  const send = mailer?.sendBillingNote?.bind(mailer);
  if (!send) return 0;
  let sent = 0;
  for (const r of recorded.recipients) {
    try {
      if (await send(r.email, changeEmail(kind, subject, { protocols: r.protocols, templates: r.templates ?? 0 }, r.locale, appUrl))) {
        sent++;
        await pool.query(`UPDATE app.change_notice_recipient SET emailed = true WHERE notice_id = $1 AND user_id = $2`, [recorded.noticeId, r.user_id]);
      }
    } catch {
      // one address failing must not stop the rest
    }
  }
  return sent;
}

// ---- Templates put forward to be made general (ADR 0034).

/** One email through the mailer's general "send this message" call. Never throws. */
export async function sendNote(mailer: Mailer | undefined, to: string, message: { subject: string; text: string; html: string }): Promise<boolean> {
  try {
    return (await mailer?.sendBillingNote?.(to, message)) ?? false;
  } catch {
    return false;
  }
}

const page = (lines: string[], he: boolean) => {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return { text: lines.join("\n"), html: `<div dir="${he ? "rtl" : "ltr"}">${lines.map((l) => (l ? `<p>${esc(l)}</p>` : "")).join("")}</div>` };
};

/** Tells the system admins that a template is waiting for them. After the save; never throws. */
export async function tellAdmins(pool: pg.Pool, mailer: Mailer | undefined, appUrl: string | undefined, templateName: string): Promise<number> {
  try {
    const { rows } = await pool.query<{ email: string; locale: string }>(
      `SELECT DISTINCT u.email, u.preferred_locale::text AS locale FROM app.app_user u JOIN app.membership m ON m.user_id = u.id AND m.status = 'active' AND m.role = 'platform_admin'
        WHERE u.kind = 'staff' AND u.status <> 'disabled' AND u.deleted_at IS NULL`,
    );
    let sent = 0;
    for (const r of rows) {
      const he = r.locale === "he";
      const subject = he ? `תבנית ממתינה לאישורכם: "${templateName}"` : `A template is waiting for your approval: "${templateName}"`;
      const lines = [he ? `התבנית "${templateName}" הוגשה כדי להפוך לכללית, לשימוש כל הארגונים.` : `The template "${templateName}" was put forward to be made general, for every organization to use.`, he ? `היא נשארת פרטית לארגון שיצר אותה עד שתאשרו.` : `It stays private to the organization that made it until you approve it.`, ``, he ? `היכנסו ל"פרוטוקולים" כדי לעבור עליה.` : `Open Protocols to go through it.`];
      if (appUrl) lines.push(appUrl);
      if (await sendNote(mailer, r.email, { subject, ...page(lines, he) })) sent++;
    }
    return sent;
  } catch {
    return 0;
  }
}

/** The email to a template's maker about the system admin's answer. */
export function reviewEmail(decision: "approved" | "changes_requested" | "declined", templateName: string, comment: string, locale: string, appUrl?: string): { subject: string; text: string; html: string } {
  const he = locale === "he";
  const subject = {
    approved: he ? `התבנית "${templateName}" אושרה ככללית` : `Your template "${templateName}" was approved as general`,
    changes_requested: he ? `התבקשו שינויים בתבנית "${templateName}"` : `Changes were asked for in your template "${templateName}"`,
    declined: he ? `התבנית "${templateName}" לא אושרה ככללית` : `Your template "${templateName}" was not approved as general`,
  }[decision];
  const what = {
    approved: he ? `מעכשיו כל מי שמשתמש במערכת יכול לראות אותה ולהשתמש בה.` : `Everyone who uses the platform can now see it and use it.`,
    changes_requested: he ? `היא נשארת פרטית לארגון שלכם. עדכנו אותה ושמרו כדי להגיש אותה שוב.` : `It stays private to your organization. Update it and save to put it forward again.`,
    declined: he ? `היא נשארת פרטית לארגון שלכם וממשיכה לעבוד כרגיל.` : `It stays private to your organization and keeps working as before.`,
  }[decision];
  const lines = [`${subject}.`, what];
  if (comment) lines.push(``, he ? `הערת מנהל המערכת:` : `The system admin wrote:`, comment);
  if (appUrl) lines.push(``, appUrl);
  return { subject, ...page(lines, he) };
}


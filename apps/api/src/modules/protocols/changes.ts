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

export interface Recipient { user_id: string; email: string; locale: string; protocols: number }
export interface Recorded { noticeId: string; recipients: Recipient[] }

/**
 * Rebuilds every protocol given from this template that nobody has started, and leaves the one-time message for
 * the people those protocols belong to (all inside the database: app.template_rebuild_unstarted). Returns who was
 * told, so emails can follow once the change is safely saved; null when no protocol was changed.
 */
export async function rebuildUnstarted(db: pg.PoolClient, templateId: string): Promise<Recorded | null> {
  const noticeId = (await db.query<{ id: string | null }>(`SELECT app.template_rebuild_unstarted($1) AS id`, [templateId])).rows[0]?.id;
  if (!noticeId) return null;
  const { rows } = await db.query<Recipient>(
    `SELECT r.user_id, u.email, u.preferred_locale::text AS locale, r.protocols
       FROM app.change_notice_recipient r JOIN app.app_user u ON u.id = r.user_id WHERE r.notice_id = $1`,
    [noticeId],
  );
  return { noticeId, recipients: rows };
}

/** The email for a change. Names the template or video and a count; nothing about any patient (invariant 7). */
export function changeEmail(kind: ChangeKind, subject: string, protocols: number, locale: string, appUrl?: string): { subject: string; text: string; html: string } {
  const he = locale === "he";
  const what = {
    template_changed: he ? `תבנית הפרוטוקול "${subject}" עודכנה` : `The protocol template "${subject}" was changed`,
    video_changed: he ? `הסרטון "${subject}" עודכן` : `The video "${subject}" was changed`,
    video_removed: he ? `הסרטון "${subject}" הוסר` : `The video "${subject}" was removed`,
  }[kind];
  const lines = he
    ? [`${what} על ידי מנהל המערכת.`, protocols === 1 ? `פרוטוקול אחד שלכם שעדיין לא התחיל עודכן בהתאם.` : `${protocols} פרוטוקולים שלכם שעדיין לא התחילו עודכנו בהתאם.`, `פרוטוקולים שכבר התחילו נשארו כפי שהיו.`, ``, `היכנסו למערכת כדי לעבור על הפרוטוקולים.`]
    : [`${what} by the system admin.`, protocols === 1 ? `One of your protocols that had not started yet was updated to match.` : `${protocols} of your protocols that had not started yet were updated to match.`, `Protocols already under way were left as they were.`, ``, `Sign in to look over your protocols.`];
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
      if (await send(r.email, changeEmail(kind, subject, r.protocols, r.locale, appUrl))) {
        sent++;
        await pool.query(`UPDATE app.change_notice_recipient SET emailed = true WHERE notice_id = $1 AND user_id = $2`, [recorded.noticeId, r.user_id]);
      }
    } catch {
      // one address failing must not stop the rest
    }
  }
  return sent;
}

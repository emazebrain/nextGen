/**
 * Deleting a staff member for good (ADR 0035).
 *
 * The system admin, an organisation's admin and a clinic's manager may delete the people they manage; the database
 * decides who that is (app.can_delete_staff) and does the work (app.delete_staff_user). The person's sign-in, email
 * address, memberships and place on care teams are erased and cannot be brought back. The patient records they
 * wrote and the audit trail stay, still under their name, because medical-record and HIPAA rules require those to
 * be kept and to stay attributable.
 *
 * Three steps, the last enforced here: the caller must send the person's email address, typed out.
 */
import { Hono, type Context } from "hono";
import type pg from "pg";
import type { Auth } from "../../auth.ts";
import { withUser, type Env } from "../../context.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DeletionImpact {
  patients: number;
  clinics: number;
  message_threads: number;
  tablets: number;
  last_manager_of: number;
}

/**
 * For an invitation: was someone with this address deleted before? If so the new account is recorded as the same
 * person, and the caller is told, so nobody is surprised to see the name on older records.
 */
export async function linkFormerUser(db: pg.PoolClient, newUserId: string, email: string): Promise<{ full_name: string; deleted_at: string } | null> {
  const former = (await db.query<{ id: string; full_name: string; deleted_at: string }>(`SELECT id, full_name, deleted_at FROM app.former_staff_user($1)`, [email])).rows[0];
  if (!former) return null;
  await db.query(`UPDATE app.app_user SET previous_user_id = $2 WHERE id = $1`, [newUserId, former.id]);
  return { full_name: former.full_name, deleted_at: former.deleted_at };
}

export function staffDeletionRoutes(pool: pg.Pool, auth: Auth) {
  const r = new Hono<Env>();
  const run = <T>(c: Context<Env>, fn: (db: pg.PoolClient) => Promise<T>) => withUser(pool, c.get("user").id, c.get("requestId"), fn);

  // The people deleted from an organisation (or, for the system admin, from anywhere): name, when, by whom.
  r.get("/staff/deleted", async (c) => {
    const org = c.req.query("organization");
    if (org !== undefined && !UUID.test(org)) return c.json({ error: "invalid" }, 400);
    const users = await run(c, async (db) => (await db.query(`SELECT id, full_name, deleted_at, deleted_by_name, retain_until FROM app.deleted_staff($1)`, [org ?? null])).rows);
    return c.json({ users });
  });

  // Step two: what deleting this person would touch. 403 when the caller may not delete them.
  r.get("/staff/:id/deletion", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const found = await run(c, async (db) => {
      const impact = (await db.query<DeletionImpact>(`SELECT * FROM app.staff_deletion_impact($1)`, [id])).rows[0];
      if (!impact) return null;
      const who = (await db.query<{ email: string; full_name: string }>(`SELECT email, full_name FROM app.app_user WHERE id = $1 AND deleted_at IS NULL`, [id])).rows[0];
      // Who could take over their patients: therapists of the same clinics (migration 0067).
      const handover = (await db.query<{ id: string; full_name: string; patients: number }>(`SELECT id, full_name, patients FROM app.staff_handover_candidates($1)`, [id])).rows;
      return who ? { impact, user: who, handover } : null;
    });
    return found ? c.json(found) : c.json({ error: "forbidden" }, 403);
  });

  // Step three: the caller typed the person's email address. Cannot be undone.
  r.delete("/staff/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
    const body = (await c.req.json().catch(() => null)) as { confirm?: unknown; handover_to?: unknown } | null;
    const confirm = typeof body?.confirm === "string" ? body.confirm : "";
    if (!confirm.trim()) return c.json({ error: "confirm_required" }, 400);
    // The therapist who takes over the deleted person's patients; left out, the clinic's managers are told instead.
    const handover = body?.handover_to == null ? null : body.handover_to;
    if (handover !== null && (typeof handover !== "string" || !UUID.test(handover))) return c.json({ error: "invalid_handover" }, 400);
    let email: string | null;
    try {
      email = await run(c, async (db) => (await db.query<{ email: string | null }>(`SELECT app.delete_staff_user($1, $2, $3) AS email`, [id, confirm, handover])).rows[0]?.email ?? null);
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (e.code === "22023") return c.json({ error: /take over/.test(e.message ?? "") ? "invalid_handover" : "confirm_mismatch" }, 400);
      throw err;
    }
    if (!email) return c.json({ error: "forbidden" }, 403);
    // The record is erased; now the sign-in itself: open sessions, password, second factor. If this part fails the
    // person still cannot use the app (the account is disabled and deleted), and it is said so plainly.
    let signInRemoved = true;
    try {
      const ctx = await auth.$context;
      await ctx.internalAdapter.deleteUserSessions(id);
      await ctx.internalAdapter.deleteUser(id);
    } catch (err) {
      signInRemoved = false;
      console.error(`[staff] sign-in of a deleted user could not be removed: ${(err as Error).message.slice(0, 200)}`);
    }
    return c.json({ ok: true, sign_in_removed: signInRemoved });
  });

  return r;
}

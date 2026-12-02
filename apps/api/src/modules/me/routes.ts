import { Hono } from "hono";
import type pg from "pg";
import type { Auth } from "../../auth.ts";
import { withUser, type Env } from "../../context.ts";

/** GET /v1/me — the signed-in user and their active clinic memberships (§9.1 S1). */
export function meRoutes(pool: pg.Pool, auth?: Auth) {
  const r = new Hono<Env>();

  r.get("/", async (c) => {
    const user = c.get("user");
    const result = await withUser(pool, user.id, c.get("requestId"), async (db) => {
      const { rows } = await db.query(
        `SELECT m.clinic_id, m.organization_id, m.role, c.name AS clinic_name
           FROM app.membership m LEFT JOIN app.clinic c ON c.id = m.clinic_id
          WHERE m.user_id = app.current_user_id() AND m.status = 'active'
          ORDER BY c.name NULLS FIRST`,
      );
      // The app asks for this once when it loads: note that this person used the system today (billing counts the
      // therapists who were active in a month).
      await db.query(`SELECT app.note_activity()`);
      const admin = await db.query<{ a: boolean }>(`SELECT app.is_platform_admin() AS a`);
      const status = await db.query<{ status: string }>(
        `SELECT status FROM app.app_user WHERE id = app.current_user_id()`,
      );
      return { rows, isPlatformAdmin: admin.rows[0]!.a, userStatus: status.rows[0]?.status };
    });
    return c.json({
      user: { id: user.id, email: user.email, name: user.name },
      memberships: result.rows,
      is_platform_admin: result.isPlatformAdmin,
      user_status: result.userStatus,
    });
  });

  /** PATCH /v1/me/profile — update the signed-in user's display name (§5.14). */
  r.patch("/profile", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ name?: string }>().catch(() => ({} as { name?: string }));
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 255) return c.json({ error: "invalid_name" }, 400);

    // Update both app.app_user and the auth user table.
    await withUser(pool, user.id, c.get("requestId"), async (db) => {
      await db.query(`UPDATE app.app_user SET full_name = $1 WHERE id = app.current_user_id()`, [name]);
    });
    if (auth) {
      const ctx = await auth.$context;
      await ctx.internalAdapter.updateUser(user.id, { name });
    }
    return c.json({ user: { id: user.id, email: user.email, name } });
  });

  /** PATCH /v1/me/status — self-activate: invited → active only. */
  r.patch("/status", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ status?: string }>();

    if (body.status !== "active") {
      return c.json({ error: "Only transition to 'active' is allowed" }, 400);
    }

    const result = await withUser(pool, user.id, c.get("requestId"), async (db) => {
      // Check current status
      const current = await db.query<{ status: string }>(
        `SELECT status FROM app.app_user WHERE id = app.current_user_id()`,
      );
      const currentStatus = current.rows[0]?.status;
      if (currentStatus !== "invited") {
        return { ok: false, currentStatus };
      }
      // app.self_activate() (migration 0020) does it outside row-level security: own row only, invited → active
      // only. Where that function is missing, a plain UPDATE is tried instead, which the row policies then govern.
      await db.query("SAVEPOINT activate");
      try {
        await db.query(`SELECT app.self_activate()`);
      } catch (err) {
        if ((err as { code?: string }).code !== "42883") throw err;
        await db.query("ROLLBACK TO SAVEPOINT activate");
        await db.query(`UPDATE app.app_user SET status = 'active' WHERE id = app.current_user_id()`);
      }
      // Never say "active" unless it is: an UPDATE that row-level security filters out changes nothing, silently.
      const now = await db.query<{ status: string }>(`SELECT status FROM app.app_user WHERE id = app.current_user_id()`);
      if (now.rows[0]?.status !== "active") throw new Error("self-activation changed nothing");
      return { ok: true };
    });

    if (!result.ok) {
      return c.json({ error: "User is not in 'invited' status" }, 409);
    }

    return c.json({ status: "active" });
  });

  return r;
}

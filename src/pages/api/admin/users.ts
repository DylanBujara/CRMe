import type { APIRoute } from "astro";
import { db } from "../../../lib/db";
import { adminOnly } from "../../../lib/admin";
import { hashPassword, randomToken } from "../../../lib/auth";
import { currentUser } from "../../../lib/user";
import { json } from "../../../lib/http";

/**
 * Admin: the pilot testers. Shows counts only — never anyone's people, notes or messages.
 * GET = list. PATCH { id, action: "disable" | "enable" | "reset_password" }.
 */
export const GET: APIRoute = async () => {
  const deny = adminOnly();
  if (deny) return deny;
  const today = new Date().toISOString().slice(0, 10);
  const { results } = await db()
    .prepare(
      `SELECT u.id, u.name, u.email, u.is_admin, u.disabled, u.created_at,
              (SELECT COUNT(*) FROM contacts c WHERE c.user_id = u.id) AS people,
              (SELECT COUNT(*) FROM messages m WHERE m.user_id = u.id AND m.role = 'user') AS messages,
              (SELECT COALESCE(SUM(n), 0) FROM usage g WHERE g.user_id = u.id AND g.day = ?1 AND g.kind = 'ai') AS ai_today,
              (SELECT COALESCE(SUM(n), 0) FROM usage g WHERE g.user_id = u.id AND g.day = ?1 AND g.kind = 'web') AS web_today,
              (SELECT MAX(m.created_at) FROM messages m WHERE m.user_id = u.id AND m.role = 'user') AS last_active
       FROM users u ORDER BY u.id`,
    )
    .bind(today)
    .all();
  return json({ users: results });
};

export const PATCH: APIRoute = async ({ request }) => {
  const deny = adminOnly();
  if (deny) return deny;
  const { id, action } = (await request.json()) as { id?: number; action?: string };
  const target = Number(id);
  if (!Number.isInteger(target) || target === currentUser().id) return json({ error: "You can't change your own account here." }, 400);
  if (action === "disable" || action === "enable") {
    await db().batch([
      db().prepare("UPDATE users SET disabled = ? WHERE id = ? AND is_admin = 0").bind(action === "disable" ? 1 : 0, target),
      ...(action === "disable" ? [db().prepare("DELETE FROM sessions WHERE user_id = ?").bind(target)] : []),
    ]);
    return json({ ok: true });
  }
  if (action === "reset_password") {
    // A temporary password to give them; they're signed out everywhere and can change it in Settings → Your account.
    const temp = randomToken(5);
    await db().batch([
      db().prepare("UPDATE users SET password_hash = ? WHERE id = ? AND is_admin = 0").bind(await hashPassword(temp), target),
      db().prepare("DELETE FROM sessions WHERE user_id = ?").bind(target),
    ]);
    return json({ ok: true, password: temp });
  }
  return json({ error: "Unknown action" }, 400);
};

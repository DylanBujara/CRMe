import type { APIRoute } from "astro";
import { AUTH_COOKIE, checkPasswordFor } from "../../../lib/auth";
import { db } from "../../../lib/db";
import { currentUser } from "../../../lib/user";
import { json } from "../../../lib/http";
import { disconnect as disconnectGoogle } from "../../../lib/gcal";

/**
 * Settings → Your account → "Delete my account". Body: { password }. Permanently removes this account and everything in
 * it (people, notes, messages, groups, settings, phones). The admin account can't be deleted this way.
 */
export const POST: APIRoute = async ({ request, cookies }) => {
  const me = currentUser();
  if (me.is_admin) return json({ error: "The admin account can't be deleted from the app." }, 400);
  const { password } = (await request.json()) as { password?: string };
  if (!(await checkPasswordFor(me.id, String(password ?? "")))) return json({ error: "That password is wrong." }, 400);
  try { await disconnectGoogle(); } catch {}
  const d = db();
  await d.batch([
    d.prepare("DELETE FROM contact_groups WHERE contact_id IN (SELECT id FROM contacts WHERE user_id = ?)").bind(me.id),
    d.prepare("DELETE FROM connections WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM notes WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM messages WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM contacts WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM groups WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM user_settings WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM usage WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM sessions WHERE user_id = ?").bind(me.id),
    d.prepare("DELETE FROM users WHERE id = ?").bind(me.id),
  ]);
  cookies.delete(AUTH_COOKIE, { path: "/" });
  return json({ ok: true });
};

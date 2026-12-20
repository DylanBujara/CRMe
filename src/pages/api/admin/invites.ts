import type { APIRoute } from "astro";
import { db } from "../../../lib/db";
import { adminOnly, makeInviteCode } from "../../../lib/admin";
import { currentUser } from "../../../lib/user";
import { json } from "../../../lib/http";

/** Admin: invite codes. GET = list, POST { note } = make one, DELETE { code } = cancel an unused one. */
export const GET: APIRoute = async () => {
  const deny = adminOnly();
  if (deny) return deny;
  const { results } = await db()
    .prepare(
      `SELECT i.code, i.note, i.created_at, i.used_at, u.name AS used_by_name FROM invites i
       LEFT JOIN users u ON u.id = i.used_by ORDER BY i.created_at DESC LIMIT 200`,
    )
    .all();
  return json({ invites: results });
};

export const POST: APIRoute = async ({ request }) => {
  const deny = adminOnly();
  if (deny) return deny;
  const body = (await request.json().catch(() => ({}))) as { note?: string };
  const code = makeInviteCode();
  await db()
    .prepare("INSERT INTO invites (code, note, created_by) VALUES (?, ?, ?)")
    .bind(code, String(body.note ?? "").trim().slice(0, 60), currentUser().id)
    .run();
  return json({ code });
};

export const DELETE: APIRoute = async ({ request }) => {
  const deny = adminOnly();
  if (deny) return deny;
  const { code } = (await request.json()) as { code?: string };
  await db().prepare("DELETE FROM invites WHERE code = ? AND used_at IS NULL").bind(String(code ?? "")).run();
  return json({ ok: true });
};

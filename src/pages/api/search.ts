import type { APIRoute } from "astro";
import { db } from "../../lib/db";
import { uid } from "../../lib/user";
import { json } from "../../lib/http";

/** Search every message (yours and the bot's). GET /api/search?q=marathon */
export const GET: APIRoute = async ({ url }) => {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return json({ results: [] });
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const { results } = await db()
    .prepare(
      `SELECT m.id, m.contact_id, m.role, m.content, m.created_at FROM messages m
       WHERE m.user_id = ? AND m.content LIKE ? ESCAPE '\\' ORDER BY m.id DESC LIMIT 40`,
    )
    .bind(uid(), like)
    .all();
  return json({ results });
};

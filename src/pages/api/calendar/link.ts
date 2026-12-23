import type { APIRoute } from "astro";
import { getLink, removeLink, saveLink } from "../../../lib/ics";
import { getPrefs, localNow } from "../../../lib/prefs";
import { json } from "../../../lib/http";

/**
 * Calendar link from Apple / Outlook / any calendar app (a calendar called "MeRM" shared as a link).
 *   GET → { linked }   PUT { url } → checks + saves, { name, total, withPeople }   DELETE → forget it
 */
export const GET: APIRoute = async () => json({ linked: !!(await getLink()) });

export const PUT: APIRoute = async ({ request }) => {
  const { url } = (await request.json().catch(() => ({}))) as { url?: string };
  const prefs = await getPrefs();
  const r = await saveLink(String(url ?? ""), localNow(prefs.timezone).date, prefs.timezone);
  return json(r, r.error ? 400 : 200);
};

export const DELETE: APIRoute = async () => {
  await removeLink();
  return json({ ok: true });
};

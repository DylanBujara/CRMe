import type { APIRoute } from "astro";
import { checkCalendarKey, feedICS } from "../../../lib/calendar";
import { getPrefs, localNow } from "../../../lib/prefs";

/**
 * PUBLIC route (calendar apps can't log in): the owner's CRMe dates as a subscribable calendar.
 * Guarded by the private `calendar_key` (Settings → About you → Calendar → "Make a new link" rotates it).
 */
export const GET: APIRoute = async ({ url }) => {
  if (!(await checkCalendarKey(url.searchParams.get("key")))) return new Response("Not found", { status: 404 });
  const prefs = await getPrefs();
  return new Response(await feedICS(localNow(prefs.timezone).date), {
    headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=900" },
  });
};

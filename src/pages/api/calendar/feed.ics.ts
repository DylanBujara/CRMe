import type { APIRoute } from "astro";
import { feedICS } from "../../../lib/calendar";
import { userForKey } from "../../../lib/share";
import { asUser } from "../../../lib/user";
import { getPrefs, localNow } from "../../../lib/prefs";

/**
 * PUBLIC route (calendar apps can't log in): one account's CRMe dates as a subscribable calendar.
 * The private `calendar_key` in the link picks the account (Settings → About you → Calendar → "Make a new link" rotates it).
 */
export const GET: APIRoute = async ({ url }) => {
  const user = await userForKey("calendar_key", url.searchParams.get("key"));
  if (!user) return new Response("Not found", { status: 404 });
  return asUser(user, async () => {
    const prefs = await getPrefs();
    return new Response(await feedICS(localNow(prefs.timezone).date), {
      headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=900" },
    });
  });
};

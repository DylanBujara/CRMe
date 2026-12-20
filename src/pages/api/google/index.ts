import type { APIRoute } from "astro";
import { colourChoices, disconnect, gcalConfigured, getFilter, GoogleGone, isConnected, redirectUri, setFilter } from "../../../lib/gcal";
import { getPrefs, localNow } from "../../../lib/prefs";
import { currentUser } from "../../../lib/user";
import { json } from "../../../lib/http";

/**
 * Settings → About you → Google Calendar.
 *   GET    → { configured, connected, account, filter, choices: colours with how many events + examples }
 *   PUT    { filter: ["e:5", "c:<calendar id>"] } → only those colours come into CRMe ([] = all)
 *   DELETE → disconnect
 */
export const GET: APIRoute = async ({ url }) => {
  const configured = gcalConfigured();
  const base = { configured, isAdmin: !!currentUser().is_admin, redirectUri: redirectUri(url.origin) };
  if (!configured || !(await isConnected())) return json({ ...base, connected: false, account: "", filter: [], choices: [] });
  if (url.searchParams.get("quick")) return json({ ...base, connected: true, account: "", filter: await getFilter(), choices: [] });
  const prefs = await getPrefs();
  try {
    const { choices, account } = await colourChoices(localNow(prefs.timezone).date, prefs.timezone);
    return json({ ...base, connected: true, account, filter: await getFilter(), choices });
  } catch (err) {
    if (err instanceof GoogleGone) return json({ ...base, connected: false, account: "", filter: [], choices: [], error: "Google access was removed — connect again." });
    console.error("gcal status failed", err);
    return json({ ...base, connected: true, account: "", filter: await getFilter(), choices: [], error: "Couldn't reach Google Calendar just now." });
  }
};

export const PUT: APIRoute = async ({ request }) => {
  const body = (await request.json().catch(() => ({}))) as { filter?: unknown };
  await setFilter(Array.isArray(body.filter) ? (body.filter as string[]) : []);
  return json({ ok: true, filter: await getFilter() });
};

export const DELETE: APIRoute = async () => {
  await disconnect();
  return json({ ok: true });
};

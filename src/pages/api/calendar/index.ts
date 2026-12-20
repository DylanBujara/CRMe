import type { APIRoute } from "astro";
import { monthItems } from "../../../lib/calendar";
import { gcalConfigured, isConnected, monthEvents } from "../../../lib/gcal";
import { getPrefs, localNow } from "../../../lib/prefs";
import { json } from "../../../lib/http";

/** The month timeline: GET /api/calendar?month=YYYY-MM (default: this month, in the owner's time zone). */
export const GET: APIRoute = async ({ url }) => {
  const prefs = await getPrefs();
  const today = localNow(prefs.timezone).date;
  const q = url.searchParams.get("month") ?? "";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q) ? q : today.slice(0, 7);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const [items, google] = await Promise.all([monthItems(month, today), monthEvents(`${month}-01`, `${month}-${String(last).padStart(2, "0")}`, prefs.timezone)]);
  return json({ month, today, calendarApp: prefs.calendar_app, calendarSetup: prefs.calendar_setup_done, gcalReady: gcalConfigured(), gcalLinked: gcalConfigured() && (await isConnected()), items, google });
};

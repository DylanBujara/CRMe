import type { APIRoute } from "astro";
import { monthItems } from "../../../lib/calendar";
import { getPrefs, localNow } from "../../../lib/prefs";
import { json } from "../../../lib/http";

/** The month timeline: GET /api/calendar?month=YYYY-MM (default: this month, in the owner's time zone). */
export const GET: APIRoute = async ({ url }) => {
  const prefs = await getPrefs();
  const today = localNow(prefs.timezone).date;
  const q = url.searchParams.get("month") ?? "";
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q) ? q : today.slice(0, 7);
  return json({ month, today, calendarApp: prefs.calendar_app, items: await monthItems(month, today) });
};

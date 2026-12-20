import type { APIRoute } from "astro";
import { icsEvent, wrapICS } from "../../../lib/calendar";

/** One all-day event as an .ics file — "＋ Calendar" in the month timeline for Apple Calendar (iPhone opens it in Calendar). */
export const GET: APIRoute = async ({ url }) => {
  const date = url.searchParams.get("date") ?? "";
  const title = (url.searchParams.get("title") ?? "CRMe").slice(0, 200);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return new Response("Bad date", { status: 400 });
  return new Response(wrapICS([icsEvent(`one-${date}-${crypto.randomUUID()}`, date, title, "From CRMe")], title), {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": `inline; filename="crme-${date}.ics"` },
  });
};

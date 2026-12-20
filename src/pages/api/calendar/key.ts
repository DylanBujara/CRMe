import type { APIRoute } from "astro";
import { getCalendarKey } from "../../../lib/calendar";
import { json } from "../../../lib/http";

/** Private calendar-subscription link. GET = current link, POST = make a new one (old subscriptions stop updating). */
const link = async (origin: string, rotate: boolean) => `${origin}/api/calendar/feed.ics?key=${await getCalendarKey(rotate)}`;
export const GET: APIRoute = async ({ url }) => json({ url: await link(url.origin, false) });
export const POST: APIRoute = async ({ url }) => json({ url: await link(url.origin, true) });

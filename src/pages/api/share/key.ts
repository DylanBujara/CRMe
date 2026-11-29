import type { APIRoute } from "astro";
import { getShareKey } from "../../../lib/share";
import { json } from "../../../lib/http";

/** The link to paste into the iPhone Shortcut. GET = current link, POST = make a new one (old one stops working). */
const link = async (origin: string, rotate: boolean) => `${origin}/api/share/contact?key=${await getShareKey(rotate)}`;
export const GET: APIRoute = async ({ url }) => json({ url: await link(url.origin, false) });
export const POST: APIRoute = async ({ url }) => json({ url: await link(url.origin, true) });

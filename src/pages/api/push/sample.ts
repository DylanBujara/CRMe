import type { APIRoute } from "astro";
import { sendSampleCheckin } from "../../../lib/nudges";
import { json } from "../../../lib/http";

/** "Send me a sample check-in" in Settings → Check-ins and notifications: writes one real check-in and pushes it now. */
export const POST: APIRoute = async () => json(await sendSampleCheckin());

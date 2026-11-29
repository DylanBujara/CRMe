import type { APIRoute } from "astro";
import { refreshSummaries } from "../../lib/summaries";
import { json } from "../../lib/http";

/** Rewrites a few out-of-date "what's going on" summaries; the app calls this in the background. */
export const POST: APIRoute = async () => json(await refreshSummaries());

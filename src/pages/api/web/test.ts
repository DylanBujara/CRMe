import type { APIRoute } from "astro";
import { testWebSearch } from "../../../lib/happenings";
import { json } from "../../../lib/http";

/** Settings → Advanced → "Test web search": one real Tavily search for the owner's city (result saved as `last_web_test`). */
export const POST: APIRoute = async () => json(await testWebSearch());

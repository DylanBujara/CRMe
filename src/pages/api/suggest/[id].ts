import type { APIRoute } from "astro";
import { getContact } from "../../../lib/db";
import { getSuggestions } from "../../../lib/suggest";
import { json } from "../../../lib/http";

/** Suggested texts to send to this person. ?fresh=1 asks for new ideas. */
export const GET: APIRoute = async ({ params, url }) => {
  const contact = await getContact(Number(params.id));
  if (!contact) return json({ error: "Not found" }, 404);
  return json({ texts: await getSuggestions(contact, url.searchParams.get("fresh") === "1") });
};

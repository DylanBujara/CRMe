import type { APIRoute } from "astro";
import { getContact } from "../../../lib/db";
import { getIdea, getSuggestions } from "../../../lib/suggest";
import { json } from "../../../lib/http";

/** Suggested texts to send to this person. ?fresh=1 asks for new ideas; ?idea=1 = only the plan idea. */
export const GET: APIRoute = async ({ params, url }) => {
  const contact = await getContact(Number(params.id));
  if (!contact) return json({ error: "Not found" }, 404);
  if (url.searchParams.get("idea") === "1") { // the "Plan idea" line and the slot-machine card
    const idea = await getIdea(contact);
    return json({ idea: idea && { headline: idea.headline, invite: idea.invite, link: idea.link ?? null, together: !!contact.with_until } });
  }
  const { texts, idea } = await getSuggestions(contact, url.searchParams.get("fresh") === "1");
  return json({ texts, idea: idea?.meet ? { headline: idea.headline, kind: idea.kind } : null });
};

import type { APIRoute } from "astro";
import { createContact, splitInterests } from "../../../lib/db";
import { json } from "../../../lib/http";

/** Add one person. Body: name, phone, email, relationship, birthday, interests, group_ids[] */
export const POST: APIRoute = async ({ request }) => {
  const body = (await request.json()) as {
    name?: string; birthday?: string; interests?: string; relationship?: string; phone?: string; email?: string; emoji?: string; city?: string; group_ids?: number[];
  };
  if (!body.name?.trim()) return json({ error: "Name is required" }, 400);
  // People added by hand need at least 2 hobbies/interests — CRMe builds its plan ideas from them
  if (splitInterests(body.interests).length < 2) return json({ error: "Add at least 2 hobbies or interests" }, 400);
  const contact = await createContact({ ...body, name: body.name, groupIds: Array.isArray(body.group_ids) ? body.group_ids : [] });
  return json({ contact });
};

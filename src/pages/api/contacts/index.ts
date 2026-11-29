import type { APIRoute } from "astro";
import { createContact } from "../../../lib/db";
import { json } from "../../../lib/http";

export const POST: APIRoute = async ({ request }) => {
  const body = (await request.json()) as { name?: string; ring?: string; birthday?: string; interests?: string; relationship?: string; phone?: string; email?: string };
  if (!body.name?.trim()) return json({ error: "Name is required" }, 400);
  const contact = await createContact({ ...body, name: body.name });
  return json({ contact });
};

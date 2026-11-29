import type { APIRoute } from "astro";
import { addMessage, getContact, updateContact } from "../../../../lib/db";
import { json } from "../../../../lib/http";

/**
 * The owner tapped "Send" on a suggested text (which opens their Messages app).
 * Counts as being in touch: they move closer to Me, and the text is kept in this chat's history.
 */
export const POST: APIRoute = async ({ params, request }) => {
  const id = Number(params.id);
  const contact = await getContact(id);
  if (!contact) return json({ error: "Not found" }, 404);
  const { text } = (await request.json()) as { text?: string };
  await updateContact(id, { last_contacted_at: new Date().toISOString() });
  const message = await addMessage(id, "user", `📤 Texted ${contact.name.split(/\s+/)[0]}: “${String(text ?? "").trim().slice(0, 300)}”`);
  return json({ ok: true, message });
};

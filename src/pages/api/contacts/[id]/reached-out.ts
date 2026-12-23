import type { APIRoute } from "astro";
import { addMessage, getContact, updateContact } from "../../../../lib/db";
import { json } from "../../../../lib/http";
import { logConnection } from "../../../../lib/rings";

/**
 * The owner tapped "Send" on a suggested text (which opens their Messages app).
 * Counts as being in touch: they move closer to Me, and the text is kept in this chat's history.
 * Body: { text, phone?, kind? } — phone = a number typed into the card when none was saved; kind "call" = they
 * tapped Call (📞), "text" (default) = Send / tapped Text. Also counts toward the Rings (rings.ts).
 */
export const POST: APIRoute = async ({ params, request }) => {
  const id = Number(params.id);
  const contact = await getContact(id);
  if (!contact) return json({ error: "Not found" }, 404);
  const { text, phone, kind } = (await request.json()) as { text?: string; phone?: string; kind?: string };
  // A number typed into the suggestion card is saved for next time.
  const fields: { last_contacted_at: string; phone?: string } = { last_contacted_at: new Date().toISOString() };
  if (!contact.phone && phone && phone.replace(/\D/g, "").length >= 7) fields.phone = phone;
  await updateContact(id, fields);
  const first = contact.name.split(/\s+/)[0];
  const body = String(text ?? "").trim().slice(0, 300);
  const call = kind === "call";
  await logConnection(id, call ? "call" : "text");
  const message = await addMessage(id, "user", call ? `📞 Called ${first}` : body ? `📤 Texted ${first}: “${body}”` : `📤 Texted ${first}`);
  return json({ ok: true, message });
};

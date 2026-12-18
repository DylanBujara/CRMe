import type { APIRoute } from "astro";
import { getContact, listMessages, markThreadRead, markThreadUnread } from "../../../lib/db";
import { json } from "../../../lib/http";

/** key = "general" or a contact id */
export const GET: APIRoute = async ({ params }) => {
  const contactId = params.key === "general" ? null : Number(params.key);
  const contact = contactId === null ? null : await getContact(contactId);
  if (contactId !== null && !contact) return json({ error: "Not found" }, 404);
  const messages = await listMessages(contactId);
  await markThreadRead(contactId);
  return json({ contact, messages });
};

/** Swipe on a conversation row: {read: true|false} marks it read or unread. */
export const POST: APIRoute = async ({ params, request }) => {
  const contactId = params.key === "general" ? null : Number(params.key);
  if (contactId !== null && !Number.isInteger(contactId)) return json({ error: "Not found" }, 404);
  const body = (await request.json().catch(() => ({}))) as { read?: unknown };
  if (typeof body.read !== "boolean") return json({ error: "Send {read: true|false}" }, 400);
  if (body.read) await markThreadRead(contactId);
  else await markThreadUnread(contactId);
  return json({ ok: true });
};

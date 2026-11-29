import type { APIRoute } from "astro";
import { getContact, listMessages, markThreadRead } from "../../../lib/db";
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

import type { APIRoute } from "astro";
import { importContacts, type IncomingContact } from "../../../lib/importer";
import { json } from "../../../lib/http";

/** Add several people at once (contact picker or .vcf card). Body: { contacts: IncomingContact[] } */
export const POST: APIRoute = async ({ request }) => {
  const { contacts } = (await request.json()) as { contacts?: IncomingContact[] };
  if (!Array.isArray(contacts) || !contacts.length) return json({ error: "No contacts" }, 400);
  const { added, updated } = await importContacts(contacts);
  return json({ added, updated });
};

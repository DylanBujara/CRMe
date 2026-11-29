import type { APIRoute } from "astro";
import { createContact, findContactByName, updateContact } from "../../../lib/db";
import { json } from "../../../lib/http";

interface Incoming {
  name?: string;
  group_id?: number;
  phone?: string;
  email?: string;
  birthday?: string | null;
}

/**
 * Add several people at once (from the phone's contact picker or a .vcf contact card).
 * Body: { contacts: Incoming[] }. Someone already in your circles (same name) is not duplicated —
 * their missing phone / email / birthday is filled in instead.
 */
export const POST: APIRoute = async ({ request }) => {
  const { contacts } = (await request.json()) as { contacts?: Incoming[] };
  if (!Array.isArray(contacts) || !contacts.length) return json({ error: "No contacts" }, 400);

  const added: string[] = [];
  const updated: string[] = [];
  for (const c of contacts.slice(0, 200)) {
    const name = String(c.name ?? "").trim().slice(0, 80);
    if (!name) continue;
    const birthday = /^(\d{4}-)?\d{2}-\d{2}$/.test(c.birthday ?? "") ? c.birthday! : null;
    const existing = await findContactByName(name);
    if (existing && existing.name.toLowerCase() === name.toLowerCase()) {
      const fill: Record<string, string> = {};
      if (!existing.phone && c.phone) fill.phone = c.phone;
      if (!existing.email && c.email) fill.email = c.email;
      if (!existing.birthday && birthday) fill.birthday = birthday;
      if (Object.keys(fill).length) {
        await updateContact(existing.id, fill);
        updated.push(name);
      }
      continue;
    }
    await createContact({ name, groupIds: c.group_id ? [Number(c.group_id)] : [], phone: c.phone, email: c.email, birthday });
    added.push(name);
  }
  return json({ added, updated });
};

import { createContact, findContactByName, updateContact } from "./db";

export interface IncomingContact {
  name?: string;
  group_id?: number;
  phone?: string;
  email?: string;
  birthday?: string | null;
}

/**
 * Adds people, never duplicating someone already in CRMe (same name) — for them, any missing
 * phone / email / birthday is filled in instead. Used by the + sheet import and the iPhone share Shortcut.
 */
export async function importContacts(contacts: IncomingContact[], defaultGroupId?: number) {
  const added: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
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
      } else unchanged.push(name);
      continue;
    }
    const groupId = c.group_id ?? defaultGroupId;
    await createContact({ name, groupIds: groupId ? [Number(groupId)] : [], phone: c.phone, email: c.email, birthday });
    added.push(name);
  }
  return { added, updated, unchanged };
}

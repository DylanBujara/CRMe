import {
  type Contact,
  type Note,
  cadenceFor,
  daysUntilBirthday,
  getContactGroupIds,
  getSetting,
  listGroups,
  listNotes,
  setSetting,
} from "./db";
import { hasAI, writeTextSuggestions } from "./ai";

/** Simple suggestions when the AI isn't available. */
function templates(c: Contact, notes: Note[]): string[] {
  const first = c.name.split(/\s+/)[0];
  const out: string[] = [];
  const bday = daysUntilBirthday(c.birthday);
  if (bday === 0) out.push(`Happy birthday ${first}! 🎂 Hope you have an amazing day!`);
  else if (bday !== null && bday <= 7) out.push(`Hey ${first}! Your birthday's coming up — any plans? 🎉`);
  if (notes.length) out.push(`Hey ${first}! Been thinking about you — how's everything going?`);
  out.push(`Hey ${first}! It's been a while — what have you been up to lately?`, `Hi ${first}! Want to catch up soon? ☕️`);
  return out.slice(0, 3);
}

/**
 * Suggested texts for a person, cached in the settings table (key `suggest:<id>`) until something about them changes
 * (a new note, a new update, or 3 days pass) — so opening a chat is instant and the free AI allowance lasts.
 */
export async function getSuggestions(c: Contact, fresh = false): Promise<string[]> {
  const notes = await listNotes(c.id, 20);
  const sig = `${notes[0]?.id ?? 0}|${c.last_contacted_at ?? ""}|${c.birthday ?? ""}`;
  const key = `suggest:${c.id}`;
  if (!fresh) {
    try {
      const cached = JSON.parse((await getSetting(key)) ?? "null") as { sig: string; at: number; texts: string[] } | null;
      if (cached && cached.sig === sig && Date.now() - cached.at < 3 * 86_400_000 && cached.texts.length) return cached.texts;
    } catch {}
  }
  let texts: string[] = [];
  if (hasAI()) {
    try {
      const [groups, ids] = await Promise.all([listGroups(), getContactGroupIds(c.id)]);
      texts = await writeTextSuggestions(c, notes, groups.filter((g) => ids.includes(g.id)).map((g) => g.name), cadenceFor(ids, groups));
    } catch (err) {
      console.error("Text suggestions failed, using templates", err);
    }
  }
  if (!texts.length) texts = templates(c, notes);
  await setSetting(key, JSON.stringify({ sig, at: Date.now(), texts }));
  return texts;
}

import { type Contact, getSetting, getSettingsByPrefix, latestNoteIds, listContacts, listNotes, setSetting } from "./db";
import { current, nextChange } from "./fresh";
import { ABOUT_TOPICS, type About, hasAI, writeProfile } from "./ai";

/**
 * What MeRM knows about each person, written by the AI from the notes (nobody fills in a form):
 *  - `text`  = the one-line "what's going on" for the conversation list
 *  - `about` = a living profile by topic (hobbies, health & fitness, food, people, work…), shown on their card and given
 *              to the AI for every reply, suggested text, check-in and plan.
 * Cached in `user_settings` as `summary:<id>` = { v, sig: newest note id, text, about }. Rewritten when there's a new note, and on the day
 * something in it is over (`until`), so "Heading to a wedding" doesn't stay there for weeks.
 */
const VERSION = 3; // 3 = events that are over drop out; older entries are rewritten once
interface Entry { v?: number; sig: number; text: string; about?: About | null; retry?: string; until?: string | null }

const parse = (raw: string | null | undefined): Entry | null => {
  try { return raw ? (JSON.parse(raw) as Entry) : null; } catch { return null; }
};
const today = () => new Date().toISOString().slice(0, 10);

export async function cachedSummaries(): Promise<{ text: Map<number, string>; stale: Set<number> }> {
  const [cache, latest] = await Promise.all([getSettingsByPrefix("summary:"), latestNoteIds()]);
  const text = new Map<number, string>();
  const stale = new Set<number>();
  for (const [contactId, noteId] of latest) {
    const e = parse(cache.get(`summary:${contactId}`));
    if (e?.text) text.set(contactId, e.text);
    // `retry` = the AI failed last time; try again another day instead of on every open
    if (!e || e.v !== VERSION || e.sig !== noteId || (e.until && e.until <= today()) || (e.retry && e.retry < today())) stale.add(contactId);
  }
  return { text, stale };
}

/** The profile of one person by topic, or null if nothing has been learned yet. */
export async function getAbout(contactId: number): Promise<About | null> {
  return parse(await getSetting(`summary:${contactId}`))?.about ?? null;
}

/** The person + their profile as plain text, for AI prompts. */
export async function withAbout(c: Contact): Promise<Contact> {
  const about = await getAbout(c.id);
  if (!about) return c;
  const lines = ABOUT_TOPICS.filter((t) => about[t.key]).map((t) => `- ${t.label}: ${about[t.key]}`);
  return { ...c, about: lines.join("\n") };
}

/** Without AI: the two newest notes, shortened. */
function simpleSummary(notes: { content: string }[]) {
  return notes.slice(0, 2).map((n) => n.content.replace(/[.!]+$/, "").slice(0, 40)).join(" · ");
}

/** Rewrites up to `limit` out-of-date profiles (called by the app in the background). */
export async function refreshSummaries(limit = 4): Promise<{ updated: number; remaining: number }> {
  const { stale } = await cachedSummaries();
  const contacts = new Map((await listContacts()).map((c) => [c.id, c] as [number, Contact]));
  const ids = [...stale].filter((id) => contacts.has(id));
  let updated = 0;
  for (const id of ids.slice(0, limit)) {
    const c = contacts.get(id)!;
    const notes = await listNotes(id, 80);
    const old = parse(await getSetting(`summary:${id}`));
    const entry: Entry = { v: VERSION, sig: Math.max(0, ...notes.map((n) => n.id)), text: "", about: old?.about ?? null, until: nextChange(notes, today()) };
    const live = current(c, notes, today());
    if (hasAI()) {
      try {
        const p = await writeProfile(c, notes);
        entry.text = p.summary.split(" · ").filter((part) => !live.isStale(part)).join(" · ");
        entry.about = p.about;
      } catch (err) {
        console.error("Profile failed", err);
        entry.retry = today();
      }
    }
    if (!entry.text) entry.text = simpleSummary(live.notes);
    await setSetting(`summary:${id}`, JSON.stringify(entry));
    updated++;
  }
  return { updated, remaining: Math.max(0, ids.length - updated) };
}

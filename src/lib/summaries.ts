import { type Contact, getSettingsByPrefix, latestNoteIds, listContacts, listNotes, setSetting } from "./db";
import { hasAI, writeSummary } from "./ai";

/**
 * One-line "what's going on" summaries for the conversation list. Cached in `settings` as
 * `summary:<id>` = { sig: newest note id, text }. They're only rewritten when there's a new note about that person.
 */
export async function cachedSummaries(): Promise<{ text: Map<number, string>; stale: Set<number> }> {
  const [cache, latest] = await Promise.all([getSettingsByPrefix("summary:"), latestNoteIds()]);
  const text = new Map<number, string>();
  const stale = new Set<number>();
  for (const [contactId, noteId] of latest) {
    const raw = cache.get(`summary:${contactId}`);
    let entry: { sig: number; text: string } | null = null;
    try { entry = raw ? JSON.parse(raw) : null; } catch {}
    if (entry?.text) text.set(contactId, entry.text);
    if (!entry || entry.sig !== noteId) stale.add(contactId);
  }
  return { text, stale };
}

/** Without AI: the two newest notes, shortened. */
function simpleSummary(notes: { content: string }[]) {
  return notes.slice(0, 2).map((n) => n.content.replace(/[.!]+$/, "").slice(0, 40)).join(" · ");
}

/** Rewrites up to `limit` out-of-date summaries (called by the app in the background). */
export async function refreshSummaries(limit = 4): Promise<{ updated: number; remaining: number }> {
  const { stale } = await cachedSummaries();
  const contacts = new Map((await listContacts()).map((c) => [c.id, c] as [number, Contact]));
  const ids = [...stale].filter((id) => contacts.has(id));
  let updated = 0;
  for (const id of ids.slice(0, limit)) {
    const c = contacts.get(id)!;
    const notes = await listNotes(id, 20);
    let text = "";
    if (hasAI()) {
      try {
        text = await writeSummary(c, notes);
      } catch (err) {
        console.error("Summary failed", err);
      }
    }
    if (!text) text = simpleSummary(notes);
    // sig = newest note id (same rule as latestNoteIds), so it's only rewritten when a new note arrives
    await setSetting(`summary:${id}`, JSON.stringify({ sig: Math.max(0, ...notes.map((n) => n.id)), text }));
    updated++;
  }
  return { updated, remaining: Math.max(0, ids.length - updated) };
}

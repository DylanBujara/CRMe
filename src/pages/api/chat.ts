import type { APIRoute } from "astro";
import {
  addMessage,
  addNote,
  goalOf,
  contactGroupMap,
  listGroups,
  findContactByName,
  getContact,
  listContacts,
  listMessages,
  listNotes,
  updateContact,
  isoDate,
} from "../../lib/db";
import { clock, getPrefs, localNow } from "../../lib/prefs";
import { chat, hasAI } from "../../lib/ai";
import { logConnection } from "../../lib/rings";
import { json } from "../../lib/http";
import { LimitReached, useQuota } from "../../lib/limits";

/**
 * The user sent a text in a thread.
 * Body: { thread: "general" | contactId, text: string }
 * Saves the message, asks the AI, saves extracted notes/contacts, returns the bot reply.
 */
export const POST: APIRoute = async ({ request }) => {
  const body = (await request.json()) as { thread: string | number; text: string };
  const text = body.text?.trim();
  if (!text) return json({ error: "Empty message" }, 400);

  const contactId = body.thread === "general" ? null : Number(body.thread);
  const focus = contactId === null ? null : await getContact(contactId);
  if (contactId !== null && !focus) return json({ error: "Contact not found" }, 404);

  const userMessage = await addMessage(contactId, "user", text);

  if (!hasAI()) {
    const reply = await addMessage(
      contactId,
      "assistant",
      focus
        ? "My AI brain isn't connected yet, but I saved that as a note! 📝"
        : "My AI brain isn't connected yet — open a person's chat and I'll save what you tell me as notes. 📝",
    );
    if (focus) await addNote(focus.id, "note", text, null);
    return json({ messages: [userMessage, reply], changes: { notes: focus ? 1 : 0, newContacts: [] } });
  }

  const [allContacts, focusNotes, history, groups, memberships, prefs] = await Promise.all([
    listContacts(),
    focus ? listNotes(focus.id, 25) : Promise.resolve([]),
    listMessages(contactId, 30),
    listGroups(),
    contactGroupMap(),
    getPrefs(),
  ]);
  const today = localNow(prefs.timezone).date;
  const idsOf = (id: number) => memberships.get(id) ?? [];

  let result;
  try {
    await useQuota("chat"); // daily limit on messages to the bot (each reply is also one AI request)
    result = await chat({
      focus,
      focusNotes,
      allContacts,
      history,
      groupNames: groups.map((g) => g.name),
      groupsOf: (id) => groups.filter((g) => idsOf(id).includes(g.id)).map((g) => g.name),
      cadenceOf: (id) => goalOf(allContacts.find((c) => c.id === id) ?? { follow_up_goal: null }),
      today,
      reminderTime: clock(prefs.notify_hour * 60),
    });
  } catch (err) {
    if (err instanceof LimitReached) {
      // Over today's limit: still keep what they said as a note, so nothing is lost.
      if (focus) await addNote(focus.id, "note", text, null);
      const reply = await addMessage(
        contactId,
        "assistant",
        `You've reached today's limit of ${err.limit} ${err.kind === "chat" ? "messages" : "AI requests"} — it resets tomorrow.${focus ? " I saved what you said as a note 📝" : ""}`,
      );
      return json({ messages: [userMessage, reply], changes: { notes: focus ? 1 : 0, newContacts: [] } });
    }
    console.error("AI chat failed", err);
    const reply = await addMessage(contactId, "assistant", "Sorry, I had trouble thinking just now. Try again in a moment? 🙏");
    return json({ messages: [userMessage, reply], changes: { notes: 0, newContacts: [] } });
  }

  // (People are never added automatically from chat — the owner adds them with the + button.)
  const newContacts: string[] = [];

  // Resolve a name the AI used → contact (defaults to this thread's person)
  const resolve = async (name: string) => (name ? await findContactByName(name) : null) ?? focus;

  // 2) Profile updates
  for (const u of result.contact_updates) {
    const c = await resolve(u.contact_name);
    if (!c) continue;
    const fields: Record<string, string> = {};
    if (u.birthday) fields.birthday = u.birthday;
    // A relationship is a short label ("Sister", "Coworker") — ignore anything long or that looks like the bot's reply
    const rel = u.relationship?.trim() ?? "";
    if (rel && rel.length <= 30 && !/[?!:)]/.test(rel) && !result.reply.includes(rel)) fields.relationship = rel;
    if (u.add_interests.length) {
      const existing = c.interests.split(",").map((s) => s.trim()).filter(Boolean);
      const merged = [...new Set([...existing, ...u.add_interests.map((s) => s.trim())])];
      fields.interests = merged.join(", ");
    }
    await updateContact(c.id, fields);
  }

  // 3) Notes
  let noteCount = 0;
  const touched = new Set<number>();
  const met = new Set<number>();
  for (const n of result.notes) {
    const c = await resolve(n.contact_name);
    if (!c) continue;
    await addNote(c.id, n.kind, n.content, n.event_date, typeof n.with_user === "boolean" ? n.with_user : null);
    touched.add(c.id);
    // Rings: they were together (not a future plan) → counts as seeing them in person
    if (n.with_user === true && (!isoDate(n.event_date) || isoDate(n.event_date)! <= today)) met.add(c.id);
    noteCount++;
  }

  // 3b) Reminders → a dated "reminder" note; the hourly job notifies the owner that day (scheduled.ts)
  for (const r of result.reminders) {
    const c = await resolve(r.contact_name);
    const date = isoDate(r.date);
    if (!c || !date || !r.text?.trim() || date < today) continue;
    await addNote(c.id, "reminder", r.text.trim(), date);
    noteCount++;
  }

  // 4) Mark people as caught up with (resets their "overdue" color on the circle)
  for (const name of result.caught_up_with) {
    const c = await resolve(name);
    if (!c) continue;
    touched.add(c.id);
    if (!met.has(c.id)) await logConnection(c.id, "catchup");
  }
  for (const id of met) await logConnection(id, "meet"); // in person (also counts for "anyone" rings)
  const now = new Date().toISOString();
  for (const id of touched) await updateContact(id, { last_contacted_at: now });

  const reply = await addMessage(contactId, "assistant", result.reply);
  return json({ messages: [userMessage, reply], changes: { notes: noteCount, newContacts } });
};

import type { APIRoute } from "astro";
import {
  addMessage,
  addNote,
  goalOf,
  contactGroupMap,
  createContact,
  findGroupByName,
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
import { json } from "../../lib/http";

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
    console.error("AI chat failed", err);
    const reply = await addMessage(contactId, "assistant", "Sorry, I had trouble thinking just now. Try again in a moment? 🙏");
    return json({ messages: [userMessage, reply], changes: { notes: 0, newContacts: [] } });
  }

  // 1) New people
  const newContacts: string[] = [];
  for (const nc of result.new_contacts) {
    if (!nc.name.trim() || (await findContactByName(nc.name))) continue;
    // Put them in the group the AI picked; otherwise "Friends" if it exists.
    const group = (nc.group && (await findGroupByName(nc.group))) || (await findGroupByName("Friends"));
    await createContact({ ...nc, groupIds: group ? [group.id] : [] });
    newContacts.push(nc.name);
  }

  // Resolve a name the AI used → contact (defaults to this thread's person)
  const resolve = async (name: string) => (name ? await findContactByName(name) : null) ?? focus;

  // 2) Profile updates
  for (const u of result.contact_updates) {
    const c = await resolve(u.contact_name);
    if (!c) continue;
    const fields: Record<string, string> = {};
    if (u.birthday) fields.birthday = u.birthday;
    if (u.relationship) fields.relationship = u.relationship;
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
  for (const n of result.notes) {
    const c = await resolve(n.contact_name);
    if (!c) continue;
    await addNote(c.id, n.kind, n.content, n.event_date);
    touched.add(c.id);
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
    if (c) touched.add(c.id);
  }
  const now = new Date().toISOString();
  for (const id of touched) await updateContact(id, { last_contacted_at: now });

  const reply = await addMessage(contactId, "assistant", result.reply);
  return json({ messages: [userMessage, reply], changes: { notes: noteCount, newContacts } });
};

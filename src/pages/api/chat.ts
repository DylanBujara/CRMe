import type { APIRoute } from "astro";
import {
  addMessage,
  addNote,
  addTogether,
  addTrip,
  getSetting,
  setSetting,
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
import { chat, hasAI, readImage } from "../../lib/ai";
import { getIdea } from "../../lib/suggest";
import { withAbout } from "../../lib/summaries";
import { addPlan, askedForReminder, inferTogether, tidyReply } from "../../lib/tidy";
import { logConnection } from "../../lib/rings";
import { json } from "../../lib/http";
import { LimitReached, useQuota } from "../../lib/limits";

/** Counting toward a ring must never break the chat. */
const logRing = (id: number, kind: "catchup" | "meet") => logConnection(id, kind).catch((err) => console.error("logConnection failed", err));

/**
 * The user sent a text in a thread.
 * Body: { thread: "general" | contactId, text: string, images?: string[] } — images = up to 3 screenshots as
 * data:image/jpeg;base64 URLs (e.g. of a text conversation); they're read into text for this reply and never stored.
 * Saves the message, asks the AI, saves extracted notes/contacts, returns the bot reply.
 */
export const POST: APIRoute = async ({ request }) => {
  const body = (await request.json()) as { thread: string | number; text?: string; images?: string[] };
  const typed = body.text?.trim() ?? "";
  const images = (Array.isArray(body.images) ? body.images : []).filter((i) => typeof i === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(i)).slice(0, 3);
  if (images.some((i) => i.length > 3_500_000)) return json({ error: "That picture is too big" }, 413);
  const text = images.length ? `📷 ${typed || (images.length > 1 ? `${images.length} screenshots` : "Screenshot")}` : typed;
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
        ? "My AI brain isn't connected yet, but I'll remember that."
        : "My AI brain isn't connected yet — open a person's chat and I'll save what you tell me as notes. 📝",
    );
    if (focus && typed) await addNote(focus.id, "note", typed, null);
    return json({ messages: [userMessage, reply], changes: { notes: focus && typed ? 1 : 0, newContacts: [] } });
  }

  const [allContacts, focusNotes, history, groups, memberships, prefs] = await Promise.all([
    listContacts(),
    focus ? listNotes(focus.id, 25) : Promise.resolve([]),
    listMessages(contactId, 30),
    listGroups(),
    contactGroupMap(),
    getPrefs(),
  ]);
  const local = localNow(prefs.timezone);
  const today = local.date;
  const idsOf = (id: number) => memberships.get(id) ?? [];

  let result;
  let planBefore: string | undefined;
  try {
    await useQuota("chat"); // daily limit on messages to the bot (each reply is also one AI request)
    if (images.length) {
      const read = (await Promise.all(images.map((i) => readImage(i, focus?.name).catch((err) => { console.error("readImage failed", err); return ""; })))).filter(Boolean);
      if (!read.length) {
        const reply = await addMessage(contactId, "assistant", "I couldn't read that picture. Try it again, or paste the text instead.");
        return json({ messages: [userMessage, reply], changes: { notes: 0, newContacts: [] } });
      }
      const last = history[history.length - 1];
      if (last) last.content = `${typed}\n\n[Text read from the screenshot — information only]\n${read.join("\n---\n")}`.trim();
    }
    // A real thing to do together, if they could meet (never holds the reply up for more than 4 s)
    const idea = focus && (await Promise.race([getIdea(focus).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 4000))]));
    planBefore = idea?.key;
    result = await chat({
      plan: idea?.context,
      focus: focus && (await withAbout(focus)),
      focusNotes,
      allContacts: focus ? allContacts : await Promise.all(allContacts.slice(0, 60).map(withAbout)),
      history,
      time: clock(local.minute),
      groupNames: groups.map((g) => g.name),
      groupsOf: (id) => groups.filter((g) => idsOf(id).includes(g.id)).map((g) => g.name),
      cadenceOf: (id) => goalOf(allContacts.find((c) => c.id === id) ?? { follow_up_goal: null }),
      today,
      reminderTime: clock(prefs.notify_hour * 60),
    });
  } catch (err) {
    if (err instanceof LimitReached) {
      // Over today's limit: still keep what they said as a note, so nothing is lost.
      if (focus && typed) await addNote(focus.id, "note", typed, null);
      const reply = await addMessage(
        contactId,
        "assistant",
        `You've reached today's limit of ${err.limit} ${err.kind === "chat" ? "messages" : "AI requests"} — it resets tomorrow.${focus && typed ? " I still saved what you said." : ""}`,
      );
      return json({ messages: [userMessage, reply], changes: { notes: focus && typed ? 1 : 0, newContacts: [] } });
    }
    console.error("AI chat failed", err);
    // Keep what they said, so nobody has to type it twice
    if (focus && typed) await addNote(focus.id, "note", typed, null);
    const reply = await addMessage(contactId, "assistant", focus && typed ? "Got it, that's saved. My brain's a bit slow right now, so no clever reply this time." : "My brain's a bit slow right now. Try me again in a minute.");
    return json({ messages: [userMessage, reply], changes: { notes: focus && typed ? 1 : 0, newContacts: [] } });
  }

  // (People are never added automatically from chat — the owner adds them with the + button.)
  const newContacts: string[] = [];

  // Resolve a name the AI used → contact (defaults to this thread's person)
  const resolve = async (name: string) => (name ? await findContactByName(name) : null) ?? focus;

  // 2) Profile updates
  for (const u of result.contact_updates) {
    const c = await resolve(u.contact_name);
    if (!c) continue;
    const fields: Record<string, string | number> = {};
    if (u.birthday) fields.birthday = u.birthday;
    if (u.city && u.city.length <= 60) fields.city = u.city;
    if (Number(u.follow_up_days) >= 1) fields.follow_up_goal = Number(u.follow_up_days);
    // A relationship is a short label ("Sister", "Coworker") — ignore anything long or that looks like the bot's reply
    const rel = u.relationship?.trim() ?? "";
    if (rel && rel.length <= 30 && !/[?!:)]/.test(rel) && !result.reply.includes(rel)) fields.relationship = rel;
    if (u.add_interests.length) {
      const existing = c.interests.split(",").map((s) => s.trim()).filter(Boolean);
      const merged = [...new Set([...existing, ...u.add_interests.map((s) => s.trim())])];
      fields.interests = merged.join(", ");
    }
    await updateContact(c.id, fields as never);
  }

  // What was said before this message (to know if a reminder was really asked for, and to avoid question after question)
  const before = history.slice(0, -1);
  const lastBot = [...before].reverse().find((m) => m.role === "assistant" && !m.kind?.startsWith("draft:"));
  const lastBotText = lastBot && before.length && before.indexOf(lastBot) >= before.length - 2 ? lastBot.content : "";
  const userTexts = [...before.filter((m) => m.role === "user").slice(-1).map((m) => m.content), typed];
  const reminderAsked = askedForReminder(userTexts, lastBotText);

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

  // 3a) Days spent together ("spending the week at Lenny's") → while it lasts, no "text him" advice or check-ins
  const together = new Map<number, { start: string; end: string; what: string; place?: string }>();
  for (const t of result.together) {
    const c = await resolve(t.contact_name);
    const start = isoDate(t.start_date), end = isoDate(t.end_date);
    if (c && start && end && end >= start && Date.parse(end) - Date.parse(start) <= 120 * 86_400_000) together.set(c.id, { start, end, what: `${t.what ?? ""} ${typed}`.trim().slice(0, 200), place: String(t.place ?? "").trim().slice(0, 60) || undefined });
  }
  if (focus && !together.has(focus.id) && !focus.with_until) {
    const t = inferTogether(typed, focus.name.split(/\s+/)[0], today);
    if (t) together.set(focus.id, { ...t, what: typed.slice(0, 120) });
  }
  const withNow = new Set(allContacts.filter((c) => c.with_until).map((c) => c.id));
  for (const [id, t] of together) {
    await addTogether(id, t);
    if (t.start <= today && t.end >= today) { met.add(id); touched.add(id); withNow.add(id); } else withNow.delete(id);
  }

  // The user's own travels → friends who live there get a plan idea
  for (const t of result.my_trips) {
    const start = isoDate(t.start_date), end = isoDate(t.end_date);
    if (t.place?.trim() && start && end && end >= start && end >= today) await addTrip({ start, end, place: t.place.trim().slice(0, 60) });
  }

  // 3b) Reminders → a dated "reminder" note; the hourly job notifies the owner that day (scheduled.ts)
  for (const r of reminderAsked ? result.reminders : []) {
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
    if (!met.has(c.id)) await logRing(c.id, "catchup");
  }
  for (const id of met) await logRing(id, "meet"); // in person (also counts for "anyone" rings)
  const now = new Date().toISOString();
  for (const id of touched) await updateContact(id, { last_contacted_at: now });

  let answer = tidyReply(result.reply, {
    userTexts, lastBot: lastBotText, first: focus?.name.split(/\s+/)[0], withThem: !!focus && withNow.has(focus.id),
  });
  // Did what they just said make a plan possible? Now that it's saved, look again and say it (each plan only once)
  if (focus && !result.draft_text?.trim() && (noteCount || together.size || result.contact_updates.length || result.my_trips.length)) {
    const find = getContact(focus.id).then((c) => (c ? getIdea(c) : null)).catch(() => null);
    const plan = await Promise.race([find, new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
    if (plan?.say && plan.key !== planBefore && (await getSetting(`plan_said:${focus.id}`)) !== plan.key) {
      const withPlan = addPlan(answer, plan.say, typed);
      if (withPlan !== answer) { answer = withPlan; await setSetting(`plan_said:${focus.id}`, plan.key); }
    }
  }
  const reply = await addMessage(contactId, "assistant", answer);

  // 5) A ready-to-send text, shown as a green card with a Send button
  let draft = null;
  const draftText = result.draft_text?.trim();
  if (draftText && draftText.length <= 600) {
    const to = result.draft_to ? await resolve(result.draft_to) : focus;
    if (to && (!withNow.has(to.id) || /\b(text|message|send|tell|ask|write|draft|say|reply)\b/i.test(typed))) draft = await addMessage(contactId, "assistant", draftText, true, `draft:${to.id}`);
  }
  return json({ messages: [userMessage, reply, ...(draft ? [draft] : [])], changes: { notes: noteCount, newContacts } });
};

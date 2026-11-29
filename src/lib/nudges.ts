import {
  type Contact,
  addMessage,
  daysSince,
  daysUntilBirthday,
  getSetting,
  listContacts,
  listMessages,
  listNotes,
  RING_CADENCE_DAYS,
  setSetting,
} from "./db";
import { hasAI, writeNudges } from "./ai";

const MAX_NUDGES_PER_DAY = 3;

/** Pick who the bot should check in about today, most important first. */
async function pickPeople(contacts: Contact[]) {
  const now = new Date();
  const scored: { contact: Contact; score: number; reason: string }[] = [];
  for (const c of contacts) {
    const bday = daysUntilBirthday(c.birthday, now);
    const since = daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0;
    const cadence = RING_CADENCE_DAYS[c.ring];
    if (bday !== null && bday <= 7) {
      scored.push({ contact: c, score: 100 - bday, reason: bday === 0 ? "birthday is TODAY" : `birthday in ${bday} days` });
    } else if (since >= cadence) {
      scored.push({ contact: c, score: since / cadence, reason: `no update logged in ${since} days (goal: every ${cadence})` });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  // Skip anyone whose thread already ends with an unanswered bot question.
  const picked: typeof scored = [];
  for (const s of scored) {
    if (picked.length >= MAX_NUDGES_PER_DAY) break;
    const last = (await listMessages(s.contact.id, 1))[0];
    if (last?.role === "assistant" && daysSince(last.created_at, now)! < 3) continue;
    picked.push(s);
  }
  return picked;
}

function templateNudge(c: Contact, reason: string) {
  if (reason.includes("birthday")) return `🎂 ${c.name}'s ${reason.replace("birthday ", "birthday is ")}! Any plans to celebrate?`;
  return `It's been a while — what's ${c.name} been up to lately?`;
}

/** Creates today's check-in messages once per day. Returns how many were created. */
export async function runDailyNudges(force = false): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  if (!force && (await getSetting("last_nudge_date")) === today) return 0;
  await setSetting("last_nudge_date", today);

  const picked = await pickPeople(await listContacts());
  if (!picked.length) return 0;

  const withNotes = await Promise.all(
    picked.map(async (p) => ({ contact: p.contact, reason: p.reason, notes: await listNotes(p.contact.id, 15) })),
  );

  let messages: { contact_id: number; message: string }[] = [];
  if (hasAI()) {
    try {
      messages = await writeNudges(withNotes);
    } catch (err) {
      console.error("AI nudge failed, using templates", err);
    }
  }
  if (!messages.length) {
    messages = withNotes.map((p) => ({ contact_id: p.contact.id, message: templateNudge(p.contact, p.reason) }));
  }

  const validIds = new Set(picked.map((p) => p.contact.id));
  let count = 0;
  for (const m of messages) {
    if (!validIds.has(m.contact_id)) continue;
    await addMessage(m.contact_id, "assistant", m.message, false);
    count++;
  }
  return count;
}

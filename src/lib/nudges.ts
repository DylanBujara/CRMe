import {
  type Contact,
  type Group,
  addMessage,
  cadenceFor,
  contactGroupMap,
  listGroups,
  daysSince,
  daysUntilBirthday,
  getSetting,
  listContacts,
  listMessages,
  listNotes,
  setSetting,
} from "./db";
import { hasAI, writeNudges } from "./ai";
import { availabilityOn, getPrefs, localNow, type Prefs } from "./prefs";

/** Pick who the bot should check in about, most important first. */
async function pickPeople(contacts: Contact[], prefs: Prefs, groups: Group[], memberships: Map<number, number[]>) {
  const now = new Date();
  const scored: { contact: Contact; score: number; reason: string }[] = [];
  for (const c of contacts) {
    const bday = daysUntilBirthday(c.birthday, now);
    const since = daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0;
    const goal = cadenceFor(memberships.get(c.id) ?? [], groups);
    if (bday !== null && bday <= prefs.birthday_lead_days) {
      scored.push({ contact: c, score: 100 - bday, reason: bday === 0 ? "birthday is TODAY" : bday === 1 ? "birthday tomorrow" : `birthday in ${bday} days` });
    } else if (since >= goal) {
      scored.push({ contact: c, score: since / goal, reason: `no update logged in ${since} days (goal: every ${goal})` });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  // Skip anyone whose thread already ends with a recent unanswered bot question.
  const picked: typeof scored = [];
  for (const s of scored) {
    if (picked.length >= prefs.nudges_per_day) break;
    const last = (await listMessages(s.contact.id, 1))[0];
    if (last?.role === "assistant" && daysSince(last.created_at, now)! < 3) continue;
    picked.push(s);
  }
  return picked;
}

function templateNudge(c: Contact, reason: string) {
  if (reason === "birthday is TODAY") return `🎂 It's ${c.name}'s birthday today! Have you sent a message?`;
  if (reason === "birthday tomorrow") return `🎂 ${c.name}'s birthday is tomorrow! Any plans to celebrate?`;
  if (reason.startsWith("birthday in")) return `🎂 ${c.name}'s ${reason.replace("birthday in", "birthday is in")}! Any plans to celebrate?`;
  return `It's been a while — what's ${c.name} been up to lately?`;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Creates the bot's check-in messages, at most once per "nudge_interval_days" (Settings → Check-ins).
 * Runs when the app opens and from the hourly scheduled job. Returns how many were created.
 */
export async function runDailyNudges(force = false): Promise<number> {
  const prefs = await getPrefs();
  const today = localNow(prefs.timezone).date;
  if (!force) {
    if (!prefs.nudges_enabled) return 0;
    if (availabilityOn(prefs, today) === 0) return 0; // marked "Busy" today in Settings → About you
    const last = await getSetting("last_nudge_date");
    if (last && daysBetween(last, today) < prefs.nudge_interval_days) return 0;
  }
  await setSetting("last_nudge_date", today);

  const [contacts, groups, memberships] = await Promise.all([listContacts(), listGroups(), contactGroupMap()]);
  const picked = await pickPeople(contacts, prefs, groups, memberships);
  if (!picked.length) return 0;

  const withNotes = await Promise.all(
    picked.map(async (p) => {
      const ids = memberships.get(p.contact.id) ?? [];
      return {
        contact: p.contact,
        reason: p.reason,
        notes: await listNotes(p.contact.id, 15),
        groups: groups.filter((g) => ids.includes(g.id)).map((g) => g.name),
        cadence: cadenceFor(ids, groups),
      };
    }),
  );

  let messages: { contact_id: number; message: string }[] = [];
  if (hasAI()) {
    try {
      messages = await writeNudges(withNotes);
    } catch (err) {
      console.error("AI nudge failed, using templates", err);
    }
  }
  const validIds = new Set(picked.map((p) => p.contact.id));
  messages = messages.filter((m) => validIds.has(m.contact_id) && m.message?.trim());
  if (!messages.length) {
    messages = withNotes.map((p) => ({ contact_id: p.contact.id, message: templateNudge(p.contact, p.reason) }));
  }

  for (const m of messages) await addMessage(m.contact_id, "assistant", m.message, false);
  return messages.length;
}

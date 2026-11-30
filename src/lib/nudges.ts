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
  recentCheckins,
  setSetting,
} from "./db";
import { hasAI, writeNudges } from "./ai";
import { availabilityOn, getPrefs, localNow, type Prefs } from "./prefs";

/** Check-ins a week for people who aren't in any group (they're only asked about once overdue). */
const UNGROUPED_PER_WEEK = 1;
const WEEK_MS = 7 * 86_400_000;

/**
 * Picks who the bot should check in about.
 * - Birthdays within the heads-up window always get through.
 * - Otherwise each group has a weekly number of check-ins (Settings → Check-ins). Check-ins already asked this week
 *   count against every group the person is in; CRMe fills the rest with the group's members you're most overdue with.
 * - At most `nudges_per_day` per run; nobody is asked about twice within 3 days.
 */
async function pickPeople(contacts: Contact[], prefs: Prefs, groups: Group[], memberships: Map<number, number[]>) {
  const now = new Date();
  const recent = await recentCheckins(new Date(now.getTime() - WEEK_MS).toISOString());
  const recentByContact = new Map<number, number>(); // contact → newest check-in time
  for (const r of recent) recentByContact.set(r.contact_id, Math.max(recentByContact.get(r.contact_id) ?? 0, Date.parse(r.created_at)));

  // How many check-ins each group still has left this week
  const remaining = new Map<number, number>(groups.map((g) => [g.id, g.checkins_per_week]));
  let ungroupedLeft = UNGROUPED_PER_WEEK;
  for (const r of recent) {
    const ids = memberships.get(r.contact_id) ?? [];
    if (!ids.length) ungroupedLeft--;
    for (const id of ids) remaining.set(id, (remaining.get(id) ?? 0) - 1);
  }

  const scored: { contact: Contact; score: number; reason: string; birthday: boolean }[] = [];
  for (const c of contacts) {
    const lastAsked = recentByContact.get(c.id);
    if (lastAsked && now.getTime() - lastAsked < 3 * 86_400_000) continue; // asked recently
    const ids = memberships.get(c.id) ?? [];
    const bday = daysUntilBirthday(c.birthday, now);
    const since = daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0;
    const goal = cadenceFor(ids, groups);
    if (bday !== null && bday <= prefs.birthday_lead_days) {
      if (lastAsked) continue; // already asked about them this week — don't repeat the birthday reminder
      scored.push({ contact: c, score: 1000 - bday, birthday: true, reason: bday === 0 ? "birthday is TODAY" : bday === 1 ? "birthday tomorrow" : `birthday in ${bday} days` });
    } else if (ids.length || since >= goal) {
      const reason = since >= goal ? `no update logged in ${since} days (goal: every ${goal})` : `regular check-in (last update ${since} days ago)`;
      scored.push({ contact: c, score: since / goal, birthday: false, reason });
    }
  }
  scored.sort((a, b) => b.score - a.score);

  const picked: typeof scored = [];
  for (const s of scored) {
    if (picked.length >= prefs.nudges_per_day) break;
    const last = (await listMessages(s.contact.id, 1))[0];
    if (last?.role === "assistant" && daysSince(last.created_at, now)! < 3) continue; // unanswered question waiting
    const ids = memberships.get(s.contact.id) ?? [];
    if (!s.birthday) {
      // Needs room in at least one of their groups' weekly numbers
      const open = ids.length ? ids.some((id) => (remaining.get(id) ?? 0) > 0) : ungroupedLeft > 0;
      if (!open) continue;
    }
    if (ids.length) for (const id of ids) remaining.set(id, (remaining.get(id) ?? 0) - 1);
    else ungroupedLeft--;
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

  for (const m of messages) await addMessage(m.contact_id, "assistant", m.message, false, "checkin");
  return messages.length;
}

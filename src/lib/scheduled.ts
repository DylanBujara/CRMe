import {
  type Contact,
  daysUntilBirthday,
  db,
  getSetting,
  listContacts,
  setSetting,
  unreadBotMessagesSince,
} from "./db";
import { runDailyNudges } from "./nudges";
import { availabilityOn, checkinHour, getPrefs, localNow } from "./prefs";
import { countSubscriptions, sendToAll } from "./webpush";

/** Birthdays and dated plans happening today or tomorrow — worth a heads-up even outside your free time. */
async function timeSensitive(today: string, tomorrow: string, now: Date): Promise<string[]> {
  const items: string[] = [];
  const first = (c: Pick<Contact, "name">) => c.name.split(/\s+/)[0];
  for (const c of await listContacts()) {
    const d = daysUntilBirthday(c.birthday, now);
    if (d === 0) items.push(`🎂 It's ${first(c)}'s birthday today!`);
    else if (d === 1) items.push(`🎂 ${first(c)}'s birthday is tomorrow`);
  }
  const { results } = await db()
    .prepare(
      `SELECT n.content, n.event_date, c.name FROM notes n JOIN contacts c ON c.id = n.contact_id
       WHERE n.event_date IN (?, ?) ORDER BY n.event_date, n.id`,
    )
    .bind(today, tomorrow)
    .all<{ content: string; event_date: string; name: string }>();
  for (const r of results) {
    items.push(`📅 ${r.name.split(/\s+/)[0]}: ${r.content.replace(/[.!]+$/, "")} — ${r.event_date === today ? "today" : "tomorrow"}`);
  }
  return items;
}

/**
 * Runs every hour (cron in wrangler.jsonc). Two kinds of notification, each at most once a day:
 *  1. Check-ins — only when you're available (Settings → About you): at the start of your best time to chat
 *     (skipping your drive times), and never on days marked Busy.
 *  2. Heads-ups — birthdays / dated plans happening today or tomorrow, at your "Time-sensitive reminders" hour
 *     (notify_hour), even on busy days or outside your free time, so you don't miss them.
 */
export async function runScheduled(now = new Date()) {
  const prefs = await getPrefs();
  const { date, hour } = localNow(prefs.timezone, now);
  const tomorrow = localNow(prefs.timezone, new Date(now.getTime() + 86_400_000)).date;
  const hasDevices = (await countSubscriptions()) > 0;

  // 1) Time-sensitive heads-up
  if (hour === prefs.notify_hour && (await getSetting("last_urgent_date")) !== date) {
    await setSetting("last_urgent_date", date);
    const items = hasDevices ? await timeSensitive(date, tomorrow, now) : [];
    if (items.length) {
      const result = await sendToAll({
        title: items.length === 1 ? "CRMe · Heads-up" : `CRMe · ${items.length} heads-ups`,
        body: items.slice(0, 3).join("\n"),
        url: "/",
        tag: `headsup-${date}`,
      });
      console.log("Heads-up push", { items: items.length, ...result });
    }
  }

  // 2) Check-ins, only during your available time
  if (availabilityOn(prefs, date) === 0) return; // busy day
  if (hour !== checkinHour(prefs)) return;
  if ((await getSetting("last_push_date")) === date) return;
  await setSetting("last_push_date", date);

  await runDailyNudges();

  if (!hasDevices) return;
  const since = (await getSetting("last_push_at")) ?? "1970-01-01";
  const unread = await unreadBotMessagesSince(since);
  await setSetting("last_push_at", now.toISOString());
  if (!unread.length) return;

  const first = unread[unread.length - 1];
  const title = unread.length === 1 ? `CRMe · ${first.name ?? "Check-in"}` : `CRMe · ${unread.length} check-ins`;
  const result = await sendToAll({ title, body: first.content, url: "/", tag: `checkins-${date}` });
  console.log("Check-ins push", { unread: unread.length, ...result });
}

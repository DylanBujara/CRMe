import {
  type Contact,
  addMessage,
  datedNotes,
  daysUntilBirthday,
  deleteSetting,
  getSetting,
  listContacts,
  setSetting,
  unreadBotMessagesSince,
} from "./db";
import { runDailyNudges, sendSampleCheckin } from "./nudges";
import { type AiEngine, testEngine } from "./ai";
import { availabilityOn, checkinHour, getPrefs, localNow } from "./prefs";
import { countSubscriptions, sendToAll } from "./webpush";

/**
 * Reminders you asked for ("remind me to call Dan tomorrow") that are due today + birthdays and dated plans happening
 * today or tomorrow — worth a heads-up even outside your free time. Today's reminders are also posted in that
 * person's chat (once).
 */
async function timeSensitive(today: string, tomorrow: string, now: Date): Promise<string[]> {
  const items: string[] = [];
  const first = (c: Pick<Contact, "name">) => c.name.split(/\s+/)[0];
  const dated = await datedNotes(today, tomorrow);
  for (const r of dated.filter((r) => r.kind === "reminder" && r.event_date === today)) {
    items.push(`⏰ ${r.content.replace(/[.!]+$/, "")}`);
    await addMessage(r.contact_id, "assistant", `⏰ Reminder: ${r.content.replace(/[.!]+$/, "")} — today.`, false, "reminder");
  }
  for (const c of await listContacts()) {
    const d = daysUntilBirthday(c.birthday, now);
    if (d === 0) items.push(`🎂 It's ${first(c)}'s birthday today!`);
    else if (d === 1) items.push(`🎂 ${first(c)}'s birthday is tomorrow`);
  }
  for (const r of dated.filter((r) => r.kind !== "reminder")) {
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

  // 0) A sample check-in was requested (the `send_sample_push` setting) — send it now, once
  if (await getSetting("send_sample_push")) {
    await deleteSetting("send_sample_push");
    console.log("Sample check-in", await sendSampleCheckin());
  }

  // 0b) AI test requested (the `run_ai_test` setting = comma list like "gpt_oss,llama") — results saved as last_ai_test:*
  const tests = await getSetting("run_ai_test");
  if (tests) {
    await deleteSetting("run_ai_test");
    for (const e of tests.split(",").map((s) => s.trim()) as AiEngine[]) {
      if (["llama", "gpt_oss", "claude", "openai"].includes(e)) console.log("AI test", await testEngine(e));
    }
  }

  // 1) Time-sensitive heads-up (+ reminders due today)
  if (hour === prefs.notify_hour && (await getSetting("last_urgent_date")) !== date) {
    await setSetting("last_urgent_date", date);
    const items = await timeSensitive(date, tomorrow, now);
    if (items.length && hasDevices) {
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

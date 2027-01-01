import {
  type Contact,
  addMessage,
  datedNotes,
  daysUntilBirthday,
  daysSince,
  deleteSetting,
  getSetting,
  listContacts,
  setSetting,
  staleness,
  unreadBotMessagesSince,
} from "./db";
import { runDailyNudges, sendSampleCheckin } from "./nudges";
import { testWebSearch } from "./happenings";
import { type AiEngine, testEngine } from "./ai";
import { availabilityOn, checkinMinute, driveMinutes, getPrefs, localNow } from "./prefs";
import { countSubscriptions, sendToAll } from "./webpush";
import { checkinPush, noEmoji, reachOutPush } from "./pushtext";
import { ringNudge } from "./ringpush";
import { asUser, type User } from "./user";
import { db } from "./db";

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
    items.push(`Reminder: ${r.content.replace(/[.!]+$/, "")}`);
    await addMessage(r.contact_id, "assistant", `⏰ Reminder: ${r.content.replace(/[.!]+$/, "")} — today.`, false, "reminder");
  }
  const people = await listContacts();
  const withYou = new Set(people.filter((c) => c.with_until).map((c) => c.id));
  for (const c of people) {
    const d = daysUntilBirthday(c.birthday, now);
    if (d === 0) items.push(`It's ${first(c)}'s birthday today`);
    else if (d === 1) items.push(`${first(c)}'s birthday is tomorrow`);
  }
  for (const r of dated.filter((r) => r.kind !== "reminder" && !withYou.has(r.contact_id))) {
    items.push(`${r.name.split(/\s+/)[0]}: ${r.content.replace(/[.!]+$/, "")} — ${r.event_date === today ? "today" : "tomorrow"}`);
  }
  return items;
}

/**
 * Runs every 15 minutes (cron in wrangler.jsonc). Kinds of notification, each at most once a day:
 *  1. Check-ins — only when you're available (Settings → Your schedule): at a different moment each day inside your free
 *     windows / best time to chat (checkinMinute), never during a drive and never on days with no free time.
 *  1b. Drive-time nudges — during each drive you set, a "hands-free call" suggestion for someone you're overdue with.
 *  2. Heads-ups — birthdays / dated plans happening today or tomorrow, at your "Time-sensitive reminders" hour
 *     (notify_hour), even on busy days or outside your free time, so you don't miss them.
 */
export async function runScheduled(now = new Date()) {
  // Each account in turn, with only its own people, settings and phones. One account failing never stops the others.
  const { results } = await db().prepare("SELECT id, email, name, is_admin FROM users WHERE disabled = 0 ORDER BY id").all<User>();
  for (const user of results) {
    try {
      await asUser(user, () => runForAccount(now));
    } catch (err) {
      console.error("Scheduled job failed for account", user.id, err);
    }
  }
}

async function runForAccount(now: Date) {
  const prefs = await getPrefs();
  const { date, hour, minute } = localNow(prefs.timezone, now);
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

  // 0c) Web search test requested (the `run_web_test` setting) — result saved as last_web_test
  if (await getSetting("run_web_test")) {
    await deleteSetting("run_web_test");
    console.log("Web search test", await testWebSearch());
  }

  // 1) Time-sensitive heads-up (+ reminders due today)
  if (hour === prefs.notify_hour && (await getSetting("last_urgent_date")) !== date) {
    await setSetting("last_urgent_date", date);
    const items = await timeSensitive(date, tomorrow, now);
    if (items.length && hasDevices) {
      const result = await sendToAll({
        // One thing per notification, no emoji (owner): the most important item, plus a count of the rest
        title: "Heads-up",
        body: noEmoji(items[0]) + (items.length > 1 ? ` (+${items.length - 1} more)` : ""),
        url: "/",
        tag: `headsup-${date}`,
      });
      console.log("Heads-up push", { items: items.length, ...result });
    }
  }

  // 2) Check-ins, only during your available time
  if (availabilityOn(prefs, date) === 0) return; // busy day

  // 2b) On a drive: suggest a hands-free call with someone you're overdue with (never a text)
  for (const d of driveMinutes(prefs, date)) {
    const key = `last_drive_${d.slot}`;
    if (minute < d.minute || minute > d.minute + 60 || (await getSetting(key)) === date) continue;
    await setSetting(key, date);
    if (!hasDevices) continue;
    const who = (await listContacts())
      .filter((c) => !c.with_until && !c.no_checkins && c.follow_up_goal && c.phone && (staleness(c, c.follow_up_goal, now) ?? 0) >= 1)
      .map((c) => ({ c, late: (daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0) / c.follow_up_goal! }))
      .sort((a, b) => b.late - a.late)[0]?.c;
    if (!who) continue;
    const first = who.name.split(/\s+/)[0];
    const days = daysSince(who.last_contacted_at ?? who.created_at, now) ?? 0;
    const result = await sendToAll({
      title: `Call ${first} on your drive`,
      body: `It's been ${days} days. Just say "Hey Siri, call ${first}".`,
      url: "/", tag: `drive-${date}-${d.slot}`,
    });
    console.log("Drive push", { who: who.id, ...result });
  }

  // 2c) Ring almost closed (Settings → Goals and groups): one short push naming who would close it, at most once a day and once per
  //     ring per period, in the evening part of your free time (a while after the check-ins push).
  if (prefs.ring_nudges && hasDevices) {
    const ringAt = Math.min(21 * 60 + 30, Math.max(prefs.chat_start + 30, (checkinMinute(prefs, date) ?? 0) + 120));
    if (minute >= ringAt && minute <= ringAt + 60 && (await getSetting("last_ring_push")) !== date) {
      await setSetting("last_ring_push", date);
      const push = await ringNudge(now);
      if (push) {
        await setSetting("last_ring_push_for", push.key);
        const result = await sendToAll({ title: push.title, body: push.body, url: "/", tag: `ring-${date}` });
        console.log("Ring push", { ring: push.key, ...result });
      }
    }
  }

  const at = checkinMinute(prefs, date);
  if (at === null || minute < at) return;
  if ((await getSetting("last_push_date")) === date) return;
  await setSetting("last_push_date", date);

  await runDailyNudges();

  if (!hasDevices) return;
  const since = (await getSetting("last_push_at")) ?? "1970-01-01";
  const unread = await unreadBotMessagesSince(since);
  await setSetting("last_push_at", now.toISOString());
  if (!unread.length) return;

  // ONE person, short with a hook, never "4 check-ins" or emoji (owner, Dec 2026). Only a real check-in counts (not a
  // chat reply you haven't opened), and only if you haven't been in touch with them since.
  const people = new Map((await listContacts()).map((c) => [c.id, c]));
  const waiting = unread.filter((m) => m.kind === "checkin").reverse().flatMap((m) => {
    const c = m.contact_id ? people.get(m.contact_id) : undefined;
    return c && !c.with_until && !c.no_checkins && (!c.last_contacted_at || c.last_contacted_at < m.created_at) ? [{ c, m }] : [];
  });
  // Posted today (most important first) → say exactly that. Left from an earlier day → what it says may be out of date, so
  // only if they're past their follow-up goal, with a fresh line.
  const fresh = waiting.find(({ m }) => localNow(prefs.timezone, new Date(m.created_at)).date === date);
  const overdue = waiting.map(({ c }) => c).filter((c) => (staleness(c, c.follow_up_goal, now) ?? 0) >= 1)
    .sort((a, b) => (staleness(b, b.follow_up_goal, now) ?? 0) - (staleness(a, a.follow_up_goal, now) ?? 0))[0];
  const push = fresh ? checkinPush(fresh.c, fresh.m.content) : overdue ? await reachOutPush(overdue, now) : null;
  if (!push) return;
  const result = await sendToAll({ ...push, url: "/", tag: `checkins-${date}` });
  console.log("Check-ins push", { unread: unread.length, ...result });
}


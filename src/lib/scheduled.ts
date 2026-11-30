import { getSetting, setSetting, unreadBotMessagesSince } from "./db";
import { runDailyNudges } from "./nudges";
import { availabilityOn, getPrefs, localNow } from "./prefs";
import { countSubscriptions, sendToAll } from "./webpush";

/**
 * Runs every hour (cron in wrangler.jsonc). At the owner's chosen notification hour
 * (Settings → Notifications), it creates the day's check-ins (if due) and sends one push
 * notification summarizing any new, unread bot messages.
 */
export async function runScheduled(now = new Date()) {
  const prefs = await getPrefs();
  const { date, hour } = localNow(prefs.timezone, now);
  if (hour !== prefs.notify_hour) return;
  if (availabilityOn(prefs, date) === 0) return; // busy day (Settings → About you): no check-ins, no notification
  if ((await getSetting("last_push_date")) === date) return;
  await setSetting("last_push_date", date);

  await runDailyNudges();

  if (!(await countSubscriptions())) return;
  const since = (await getSetting("last_push_at")) ?? "1970-01-01";
  const unread = await unreadBotMessagesSince(since);
  await setSetting("last_push_at", now.toISOString());
  if (!unread.length) return;

  const first = unread[unread.length - 1];
  const title = unread.length === 1 ? `CRMe · ${first.name ?? "Check-in"}` : `CRMe · ${unread.length} check-ins`;
  const result = await sendToAll({ title, body: first.content, url: "/", tag: `checkins-${date}` });
  console.log("Daily push", { unread: unread.length, ...result });
}

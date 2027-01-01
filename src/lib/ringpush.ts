/**
 * "Ring almost closed" push (Settings → Goals and groups → "Remind me when a ring is almost closed"; sent by scheduled.ts).
 * One short line, no emoji, naming the person who would close it.
 */
import { type Contact, daysSince, getSetting, justInTouch, listContacts } from "./db";
import { noEmoji, reachOutPush } from "./pushtext";
import { ringStatus } from "./rings";

const RING_ADJ = { day: "daily", week: "weekly", month: "monthly", year: "yearly" } as const;
// How close to the end of the period before we nudge (days left, today included)
const RING_LATE = { day: 1, week: 3, month: 7, year: 30 } as const;

/** The push for a ring that's almost closed — "One more person closes your weekly ring" + who to reach. Or null. */
export async function ringNudge(now: Date): Promise<{ key: string; title: string; body: string } | null> {
  const rings = await ringStatus(now);
  const lastFor = await getSetting("last_ring_push_for");
  const ring = rings
    .map((r) => ({ r, left: r.target - r.count, key: `${r.period}|${r.kind}|${r.target}|${r.start}` }))
    .filter((x) => x.left > 0 && x.left <= Math.max(1, Math.ceil(x.r.target * 0.3)) && x.r.daysLeft <= RING_LATE[x.r.period] && x.key !== lastFor)
    .sort((a, b) => a.left / a.r.target - b.left / b.r.target)[0];
  if (!ring) return null;
  const { r, left } = ring;
  // Only someone it's really time for: at least halfway to their follow-up goal, never someone you just talked to
  const late = (c: Contact) => (daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0) / (c.follow_up_goal || 30);
  const who = (await listContacts())
    .filter((c) => !c.with_until && !c.no_checkins && !justInTouch(c, now) && late(c) >= 0.5 && !r.people.includes(c.id) && (r.kind === "any" || r.kind === "meet" || !!c.phone))
    .sort((a, b) => late(b) - late(a))[0];
  if (!who) return null;
  const first = who.name.split(/\s+/)[0];
  const title = `${left === 1 ? "One more person" : `${left} more people`} ${left === 1 ? "closes" : "close"} your ${RING_ADJ[r.period]} ring`;
  const when = r.period === "day" ? "tonight" : r.daysLeft <= 1 ? "today" : r.period === "week" ? "this week" : `in the next ${r.daysLeft} days`;
  let body: string;
  if (r.kind === "meet") body = `Make a plan to see ${first} ${when}.`;
  else if (r.kind === "text") body = `Send ${first} a quick text ${when}.`;
  else if (r.kind === "call") body = `Give ${first} a call ${when}.`;
  else {
    const p = await reachOutPush(who, now);
    body = `${p.title}. ${p.body}`;
  }
  return { key: ring.key, title: noEmoji(title), body: noEmoji(body).slice(0, 140) };
}

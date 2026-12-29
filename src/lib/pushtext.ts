/**
 * Push notification wording (owner, Dec 2026): ONE person per notification, short and sweet with a hook —
 * "Call Pat" / "It's been a while, he'd love to hear from you." — and never any emoji.
 */
import { type Contact, daysSince, goalOf, listNotes } from "./db";
import { hasAI, writePushLine } from "./ai";
import { withAbout } from "./summaries";

/** Removes emoji (and the invisible joiners/variation marks around them) and tidies spaces. */
export const noEmoji = (s: string) =>
  s.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F\u20E3]/gu, "").replace(/\s{2,}/g, " ").replace(/\s+([,.!?])/g, "$1").trim();

const FAMILY = /\b(dad|father|mom|mum|mother|brother|sister|grand(ma|pa|mother|father)|aunt|uncle|son|daughter|cousin|wife|husband|partner)\b/i;

/** Title + body for "reach out to this person" notifications. */
export async function reachOutPush(c: Contact, now = new Date()): Promise<{ title: string; body: string }> {
  const first = c.name.split(/\s+/)[0];
  const days = daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0;
  const goal = goalOf(c);
  if (hasAI()) {
    try {
      const notes = await listNotes(c.id, 8);
      const { action, hook } = await writePushLine(await withAbout(c), notes, days, goal);
      const title = noEmoji(action), body = noEmoji(hook);
      if (title && body) return { title, body };
    } catch (err) {
      console.error("Push line failed, using template", err);
    }
  }
  const title = FAMILY.test(c.relationship ?? "") ? `Check in on ${first}` : c.phone ? `Call ${first}` : `Text ${first}`;
  const body = days >= goal ? `It's been a while, ${first} would love to hear from you.` : `${first} would love to hear from you.`;
  return { title, body };
}

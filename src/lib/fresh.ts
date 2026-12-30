/**
 * Is it still news? (pure code, no AI, no database — easy to test)
 * Notes about something with a moment in time — a wedding, a trip, an interview — stop being a reason to reach out once
 * it's over (owner, Dec 2026: "should not be pushing out of date items"). MeRM still remembers them; they just never
 * come up again in notifications, check-ins, suggested texts or the one-line summary.
 */
import { type Contact, type Note, isoDate } from "./db";

/** "How did it go?" is still fair for this many days after something with a date. */
const GRACE_DAYS = 5;
/** Without a date, an event is assumed to be over this many days after you mentioned it. */
const UNDATED_DAYS = 12;
const FAR_DAYS = 240; // "in June", "next summer"

// Words for the same kind of event share a key, so "getting married" matches "the wedding"
const EVENTS: [string, RegExp][] = [
  ["wedding", /\b(weddings?|married|marry(ing)?|groomsm[ae]n|bridesmaids?|best man|bachelor(ette)?|stag|rehearsal dinner)\b/i],
  ["trip", /\b(trips?|vacation(ing)?|holidays?|travel(l?ing)?|getaway|cruise|flights?|fl(y|ying) (to|out|home|back)|road ?trip|cottage|camping|visiting|in town|coming home|back home)\b/i],
  ["interview", /\binterview(s|ing)?\b/i],
  ["exam", /\b(exams?|finals|midterms?|bar exam|defen[cs]e)\b/i],
  ["surgery", /\b(surgery|operation|procedure|appointment|due date)\b/i],
  ["party", /\b(party|parties|shower|reunion|housewarming|gala|baptism|bar mitzvah|bat mitzvah)\b/i],
  ["show", /\b(concerts?|festival|recital|premiere|show)\b/i],
  ["race", /\b(race|marathon|triathlon|tournament|playoffs?|championship|tryouts?|game)\b/i],
  ["move", /\b(moving|move)\b/i],
  ["graduation", /\bgraduat(ion|ing|es?)\b/i],
  ["work event", /\b(conference|presentation|pitch|launch|first day)\b/i],
  ["funeral", /\b(funeral|memorial|wake)\b/i],
];
const SOON = /\b(today|tonight|tomorrow|tmrw|this (morning|afternoon|evening|week|weekend|month)|next (week|weekend|mon|tue|wed|thu|fri|sat|sun)\w*|(on|this) (mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
const FAR = /\b(next (month|year|spring|summer|fall|autumn|winter)|(in|this|on) (january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|autumn|winter))\b/i;

const LASTING = /\b(loves?|likes?|enjoys?|hates?|always|usually|every (year|summer|winter|week|weekend)|works? (as|in|at|for)|allergic|is married|married to)\b/i;

const eventsIn = (text: string) => EVENTS.filter(([, re]) => re.test(text)).map(([k]) => k);
const shift = (iso: string, n: number) => new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The first day a note is out of date, or null if it stays true (hobbies, family, a job…). */
export function overOn(n: Pick<Note, "kind" | "content" | "event_date" | "created_at">, grace = GRACE_DAYS): string | null {
  const date = isoDate(n.event_date);
  if (date) return shift(date, 1 + (n.kind === "reminder" ? 0 : grace));
  if (n.kind === "interest" || LASTING.test(n.content) || !(SOON.test(n.content) || eventsIn(n.content).length)) return null;
  return shift(n.created_at, FAR.test(n.content) ? FAR_DAYS : UNDATED_DAYS);
}

/** The next day something about this person goes out of date (their summary is rewritten then), or null. */
export function nextChange(notes: Note[], today: string): string | null {
  return notes.flatMap((n) => [overOn(n, 0), overOn(n)]).filter((d): d is string => !!d && d > today).sort()[0] ?? null;
}

/** Events that are over, unless something of the same kind is still coming up. */
function staleEvents(notes: Note[], today: string): Set<string> {
  const stale = new Set(notes.filter((n) => { const o = overOn(n); return o && o <= today; }).flatMap((n) => eventsIn(n.content)));
  for (const n of notes) if (isoDate(n.event_date) && overOn(n)! > today) for (const k of eventsIn(n.content)) stale.delete(k);
  return stale;
}

/**
 * What's worth bringing up today: the person and their notes without anything that's over. `isStale(text)` = does this
 * (AI-written) line bring up something that's over anyway?
 */
export function current(c: Contact, notes: Note[], today: string): { c: Contact; notes: Note[]; isStale: (text: string) => boolean } {
  const stale = staleEvents(notes, today);
  const isStale = (text: string) => eventsIn(text).some((k) => stale.has(k));
  const kept = notes.filter((n) => {
    const o = overOn(n);
    if (o && o <= today) return false;
    return !!isoDate(n.event_date) || n.kind === "interest" || !isStale(n.content); // "the wedding was great" is old news too
  });
  const about = c.about?.split("\n").map((line) => {
    const m = line.match(/^(- [^:]+: )(.*)$/);
    const text = (m ? m[2] : line).split(/(?<=[,;·])\s*/).filter((p) => !isStale(p)).join(" ").replace(/[,;·\s]+$/, "");
    return text && (m ? m[1] : "") + text;
  }).filter(Boolean).join("\n");
  return { c: c.about ? { ...c, about } : c, notes: kept, isStale };
}

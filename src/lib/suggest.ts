import { current } from "./fresh";
import { uid } from "./user";
import {
  type Contact,
  type Note,
  goalOf,
  daysUntilBirthday,
  db,
  getContactGroupIds,
  getSetting,
  listGroups,
  listNotes,
  setSetting,
} from "./db";
import { hasAI, writeTextSuggestions, type WritingStyle } from "./ai";
import { describeAvailability, getPrefs, localNow } from "./prefs";
import { planIdea, type PlanIdea } from "./plans";
import { withAbout } from "./summaries";

const SENT_PREFIX = /^📤 Texted [^:]+: “([\s\S]*)”$/;
const EMOJI = /\p{Extended_Pictographic}/u;

/**
 * Learns how the owner writes, from their own messages: texts they actually sent from a suggestion (often edited
 * by them — the strongest signal) come first, then what they type to MeRM. Re-learned as they keep using the app.
 */
export async function learnWritingStyle(): Promise<WritingStyle & { version: number }> {
  const { results } = await db()
    .prepare("SELECT id, content FROM messages WHERE user_id = ? AND role = 'user' ORDER BY id DESC LIMIT 80")
    .bind(uid())
    .all<{ id: number; content: string }>();
  const sent: string[] = [];
  const typed: string[] = [];
  for (const r of results) {
    const m = r.content.match(SENT_PREFIX);
    const t = (m ? m[1] : r.content).trim();
    if (!t || t.length > 220 || /^(📷|📞|📤)/u.test(t)) continue;
    (m ? sent : typed).push(t);
  }
  const samples = [...sent.slice(0, 12), ...typed.slice(0, 12)].slice(0, 20);
  const all = [...sent, ...typed];

  const traits: string[] = [];
  if (all.length >= 3) {
    const share = (f: (t: string) => boolean) => all.filter(f).length / all.length;
    const avgWords = all.reduce((n, t) => n + t.split(/\s+/).length, 0) / all.length;
    if (share((t) => /^[a-z]/.test(t)) > 0.6) traits.push("usually writes in all lowercase");
    if (share((t) => !/[.!?]$/.test(t.replace(EMOJI, "").trim())) > 0.6) traits.push("usually skips ending punctuation");
    if (share((t) => EMOJI.test(t)) < 0.15) traits.push("rarely uses emoji");
    else if (share((t) => EMOJI.test(t)) > 0.5) traits.push("often uses an emoji");
    if (share((t) => t.includes("!")) < 0.15) traits.push("rarely uses exclamation marks");
    if (avgWords < 9) traits.push(`keeps messages short (about ${Math.max(3, Math.round(avgWords))} words)`);
    if (share((t) => /\b(u|ur|lol|haha|omg|tbh|ngl|rn|gonna|wanna|ya|yo)\b/i.test(t)) > 0.2) traits.push("uses casual texting slang/abbreviations");
  }
  return { samples, traits, version: Math.floor(results.length ? results[0].id / 5 : 0) };
}

/** Casual fallback suggestions when the AI isn't available (also follows the owner's lowercase habit). */
function templates(c: Contact, notes: Note[], style: WritingStyle, idea: PlanIdea | null): string[] {
  const first = c.name.split(/\s+/)[0];
  const out: string[] = [];
  if (c.with_until) return ["where'd you go?", "want anything while i'm out?", "ready when you are"];
  const invite = idea?.invite || null;
  if (invite) out.push(invite);
  const bday = daysUntilBirthday(c.birthday);
  if (bday === 0) out.push(`happy birthday ${first}!! 🎂`);
  else if (bday !== null && bday <= 7) out.push(`hey ${first}, birthday's coming up! any plans?`);
  if (notes.length) out.push(`been thinking about you ${first}, how's everything going?`);
  out.push(`hey ${first}! what've you been up to?`, `${first}! we need to catch up soon`);
  const lower = style.traits.some((t) => t.includes("lowercase"));
  return out.slice(0, 3).map((t) => (lower ? t.toLowerCase() : t[0].toUpperCase() + t.slice(1)));
}

/** Just the plan idea (no texts, so no AI writing): null unless the two of you could realistically meet. */
export async function getIdea(c: Contact): Promise<PlanIdea | null> {
  const [notes, prefs] = await Promise.all([listNotes(c.id, 25), getPrefs()]);
  const idea = await planIdea(await withAbout(c), notes, prefs, localNow(prefs.timezone).date).catch((err) => { console.error("planIdea failed", err); return null; });
  return idea?.meet ? idea : null;
}

/**
 * Suggested texts for a person, cached in the settings table (key `suggest:<id>`) until something changes
 * (a new note or update about them, the owner's writing style shifts, or 3 days pass).
 */
export async function getSuggestions(c: Contact, fresh = false): Promise<{ texts: string[]; idea: PlanIdea | null }> {
  const [notes, style, prefs] = await Promise.all([listNotes(c.id, 40), learnWritingStyle(), getPrefs()]);
  const today = localNow(prefs.timezone).date;
  const live = current(await withAbout(c), notes, today); // no texts about things that are over
  const idea = await planIdea(await withAbout(c), notes, prefs, today).catch((err) => { console.error("planIdea failed", err); return null; });
  const schedule = [prefs.week_availability, prefs.week_free, prefs.chat_start, prefs.chat_end, prefs.drive_am_on, prefs.drive_pm_on].join(",");
  const sig = `${notes[0]?.id ?? 0}|${live.notes.length}|${c.last_contacted_at ?? ""}|${c.birthday ?? ""}|${c.interests}|${c.city}|${c.with_until ?? ""}|${prefs.home_city}|style${style.version}|${schedule}|${idea?.key ?? ""}`;
  const key = `suggest:${c.id}`;
  if (!fresh) {
    try {
      const cached = JSON.parse((await getSetting(key)) ?? "null") as { sig: string; at: number; texts: string[] } | null;
      if (cached && cached.sig === sig && Date.now() - cached.at < 2 * 86_400_000 && cached.texts.length) return { texts: cached.texts, idea };
    } catch {}
  }
  let texts: string[] = [];
  if (hasAI()) {
    try {
      const [groups, ids] = await Promise.all([listGroups(), getContactGroupIds(c.id)]);
      texts = await writeTextSuggestions(
        live.c,
        live.notes,
        groups.filter((g) => ids.includes(g.id)).map((g) => g.name),
        goalOf(c),
        { ...style, availability: describeAvailability(prefs, today) },
        idea?.context,
      );
      texts = texts.filter((t) => idea?.kind.startsWith("visit") || idea?.kind === "game" || !live.isStale(t));
    } catch (err) {
      console.error("Text suggestions failed, using templates", err);
    }
  }
  if (!texts.length) texts = templates(c, live.notes, style, idea);
  await setSetting(key, JSON.stringify({ sig, at: Date.now(), texts }));
  return { texts, idea };
}

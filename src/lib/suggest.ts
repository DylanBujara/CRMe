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

const SENT_PREFIX = /^📤 Texted [^:]+: “([\s\S]*)”$/;
const EMOJI = /\p{Extended_Pictographic}/u;

/**
 * Learns how the owner writes, from their own messages: texts they actually sent from a suggestion (often edited
 * by them — the strongest signal) come first, then what they type to CRMe. Re-learned as they keep using the app.
 */
export async function learnWritingStyle(): Promise<WritingStyle & { version: number }> {
  const { results } = await db()
    .prepare("SELECT id, content FROM messages WHERE role = 'user' ORDER BY id DESC LIMIT 80")
    .all<{ id: number; content: string }>();
  const sent: string[] = [];
  const typed: string[] = [];
  for (const r of results) {
    const m = r.content.match(SENT_PREFIX);
    const t = (m ? m[1] : r.content).trim();
    if (!t || t.length > 220) continue;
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

/** A ready-to-send invite for a plan idea, used when the AI isn't available. */
function planTemplate(c: Contact, idea: PlanIdea): string | null {
  const first = c.name.split(/\s+/)[0];
  const m = idea.headline;
  if (idea.kind === "visit+game") {
    const g = m.split(" · ")[1] ?? "";
    return `you're in town ${m.match(/in town (\S+)/)?.[1] ?? "soon"} right? ${g.toLowerCase()}, wanna grab a beer and watch?`;
  }
  if (idea.kind === "visit") return `${first}! you're in town ${m.match(/in town (\S+)/)?.[1] ?? "soon"} right? let's get together`;
  if (idea.kind === "game") return `${m.replace(/ — watch it with .*$/, "").toLowerCase()}, wanna watch it together?`;
  if (idea.kind === "casual") {
    const what = m.match(/— (.+) with /)?.[1] ?? "a beer";
    const when = m.match(/^Free (.+?) —/)?.[1] ?? "this week";
    return `${first} you free ${when}? ${what}?`;
  }
  return null;
}

/** Casual fallback suggestions when the AI isn't available (also follows the owner's lowercase habit). */
function templates(c: Contact, notes: Note[], style: WritingStyle, idea: PlanIdea | null): string[] {
  const first = c.name.split(/\s+/)[0];
  const out: string[] = [];
  const invite = idea ? planTemplate(c, idea) : null;
  if (invite) out.push(invite);
  const bday = daysUntilBirthday(c.birthday);
  if (bday === 0) out.push(`happy birthday ${first}!! 🎂`);
  else if (bday !== null && bday <= 7) out.push(`hey ${first}, birthday's coming up! any plans?`);
  if (notes.length) out.push(`been thinking about you ${first}, how's everything going?`);
  out.push(`hey ${first}! what've you been up to?`, `${first}! we need to catch up soon`);
  const lower = style.traits.some((t) => t.includes("lowercase"));
  return out.slice(0, 3).map((t) => (lower ? t.toLowerCase() : t[0].toUpperCase() + t.slice(1)));
}

/**
 * Suggested texts for a person, cached in the settings table (key `suggest:<id>`) until something changes
 * (a new note or update about them, the owner's writing style shifts, or 3 days pass).
 */
export async function getSuggestions(c: Contact, fresh = false): Promise<{ texts: string[]; idea: PlanIdea | null }> {
  const [notes, style, prefs] = await Promise.all([listNotes(c.id, 20), learnWritingStyle(), getPrefs()]);
  const today = localNow(prefs.timezone).date;
  const idea = await planIdea(c, notes, prefs, today).catch((err) => { console.error("planIdea failed", err); return null; });
  const schedule = [prefs.week_availability, prefs.chat_start, prefs.chat_end, prefs.drive_am_on, prefs.drive_pm_on].join(",");
  const sig = `${notes[0]?.id ?? 0}|${c.last_contacted_at ?? ""}|${c.birthday ?? ""}|${c.interests}|${c.city}|${prefs.home_city}|style${style.version}|${schedule}|${idea?.key ?? ""}`;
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
        c,
        notes,
        groups.filter((g) => ids.includes(g.id)).map((g) => g.name),
        goalOf(c),
        { ...style, availability: describeAvailability(prefs, today) },
        idea?.context,
      );
    } catch (err) {
      console.error("Text suggestions failed, using templates", err);
    }
  }
  if (!texts.length) texts = templates(c, notes, style, idea);
  await setSetting(key, JSON.stringify({ sig, at: Date.now(), texts }));
  return { texts, idea };
}

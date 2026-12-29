/**
 * Common-sense guard rails for MeRM's chat replies (no AI, no database — easy to test).
 * The prompt asks the AI to be useful and not nag; free models don't always listen, so these rules make sure of it.
 */
const REMINDER_ASK = /\bremind|reminder|don'?t let me forget|\bnudge me\b|\bping me\b/i;
const YES = /^\s*(y(es|ep|eah|up)?|sure|ok(ay)?|please( do)?|do it|sounds good|go ahead)\b/i;

/** Did the user ask for a reminder (or say yes to an offer of one)? */
export function askedForReminder(userTexts: string[], lastBot = ""): boolean {
  const last = userTexts[userTexts.length - 1] ?? "";
  return userTexts.slice(-2).some((t) => REMINDER_ASK.test(t)) || (YES.test(last) && REMINDER_ASK.test(lastBot));
}

const sentences = (line: string) => line.split(/(?<=[.!?…]["”')]?)\s+(?=["“'(]?[\p{Lu}\p{Extended_Pictographic}])/u).filter(Boolean);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function tidyReply(reply: string, o: { userTexts: string[]; lastBot?: string; first?: string; withThem?: boolean }): string {
  const user = o.userTexts[o.userTexts.length - 1] ?? "";
  const wantsReminder = askedForReminder(o.userTexts, o.lastBot);
  const who = o.first ? `|${esc(o.first)}` : "";
  const REMINDER_LINE = /\b(set|want|need|like|add|schedule|create|give|send|should|can|could|i'll|i will)\b.*\bremind|\breminder\b/i;
  // "Text him mid-week", "check in with Lenny on Thursday" — silly while they're in the same room
  const CONTACT_LINE = new RegExp(`\\b(text|message|call|ring|reach out to|check(?:ing)?[ -]?in (?:on|with)|drop|shoot|send|catch up with)\\b[^.!?]*\\b(him|her|them${who})\\b`, "iu");
  const userWantsText = /\b(text|message|call|say|draft|write|send|tell)\b/i.test(user);

  const lines = reply.split("\n").map((line) => {
    return sentences(line).filter((s) => {
      if (!wantsReminder && REMINDER_LINE.test(s)) return false;
      if (o.withThem && !userWantsText && CONTACT_LINE.test(s)) return false;
      return true;
    });
  });
  // Never interrogate: no question right after a question (unless the user asked something), and never two at once
  const isQ = (s: string) => /\?["”')\s\p{Extended_Pictographic}\uFE0F]*$/u.test(s);
  const justAsked = isQ((o.lastBot ?? "").trim()) && !/\?/.test(user);
  const total = lines.flat();
  let allowed = justAsked && total.some((s) => !isQ(s)) ? 0 : 1;
  const kept = lines.map((l) => l.filter((s) => !isQ(s) || allowed-- > 0).join(" ")).filter((l) => l.trim());
  const out = kept.join("\n").trim();
  if (out) return out;
  return o.withThem && o.first ? `Nice, enjoy the time with ${o.first}.` : "Got it.";
}

/** Bad news or a hard time: never the moment to pitch a hockey game. */
const HEAVY = /\b(died|dies|dying|dead|death|passed away|funeral|hospital|cancer|tumou?r|stroke|heart attack|surgery|accident|injur\w*|miscarr\w*|divorc\w*|broke up|break ?up|laid off|lost (his|her|their|my) \w+|depress\w*|suicid\w*|grie\w+|sick|crying|struggling|upset|fight with|sad)\b/i;
const FILLER = /^(got it|noted|ok(ay)?|alright|sounds good|nice|cool|great|thanks[^.!]*|good to know)[.! ]*$/i;

/** Adds a plan that what they just said made possible. A bare "Got it." gives way to it. */
export function addPlan(reply: string, say: string | undefined, userText: string): string {
  if (!say || HEAVY.test(userText)) return reply;
  return FILLER.test(reply.trim()) ? say : `${reply.trim()} ${say}`;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, the: 1, this: 1, two: 2, couple: 2, few: 3, three: 3, four: 4, five: 5, six: 6, ten: 10 };

/**
 * Safety net if the AI misses it: "I'm spending a week with him" / "staying at Lenny's for 3 days" → the dates they're
 * together, starting today. Only for things happening NOW (not "next week"), and only when it's with this person.
 */
export function inferTogether(text: string, first: string, today: string): { start: string; end: string } | null {
  for (const s of text.split(/[.!?\n]+/)) {
    if (!/\b(i'?m|i am|we'?re|we are)\b/i.test(s) || /\b(not|next|tomorrow|starting|soon|later|might|may|thinking|going to|gonna|until i|want)\b/i.test(s)) continue;
    if (!new RegExp(`\\b(with|at)\\s+(him|her|them|${esc(first)}(?:['’]?s)?)(?![\\w'’])`, "i").test(s)) continue;
    if (!/\b(spending|staying|here|visiting|with|crashing)\b/i.test(s)) continue;
    const m = s.match(/\b(an?|the|this|one|two|three|four|five|six|ten|couple|few|\d{1,2})\s+(?:of\s+|whole\s+|full\s+)?(day|night|week|weekend|month)s?\b/i);
    if (!m) continue;
    const n = NUM[m[1].toLowerCase()] ?? Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === "weekend") {
      const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // until Sunday
      return { start: today, end: addDays(today, (7 - dow) % 7) };
    }
    const days = unit === "week" ? 7 : unit === "month" ? 30 : 1;
    return { start: today, end: addDays(today, Math.min(60, n * days)) };
  }
  return null;
}

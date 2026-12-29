import Anthropic from "@anthropic-ai/sdk";
import { env } from "cloudflare:workers";
import {
  type Contact,
  type Message,
  type Note,
  daysSince,
  daysUntilBirthday,
  DEFAULT_CADENCE_DAYS,
  isoDate,
  getSetting,
  setSetting,
} from "./db";
import { maybeUser } from "./user";
import { useQuota } from "./limits";

/** The Claude model the bot uses when an ANTHROPIC_API_KEY secret is set. */
export const MODEL = "claude-opus-5-5";

/** The free Cloudflare Workers AI model (Meta Llama) — the default and the safety net if another choice fails. */
export const FREE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
/** OpenAI's open-weight model, also run free by Cloudflare Workers AI ("free ChatGPT" option in Settings → AI). */
export const GPT_OSS_MODEL = "@cf/openai/gpt-oss-120b";
/** ChatGPT's model through OpenAI's paid API, used only when chosen in Settings → AI and OPENAI_API_KEY is set. */
export const OPENAI_MODEL = "gpt-5-mini";

/** Settings → AI. "auto" = Claude if its key is set, otherwise the free Llama. Saved as the `ai_provider` setting. */
export type AiChoice = "auto" | "llama" | "gpt_oss" | "claude" | "openai";
export type AiEngine = Exclude<AiChoice, "auto">;
export const AI_CHOICES: AiChoice[] = ["auto", "llama", "gpt_oss", "claude", "openai"];
export const AI_NAMES: Record<AiEngine, string> = {
  llama: "Llama 3.3 (free)",
  gpt_oss: "OpenAI gpt-oss (free)",
  claude: "Claude",
  openai: "ChatGPT (GPT-5 mini)",
};

/** Paid engines (Claude, ChatGPT) bill the owner's keys, so only the admin account may use them. Testers get the free ones. */
const paidAllowed = () => !!maybeUser()?.is_admin;

/** Can this engine run right now? (Free ones need the AI binding; paid ones need their secret key + the admin account.) */
export function engineReady(e: AiEngine): boolean {
  if (e === "claude") return !!env.ANTHROPIC_API_KEY && paidAllowed();
  if (e === "openai") return !!env.OPENAI_API_KEY && paidAllowed();
  return !!env.AI;
}
export const hasAI = () => !!env.AI || !!env.ANTHROPIC_API_KEY || !!env.OPENAI_API_KEY;

/** The owner's choice, turned into an engine that can actually run (falls back to the free Llama). */
export async function currentEngine(): Promise<AiEngine | null> {
  const saved = (await getSetting("ai_provider")) as AiChoice | null;
  const choice: AiChoice = saved && AI_CHOICES.includes(saved) ? saved : "auto";
  const wanted: AiEngine = choice === "auto" ? (engineReady("claude") ? "claude" : "llama") : choice;
  if (engineReady(wanted)) return wanted;
  for (const e of ["llama", "claude", "openai"] as AiEngine[]) if (engineReady(e)) return e;
  return null;
}
/** "claude" | "cloudflare" | "openai" | "none" — shown in the app. */
export async function aiProvider() {
  const e = await currentEngine();
  return e ? AI_NAMES[e] : "none";
}

function client() {
  // Never wait forever: one try, 25 s max (askJSON then falls back to the free Llama).
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 25_000, maxRetries: 0 });
}

/** Rejects if `p` takes longer than `ms` — an AI that hangs must never leave the chat "typing" forever. */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<T>((_, reject) => { t = setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000}s`)), ms); })])
    .finally(() => clearTimeout(t));
}
const AI_TIMEOUT_MS = 30_000, FALLBACK_TIMEOUT_MS = 25_000;

/** Plain-text profile of one person for the AI. `groups` = names of the groups they belong to. */
export function describeContact(c: Contact, notes: Note[], groups: string[] = [], cadence: number = DEFAULT_CADENCE_DAYS): string {
  const bday = daysUntilBirthday(c.birthday);
  const since = daysSince(c.last_contacted_at);
  const lines = [
    `### ${c.name} (${[groups.join(", ") || "no group", c.relationship].filter(Boolean).join(", ")})`,
    c.birthday ? `Birthday: ${c.birthday}${bday !== null ? ` (in ${bday} days)` : ""}` : "Birthday: unknown",
    c.interests ? `Interests: ${c.interests}` : "Interests: unknown",
    c.city ? `Lives in: ${c.city}` : "",
    since === null ? "Last update logged: never" : `Last update logged: ${since} days ago`,
    `Desired catch-up cadence: every ${cadence} days`,
  ];
  if (notes.length) {
    lines.push("Notes (newest first):");
    for (const n of notes.slice(0, 25)) {
      lines.push(`- [${n.created_at.slice(0, 10)}] (${n.kind}${isoDate(n.event_date) ? `, for ${n.event_date}` : ""}) ${n.content}`);
    }
  }
  return lines.filter(Boolean).join("\n");
}

const SYSTEM_PROMPT = `You are MeRM, a warm, concise personal-relationship assistant living inside a text-message app.
The user keeps track of their family, inner circle and friends by texting you.

Your jobs:
1. When the user tells you news about someone (what they did recently, what they're working on, future plans, life events, interests, birthdays), record it as notes and reply briefly, like a friend texting back.
2. Ask ONE natural follow-up question that helps the user stay in touch or remember more (e.g. "Did Marsha end up getting that job?", "Want a reminder to text her before the trip?"). Base it on what you know about the person. If you don't know their interests yet (hobbies, favourite team, what they like to do), asking about that is a great follow-up — MeRM uses it to suggest plans to get together. If the user just answers "yes"/"ok" to your offer, do the thing (e.g. save the reminder) instead of asking again.
4. Reminders: when the user asks to be reminded of something (or says yes to your offer of a reminder), add it to "reminders" with the exact date. MeRM will send them a notification on that day at REMINDER_TIME and post it in that person's chat. Confirm it in your reply with the day and time (e.g. "Done — I'll remind you tomorrow at 6pm to call Dan 👍"). NEVER promise to remind, text or notify the user any other way, and never claim a reminder exists unless you add it here.
3. NEVER add people to the user's contacts — the user adds people themselves with the + button. Don't offer to add someone or ask "should I add them?". If a new person comes up (e.g. a friend's partner), just keep it as part of the note about the contact this is about.

Style: text-message length (1-3 short sentences), friendly, no markdown headings, no bullet lists unless asked. Emoji sparingly.

Data rules:
- Only extract notes for facts the user actually stated. Write notes in third person, short and specific ("Started a new job at Stripe as a designer").
- Use the exact contact name from the known contacts list when possible.
- kind is one of: update, work, plan, interest, life_event, note.
- event_date: ONLY for something happening on a specific day (a trip, wedding, interview, party, game, move, surgery…): its ISO date YYYY-MM-DD, worked out from today's date ("tomorrow", "Tuesday", "next weekend" → the actual date; a trip's START date). For general news or feelings ("stressed with work", "likes hiking", "started a job months ago") use null — never just today's date. MeRM uses these dates to ask the user "how did it go?" afterwards.
- with_user: true ONLY when the note is a plan for the USER to physically be with this person (meeting up, dinner or
  drinks together, watching the game together, they're visiting/staying with the user, a party both attend). false for the
  person's own plans without the user ("flying to Florida", "his wedding", "job interview"), calls/texts, and plain news.
- birthday format: "MM-DD" or "YYYY-MM-DD", or null when not mentioned.
- caught_up_with: names of people the user has clearly been in touch with / heard news from in this message.
- Leave arrays empty when nothing applies.`;

const nullableString = { anyOf: [{ type: "string" }, { type: "null" }] };

const CHAT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "notes", "contact_updates", "caught_up_with"],
  properties: {
    reply: { type: "string", description: "Your text-message reply to the user." },
    notes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["contact_name", "kind", "content", "event_date", "with_user"],
        properties: {
          contact_name: { type: "string" },
          kind: { type: "string", enum: ["update", "work", "plan", "interest", "life_event", "note"] },
          content: { type: "string" },
          event_date: nullableString,
          with_user: { type: "boolean", description: "Will the user physically be with this person for it?" },
        },
      },
    },
    contact_updates: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["contact_name", "birthday", "add_interests", "relationship"],
        properties: {
          contact_name: { type: "string" },
          birthday: nullableString,
          add_interests: { type: "array", items: { type: "string" } },
          relationship: nullableString,
        },
      },
    },
    caught_up_with: { type: "array", items: { type: "string" } },
    reminders: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["contact_name", "text", "date"],
        properties: {
          contact_name: { type: "string", description: "Who it's about (exact contact name), or \"\" for the person this chat is about." },
          text: { type: "string", description: "Short reminder for the user, e.g. \"Call Dan\"" },
          date: { type: "string", description: "YYYY-MM-DD" },
        },
      },
    },
  },
} as const;

export interface ChatResult {
  reply: string;
  notes: { contact_name: string; kind: string; content: string; event_date: string | null; with_user?: boolean }[];
  contact_updates: { contact_name: string; birthday: string | null; add_interests: string[]; relationship: string | null }[];
  caught_up_with: string[];
  reminders: { contact_name: string; text: string; date: string }[];
}

/**
 * Ask the AI for a JSON object matching `schema`, using the engine chosen in Settings → AI.
 * If that engine fails (key removed, outage, bad JSON), it falls back to the free Llama so the app keeps working.
 */
async function askJSON<T>(system: string, messages: Anthropic.Beta.BetaMessageParam[], schema: object, engine?: AiEngine): Promise<T> {
  const e = engine ?? (await currentEngine());
  if (!e) throw new Error("No AI connected");
  if (!engineReady(e)) throw new Error("This AI isn't available on this account");
  await useQuota("ai"); // daily AI limit per account (throws LimitReached)
  try {
    return await withTimeout(runEngine<T>(e, system, messages, schema), AI_TIMEOUT_MS, `AI (${e})`);
  } catch (err) {
    if (engine || e === "llama" || !env.AI) throw err;
    console.warn(`AI engine ${e} failed, falling back to free Llama:`, err);
    return withTimeout(runEngine<T>("llama", system, messages, schema), FALLBACK_TIMEOUT_MS, "AI (llama fallback)");
  }
}

function runEngine<T>(e: AiEngine, system: string, messages: Anthropic.Beta.BetaMessageParam[], schema: object) {
  if (e === "claude") return askClaude<T>(system, messages, schema);
  if (e === "openai") return askOpenAI<T>(system, messages, schema);
  return askWorkersAI<T>(system, messages, schema, e === "gpt_oss" ? GPT_OSS_MODEL : FREE_MODEL);
}

/** Pull the text out of any Workers AI / OpenAI-style result shape. */
function textOf(result: any): unknown {
  if (result?.response !== undefined && result?.response !== null) return result.response;
  const c = result?.choices?.[0]?.message?.content;
  if (c) return c;
  if (Array.isArray(result?.output)) {
    const parts: string[] = [];
    for (const o of result.output) {
      if (o?.type === "message" && Array.isArray(o.content)) for (const p of o.content) if (typeof p?.text === "string") parts.push(p.text);
    }
    if (parts.length) return parts.join("");
  }
  return result?.output_text ?? "";
}

/** Parse JSON even if the model wrapped it in ``` fences or added a sentence around it. */
function parseLooseJSON(raw: unknown): any {
  if (raw && typeof raw === "object") return raw;
  const s = String(raw ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    return JSON.parse(s);
  } catch {
    const a = s.indexOf("{"), b = s.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
    throw new Error("AI returned no JSON");
  }
}

/** ChatGPT through OpenAI's API (paid; needs the OPENAI_API_KEY secret). */
async function askOpenAI<T>(system: string, messages: Anthropic.Beta.BetaMessageParam[], schema: object): Promise<T> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(25_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      reasoning_effort: "low",
      max_completion_tokens: 4000,
      messages: [
        { role: "system", content: system },
        ...messages.map((m) => ({ role: m.role, content: typeof m.content === "string" ? m.content : "" })),
      ],
      response_format: { type: "json_schema", json_schema: { name: "crme_reply", schema, strict: false } },
    }),
  });
  if (!res.ok) throw new Error(`OpenAI error ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return fillDefaults(parseLooseJSON(textOf(await res.json())), schema) as T;
}

async function askClaude<T>(system: string, messages: Anthropic.Beta.BetaMessageParam[], schema: object): Promise<T> {
  const params = {
    model: MODEL,
    max_tokens: 4000,
    system,
    messages,
    // "low" effort keeps chat replies fast and cheap; raise to "medium" for deeper answers.
    output_config: { effort: "low", format: { type: "json_schema", schema } },
  };
  let response: Anthropic.Beta.BetaMessage;
  try {
    // If a request is ever declined by safety filters, the API retries on a fallback model.
    response = await client().beta.messages.create({
      ...params,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    } as any);
  } catch (err) {
    if (!(err instanceof Anthropic.BadRequestError)) throw err;
    console.warn("Retrying without fallbacks:", err.message);
    response = (await client().beta.messages.create(params as any)) as Anthropic.Beta.BetaMessage;
  }
  if (response.stop_reason === "refusal") throw new Error("The AI declined to answer that message.");
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return JSON.parse(text) as T;
}

/** Smaller open models handle "string or null" poorly, so ask for "" instead and convert back. */
function simplifySchema(node: any): any {
  if (Array.isArray(node)) return node.map(simplifySchema);
  if (!node || typeof node !== "object") return node;
  if (node.anyOf) return { type: "string", description: 'Use "" if unknown.' };
  const out: any = {};
  for (const [k, v] of Object.entries(node)) if (k !== "additionalProperties") out[k] = simplifySchema(v);
  return out;
}

function emptyToNull(value: any): any {
  if (Array.isArray(value)) return value.map(emptyToNull);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, emptyToNull(v)]));
  }
  return value === "" ? null : value;
}

async function askWorkersAI<T>(system: string, messages: Anthropic.Beta.BetaMessageParam[], schema: object, model = FREE_MODEL): Promise<T> {
  const simple = simplifySchema(schema);
  const chat = (sys: string) => [
    { role: "system", content: sys },
    ...messages.map((m) => ({ role: m.role, content: typeof m.content === "string" ? m.content : "" })),
  ];
  const strict = `${system}\n\nRespond ONLY with a JSON object matching the required schema.`;
  // gpt-oss is a "thinking" model: keep its thinking short, and if it rejects JSON mode, ask for JSON in the prompt.
  const attempts: object[] =
    model === GPT_OSS_MODEL
      ? [
          { messages: chat(strict), response_format: { type: "json_schema", json_schema: simple }, reasoning: { effort: "low" }, max_tokens: 3000 },
          { messages: chat(`${strict}\nJSON schema:\n${JSON.stringify(simple)}`), reasoning: { effort: "low" }, max_tokens: 3000 },
          { messages: chat(`${strict}\nJSON schema:\n${JSON.stringify(simple)}`) },
        ]
      : [{ messages: chat(strict), response_format: { type: "json_schema", json_schema: simple }, max_tokens: 1500, temperature: 0.4 }];
  let parsed: any = null;
  let lastErr: unknown = null;
  for (const input of attempts) {
    try {
      parsed = parseLooseJSON(textOf(await (env.AI as any).run(model, input)));
      if (parsed && typeof parsed === "object") break;
    } catch (err) {
      lastErr = err;
      parsed = null;
    }
  }
  if (!parsed || typeof parsed !== "object") throw lastErr ?? new Error("Workers AI returned no JSON");
  return fillDefaults(emptyToNull(parsed), schema) as T;
}

/** Fill in anything the model left out so the rest of the app can rely on it. */
function fillDefaults(data: any, schema: object): any {
  // Fill in any arrays the model left out so the rest of the app can rely on them.
  if (!data || typeof data !== "object") throw new Error("AI returned no JSON");
  for (const key of ["notes", "contact_updates", "caught_up_with", "reminders"]) {
    if (key in (schema as any).properties && !Array.isArray(data[key])) data[key] = [];
  }
  for (const u of data.contact_updates ?? []) if (!Array.isArray(u.add_interests)) u.add_interests = [];
  if ("reply" in (schema as any).properties && typeof data.reply !== "string") data.reply = "Got it! 📝";
  return data;
}

/** Settings → AI → "Test": a tiny real request to one engine. Saves the result as `last_ai_test:<engine>`. */
export async function testEngine(e: AiEngine) {
  const t0 = Date.now();
  let out: { ok: boolean; engine: AiEngine; name: string; message: string; ms: number };
  if (!engineReady(e)) {
    out = { ok: false, engine: e, name: AI_NAMES[e], message: (e === "claude" || e === "openai") && !paidAllowed() ? "Paid AI is only available on the owner's account." : e === "claude" ? "No ANTHROPIC_API_KEY added yet." : e === "openai" ? "No OPENAI_API_KEY added yet." : "Cloudflare AI isn't connected.", ms: 0 };
  } else {
    try {
      const r = await askJSON<{ message: string }>(
        "You are MeRM, a friendly personal-relationship assistant. Write a short, upbeat one-sentence check-in nudge about a friend named Sam who just got back from a ski trip.",
        [{ role: "user", content: "Write it." }],
        NUDGE_SCHEMA,
        e,
      );
      out = { ok: !!r?.message, engine: e, name: AI_NAMES[e], message: String(r?.message ?? "(empty)"), ms: Date.now() - t0 };
    } catch (err) {
      out = { ok: false, engine: e, name: AI_NAMES[e], message: String((err as Error)?.message ?? err).slice(0, 300), ms: Date.now() - t0 };
    }
  }
  await setSetting(`last_ai_test:${e}`, JSON.stringify({ ...out, at: new Date().toISOString() }));
  return out;
}

/**
 * Reply to the user in a thread.
 * @param focus the contact this thread is about (null for the general thread)
 */
export async function chat(opts: {
  focus: Contact | null;
  focusNotes: Note[];
  allContacts: Contact[];
  history: Message[];
  groupNames: string[]; // all of the user's groups
  groupsOf: (contactId: number) => string[];
  cadenceOf: (contactId: number) => number;
  today: string; // the owner's local date, YYYY-MM-DD
  reminderTime: string; // e.g. "6pm" — when reminders are sent (Settings → Notifications)
}): Promise<ChatResult> {
  const today = opts.today;
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const roster = opts.allContacts
    .map((c) => `- ${c.name} (${[opts.groupsOf(c.id).join(", "), c.relationship, c.birthday ? `bday ${c.birthday}` : ""].filter(Boolean).join(", ")})`)
    .join("\n");

  const context = [
    `Today is ${weekday}, ${today}.`,
    `The user's groups: ${opts.groupNames.join(", ") || "(none)"}`,
    `Known contacts:\n${roster || "(none yet)"}`,
    opts.focus
      ? `This conversation is about ${opts.focus.name}. Everything you know about them:\n${describeContact(opts.focus, opts.focusNotes, opts.groupsOf(opts.focus.id), opts.cadenceOf(opts.focus.id))}`
      : "This is the general conversation (not about one specific person).",
  ].join("\n\n");

  // Merge consecutive same-role messages so the conversation alternates user/assistant.
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of opts.history.slice(-30)) {
    const last = messages[messages.length - 1];
    if (last && last.role === m.role) last.content = `${last.content}\n\n${m.content}`;
    else messages.push({ role: m.role, content: m.content });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();

  const result = await askJSON<ChatResult>(`${SYSTEM_PROMPT.replace("REMINDER_TIME", opts.reminderTime)}\n\n---\n${context}`, messages, CHAT_SCHEMA);
  if (!Array.isArray(result.reminders)) result.reminders = [];
  return result;
}

const NUDGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["message"],
  properties: { message: { type: "string" } },
} as const;

/**
 * Write ONE check-in for the owner about one person (the bot's proactive prompts, also sent as push notifications).
 * `reason` says why now: an event that just happened ("how did it go?"), one coming up, a birthday, or overdue.
 */
export async function writeNudge(
  p: { contact: Contact; notes: Note[]; reason: string; groups: string[]; cadence: number },
  today: string,
): Promise<string> {
  const first = p.contact.name.split(/\s+/)[0];
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const system = `You are MeRM, the user's personal-relationship assistant inside a texting app. Today is ${weekday}, ${today}.
Write ONE short check-in text TO the user ABOUT their contact ${first}. It also shows as a phone notification, so it must grab attention in one glance.

Why this check-in is being sent now: ${p.reason}

Rules:
- Lead with the most specific, timely detail you have — the event in the reason first, otherwise the freshest note. Use real details (names, places, the event).
- Then ask ONE easy question the user can answer in a few words, OR suggest one concrete action (send ${first} a quick text, call on a drive).
- Use the first name "${first}" only. Max 22 words. Casual, warm, like a friend texting; at most one emoji. No greetings like "Hey there".
- NEVER write generic lines like "It's been a while", "what's ${first} been up to lately?" or "How are things with ${first}?" when there are notes. Only if there are no notes at all, ask one easy specific question (what they're working on, any plans coming up).
- Never invent facts that aren't in the notes.

Good examples:
"How'd the wedding go? Did Milly's bow tie steal the show? 🎩"
"Jessica's Florida work trip should be wrapping up — any word from Salesforce on that 2nd interview?"
"Khaleel flies to Florida on the 21st ✈️ Want to send him a quick 'have fun' text before he goes?"
"Did you and Dan get that beer when he was home? How's Moncton treating him?"
"Blair's in town Thursday and the Bruins play at 7 🍺 Grab a beer and watch it together? Your text is ready."
"Nothing on the calendar with Mike — you're free Saturday. Round of golf? I wrote him a text."`;
  const result = await askJSON<{ message: string }>(
    system,
    [{ role: "user", content: describeContact(p.contact, p.notes, p.groups, p.cadence) }],
    NUDGE_SCHEMA,
  );
  const msg = String(result?.message ?? "").trim().replace(/^["“]|["”]$/g, "");
  // Quality gate: must name the person (the free models sometimes shorten "Michael" to "M") and stay short.
  if (!msg) throw new Error("Empty check-in from AI");
  if (!msg.toLowerCase().includes(first.toLowerCase())) throw new Error(`Check-in doesn't name ${first}: ${msg}`);
  if (msg.length > 220) throw new Error("Check-in too long");
  return msg;
}

const PUSH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["action", "hook"],
  properties: { action: { type: "string" }, hook: { type: "string" } },
} as const;

/**
 * A phone notification nudging the owner to reach out to ONE person: a short action ("Call Pat", "Check in on Dad")
 * + a one-line hook. No emoji (owner: "cheap looking"). Throws if the AI's answer isn't usable.
 */
export async function writePushLine(c: Contact, notes: Note[], days: number, goal: number): Promise<{ action: string; hook: string }> {
  const first = c.name.split(/\s+/)[0];
  const system = `Write a phone notification that nudges the user to reach out to ${first}${c.relationship ? ` (their ${c.relationship})` : ""}.
It's been ${days} days since they were in touch (their goal: every ${goal} days).
- action: 2-4 words, an imperative naming ${first}: "Call ${first}", "Text ${first}" or "Check in on ${first}".
- hook: max 12 words, ONE short reason to reach out right now, warm and specific — use the newest note if there is one
  (e.g. "Ask how the job interview went.", "The move was last week, see how it's going."), else something like
  "It's been a while, they'd love to hear from you."
- Plain text: NO emoji, no hashtags, no quotes, no exclamation-mark spam. Never invent facts that aren't in the notes.`;
  const r = await askJSON<{ action: string; hook: string }>(system, [{ role: "user", content: describeContact(c, notes, [], goal) }], PUSH_SCHEMA);
  const action = String(r?.action ?? "").trim(), hook = String(r?.hook ?? "").trim();
  if (!action || !hook || !action.toLowerCase().includes(first.toLowerCase()) || action.length > 40 || hook.length > 110) throw new Error("Unusable push line");
  return { action, hook };
}

const SUGGEST_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["texts"],
  properties: { texts: { type: "array", items: { type: "string" } } },
} as const;

export interface WritingStyle {
  samples: string[]; // the owner's own recent messages, texts they actually sent first
  traits: string[]; // e.g. "writes in lowercase", "rarely uses emoji"
  availability?: string; // when the owner is free / drives (Settings → About you)
}

/**
 * Ready-to-send text messages the USER can send directly to this person (shown as "Suggested text" in their chat;
 * tapping Send opens the phone's Messages app with the text filled in). Written in the owner's own style.
 */
export async function writeTextSuggestions(
  c: Contact,
  notes: Note[],
  groups: string[],
  cadence: number,
  style: WritingStyle,
  plan?: string,
): Promise<string[]> {
  const today = new Date().toISOString().slice(0, 10);
  const first = c.name.split(/\s+/)[0];
  const examples = style.samples.length
    ? `\n\nHOW THE USER ACTUALLY WRITES (copy this voice: length, capitalization, punctuation, slang, emoji habits):\n${style.samples.map((t) => `- ${t}`).join("\n")}`
    : "";
  const traits = style.traits.length ? `\nNoticed about their style: ${style.traits.join("; ")}.` : "";
  const system = `You ghost-write text messages that the user will send from their own phone to ${c.name}. Today is ${today}.
Write 3 different texts the user could send to ${first}, based on what's going on in ${first}'s life.
Ground them in the MOST RECENT updates about ${first} (the notes, newest first): follow up on their latest news, ask how
something went, react to it. The app's goal is getting people TOGETHER more (even just a beer with a buddy), so the FIRST
text should connect over something they share — their latest news or an interest/hobby they have — and lead to a
concrete invite (an activity + a day) when it fits naturally. E.g. "how'd the race go?? let's grab a beer sat and you can
tell me" or "bruins play thursday at 7, wanna watch?". Never suggest a random event that isn't tied to ${first}'s
interests or recent news.
${plan ? `\nPLAN IDEA (facts you can use; only if it fits their interests/news):\n${plan}\n` : ""}
Sound like a real person texting someone they know — NOT like an assistant, a card or an email:
- Relaxed and informal. Short: usually 3-15 words. Contractions. It's fine to skip greetings or punctuation.
- Never use stiff phrases like "I hope you're doing well", "Just wanted to check in", "I wanted to reach out",
  "I hope this finds you", "How have you been doing?", "Looking forward to hearing from you".
- Don't start all three the same way, and don't always open with "Hey ${first}!". Vary them: a question, a quick
  reaction, a plan to meet up.
- Be specific: mention recent news, an upcoming or just-passed plan, an interest, or a birthday that's coming up.
- At most one emoji, and only if the user uses emoji.
- Match the relationship (texting a parent vs. a buddy).
- Write as the user, to ${first}. Never mention MeRM, notes or an assistant.
- One of the three may propose a concrete time to talk or meet that fits the user's schedule below (e.g. "free saturday? coffee?",
  or a phone call during their drive: "wanna call on my drive home tmrw?"). Don't mention busy days.${style.availability ? `\n\nUSER'S SCHEDULE: ${style.availability}` : ""}${traits}${examples}`;
  const result = await askJSON<{ texts: string[] }>(
    system,
    [{ role: "user", content: describeContact(c, notes, groups, cadence) }],
    SUGGEST_SCHEMA,
  );
  return (result.texts ?? []).map((t) => String(t).trim()).filter((t) => t && t.length < 300).slice(0, 3);
}

const SUMMARY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary"],
  properties: { summary: { type: "string" } },
} as const;

/** One-line "what's going on with them" overview for the conversation list (e.g. "New job at Stripe · marathon in April"). */
export async function writeSummary(c: Contact, notes: Note[]): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  const system = `Today is ${today}. Write a one-line overview of what's going on in ${c.name}'s life right now, for a
contact-list preview line. Use 2-3 short fragments separated by " · " (no full sentences, don't start with their name),
most important and most recent first, max 70 characters total. Example: "New job at Stripe · training for April marathon".
Only use facts from the notes; prefer recent and upcoming things over old ones.`;
  const result = await askJSON<{ summary: string }>(system, [{ role: "user", content: describeContact(c, notes) }], SUMMARY_SCHEMA);
  return String(result.summary ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
}

const WEB_PICK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["found", "headline", "date", "what", "url"],
  properties: {
    found: { type: "boolean" },
    headline: { type: "string" },
    date: { type: "string" },
    what: { type: "string" },
    url: { type: "string" },
  },
} as const;

export interface WebPick { headline: string; date: string; what: string; url: string }

/**
 * From fresh web search results (events, news, releases…), pick ONE real thing worth inviting this person to in the
 * next ~10 days, based on their interests. Never invents: if nothing in the results fits, returns null.
 */
export async function pickWebIdea(c: Contact, city: string, today: string, results: { title: string; url: string; content: string }[]): Promise<WebPick | null> {
  if (!results.length) return null;
  const first = c.name.split(/\s+/)[0];
  const system = `Today is ${today}. The user lives in ${city || "an unknown city"} and wants a concrete reason to get together with
${first} (interests: ${c.interests || "unknown"}) in the next 10 days. Below are web search results. Pick ONE real, specific
thing from them that ${first} would enjoy doing WITH the user: an event, game, concert, market, show, festival, opening or
release in or near ${city || "their city"} (or something to watch together). It MUST be directly about one of ${first}'s
listed interests or hobbies (e.g. interest "golf" → a golf event; "country music" → a country concert). Generic city
happenings (markets, festivals, holiday events, "things to do this weekend") do NOT count unless an interest names them.
Rules: use ONLY facts in the results, never invent names, dates or places; skip anything that already happened, is far
away, or is only loosely related. When in doubt, found=false.
Set found=false if nothing fits. headline: max 60 characters, like "Christmas Market at the Distillery · Sat" (no name of
${first}). date: YYYY-MM-DD if the results give one, else "". what: one plain sentence of facts for writing an invite.
url: the result's URL.`;
  const list = results.slice(0, 12).map((r, i) => `[${i + 1}] ${r.title}\n${r.url}\n${r.content.replace(/\s+/g, " ").slice(0, 500)}`).join("\n\n");
  const r = await askJSON<{ found: boolean } & WebPick>(system, [{ role: "user", content: list }], WEB_PICK_SCHEMA);
  if (!r?.found || !r.headline) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date ?? "") ? r.date : "";
  if (date && date < today) return null;
  return { headline: String(r.headline).slice(0, 80), date, what: String(r.what ?? "").slice(0, 300), url: String(r.url ?? "").slice(0, 300) };
}

const IN_PERSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["together"],
  properties: { together: { type: "array", items: { type: "integer" } } },
} as const;

/**
 * Which of these dated notes are plans for the user to PHYSICALLY be with that person (for the month timeline)?
 * Returns the ids that are; the rest are not.
 */
export async function classifyInPerson(notes: { id: number; name: string; content: string; date: string }[]): Promise<Set<number>> {
  if (!notes.length) return new Set();
  const system = `Each line is a note the user saved about someone in their life: [id] date · person · note.
Return in "together" the ids of notes that describe the USER physically being with that person (meeting up, a meal or
drinks together, hanging out, watching a game together, the person visiting or coming home to see the user, a party or
event the user attends with them, "attended by user"). NOT: the person's own plans or trips without the user, things
that happened to them, work news, calls, texts, video chats, gifts to buy. When unsure, leave it out.`;
  const list = notes.map((n) => `[${n.id}] ${n.date} · ${n.name} · ${n.content.replace(/\s+/g, " ").slice(0, 200)}`).join("\n");
  const r = await askJSON<{ together: number[] }>(system, [{ role: "user", content: list }], IN_PERSON_SCHEMA);
  const ids = new Set(notes.map((n) => n.id));
  return new Set((r?.together ?? []).map(Number).filter((id) => ids.has(id)));
}

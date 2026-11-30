import Anthropic from "@anthropic-ai/sdk";
import { env } from "cloudflare:workers";
import {
  type Contact,
  type Message,
  type Note,
  daysSince,
  daysUntilBirthday,
  DEFAULT_CADENCE_DAYS,
} from "./db";

/** The Claude model the bot uses when an ANTHROPIC_API_KEY secret is set. */
export const MODEL = "claude-opus-5-5";

/** The free Cloudflare Workers AI model used when there's no Anthropic key. Must support JSON mode. */
export const FREE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const useClaude = () => !!env.ANTHROPIC_API_KEY;
export const hasAI = () => useClaude() || !!env.AI;
export const aiProvider = () => (useClaude() ? "claude" : env.AI ? "cloudflare" : "none");

function client() {
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
}

/** Plain-text profile of one person for the AI. `groups` = names of the groups they belong to. */
export function describeContact(c: Contact, notes: Note[], groups: string[] = [], cadence: number = DEFAULT_CADENCE_DAYS): string {
  const bday = daysUntilBirthday(c.birthday);
  const since = daysSince(c.last_contacted_at);
  const lines = [
    `### ${c.name} (${[groups.join(", ") || "no group", c.relationship].filter(Boolean).join(", ")})`,
    c.birthday ? `Birthday: ${c.birthday}${bday !== null ? ` (in ${bday} days)` : ""}` : "Birthday: unknown",
    c.interests ? `Interests: ${c.interests}` : "Interests: unknown",
    since === null ? "Last update logged: never" : `Last update logged: ${since} days ago`,
    `Desired catch-up cadence: every ${cadence} days`,
  ];
  if (notes.length) {
    lines.push("Notes (newest first):");
    for (const n of notes.slice(0, 25)) {
      lines.push(`- [${n.created_at.slice(0, 10)}] (${n.kind}${n.event_date ? `, for ${n.event_date}` : ""}) ${n.content}`);
    }
  }
  return lines.join("\n");
}

const SYSTEM_PROMPT = `You are CRMe, a warm, concise personal-relationship assistant living inside a text-message app.
The user keeps track of their family, inner circle and friends by texting you.

Your jobs:
1. When the user tells you news about someone (what they did recently, what they're working on, future plans, life events, interests, birthdays), record it as notes and reply briefly, like a friend texting back.
2. Ask ONE natural follow-up question that helps the user stay in touch or remember more (e.g. "Did Marsha end up getting that job?", "Want a reminder to text her before the trip?"). Base it on what you know about the person.
3. If the user mentions a person who isn't in their circles yet, offer to add them, and add them via new_contacts if the user clearly wants that or gives details like relationship/group/birthday. Put them in the best-matching group from the user's groups.

Style: text-message length (1-3 short sentences), friendly, no markdown headings, no bullet lists unless asked. Emoji sparingly.

Data rules:
- Only extract notes for facts the user actually stated. Write notes in third person, short and specific ("Started a new job at Stripe as a designer").
- Use the exact contact name from the known contacts list when possible.
- kind is one of: update, work, plan, interest, life_event, note.
- event_date: ISO date (YYYY-MM-DD) if the note refers to a specific date, otherwise null.
- birthday format: "MM-DD" or "YYYY-MM-DD", or null when not mentioned.
- caught_up_with: names of people the user has clearly been in touch with / heard news from in this message.
- Leave arrays empty when nothing applies.`;

const nullableString = { anyOf: [{ type: "string" }, { type: "null" }] };

const CHAT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reply", "notes", "contact_updates", "new_contacts", "caught_up_with"],
  properties: {
    reply: { type: "string", description: "Your text-message reply to the user." },
    notes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["contact_name", "kind", "content", "event_date"],
        properties: {
          contact_name: { type: "string" },
          kind: { type: "string", enum: ["update", "work", "plan", "interest", "life_event", "note"] },
          content: { type: "string" },
          event_date: nullableString,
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
    new_contacts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "group", "birthday", "relationship", "interests"],
        properties: {
          name: { type: "string" },
          group: { type: "string", description: "Name of one of the user's groups (see Groups list), or \"\" if unsure." },
          birthday: nullableString,
          relationship: { type: "string" },
          interests: { type: "string" },
        },
      },
    },
    caught_up_with: { type: "array", items: { type: "string" } },
  },
} as const;

export interface ChatResult {
  reply: string;
  notes: { contact_name: string; kind: string; content: string; event_date: string | null }[];
  contact_updates: { contact_name: string; birthday: string | null; add_interests: string[]; relationship: string | null }[];
  new_contacts: { name: string; group: string | null; birthday: string | null; relationship: string; interests: string }[];
  caught_up_with: string[];
}

/** Ask the AI for a JSON object matching `schema` — Claude if a key is set, otherwise free Workers AI. */
async function askJSON<T>(system: string, messages: Anthropic.Beta.BetaMessageParam[], schema: object): Promise<T> {
  return useClaude() ? askClaude<T>(system, messages, schema) : askWorkersAI<T>(system, messages, schema);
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

async function askWorkersAI<T>(system: string, messages: Anthropic.Beta.BetaMessageParam[], schema: object): Promise<T> {
  const result: any = await (env.AI as any).run(FREE_MODEL, {
    messages: [
      { role: "system", content: `${system}\n\nRespond ONLY with a JSON object matching the required schema.` },
      ...messages.map((m) => ({ role: m.role, content: typeof m.content === "string" ? m.content : "" })),
    ],
    response_format: { type: "json_schema", json_schema: simplifySchema(schema) },
    max_tokens: 1500,
    temperature: 0.4,
  });
  const raw = result?.response;
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== "object") throw new Error("Workers AI returned no JSON");
  const data = emptyToNull(parsed);
  // Fill in any arrays the model left out so the rest of the app can rely on them.
  for (const key of ["notes", "contact_updates", "new_contacts", "caught_up_with", "nudges"]) {
    if (key in (schema as any).properties && !Array.isArray(data[key])) data[key] = [];
  }
  for (const u of data.contact_updates ?? []) if (!Array.isArray(u.add_interests)) u.add_interests = [];
  if ("reply" in (schema as any).properties && typeof data.reply !== "string") data.reply = "Got it! 📝";
  return data as T;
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
}): Promise<ChatResult> {
  const today = new Date().toISOString().slice(0, 10);
  const roster = opts.allContacts
    .map((c) => `- ${c.name} (${[opts.groupsOf(c.id).join(", "), c.relationship, c.birthday ? `bday ${c.birthday}` : ""].filter(Boolean).join(", ")})`)
    .join("\n");

  const context = [
    `Today is ${today}.`,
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

  return askJSON<ChatResult>(`${SYSTEM_PROMPT}\n\n---\n${context}`, messages, CHAT_SCHEMA);
}

const NUDGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["nudges"],
  properties: {
    nudges: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["contact_id", "message"],
        properties: { contact_id: { type: "integer" }, message: { type: "string" } },
      },
    },
  },
} as const;

/** Write a short check-in question for each person (the bot's proactive prompts). */
export async function writeNudges(
  people: { contact: Contact; notes: Note[]; reason: string; groups: string[]; cadence: number }[],
): Promise<{ contact_id: number; message: string }[]> {
  const today = new Date().toISOString().slice(0, 10);
  const system = `You are CRMe, a warm personal-relationship assistant inside a texting app. Today is ${today}.
For each person below, write ONE short text message (1-2 sentences) to the user that prompts them to catch up or share an update about that person.
Make it specific: reference a recent note, a plan whose date is near or has passed ("How did Sam's marathon go?"), an interest, or an upcoming birthday.
If you know little about the person, ask an easy open question about what they've been up to. Friendly tone, emoji sparingly.`;
  const body = people
    .map((p) => `contact_id ${p.contact.id} — reason: ${p.reason}\n${describeContact(p.contact, p.notes, p.groups, p.cadence)}`)
    .join("\n\n");
  const result = await askJSON<{ nudges: { contact_id: number; message: string }[] }>(
    system,
    [{ role: "user", content: body }],
    NUDGE_SCHEMA,
  );
  return result.nudges;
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
): Promise<string[]> {
  const today = new Date().toISOString().slice(0, 10);
  const first = c.name.split(/\s+/)[0];
  const examples = style.samples.length
    ? `\n\nHOW THE USER ACTUALLY WRITES (copy this voice: length, capitalization, punctuation, slang, emoji habits):\n${style.samples.map((t) => `- ${t}`).join("\n")}`
    : "";
  const traits = style.traits.length ? `\nNoticed about their style: ${style.traits.join("; ")}.` : "";
  const system = `You ghost-write text messages that the user will send from their own phone to ${c.name}. Today is ${today}.
Write 3 different texts the user could send to ${first}, based on what's going on in ${first}'s life.

Sound like a real person texting someone they know — NOT like an assistant, a card or an email:
- Relaxed and informal. Short: usually 3-15 words. Contractions. It's fine to skip greetings or punctuation.
- Never use stiff phrases like "I hope you're doing well", "Just wanted to check in", "I wanted to reach out",
  "I hope this finds you", "How have you been doing?", "Looking forward to hearing from you".
- Don't start all three the same way, and don't always open with "Hey ${first}!". Vary them: a question, a quick
  reaction, a plan to meet up.
- Be specific: mention recent news, an upcoming or just-passed plan, an interest, or a birthday that's coming up.
- At most one emoji, and only if the user uses emoji.
- Match the relationship (texting a parent vs. a buddy).
- Write as the user, to ${first}. Never mention CRMe, notes or an assistant.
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

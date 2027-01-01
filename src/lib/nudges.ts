import {
  type Contact,
  type Group,
  type Note,
  addMessage,
  datedNotes,
  getSettingsByPrefix,
  goalOf,
  justInTouch,
  contactGroupMap,
  listGroups,
  daysSince,
  daysUntilBirthday,
  getSetting,
  listContacts,
  listMessages,
  listNotes,
  recentCheckins,
  setSetting,
} from "./db";
import { hasAI, writeNudge } from "./ai";
import { learnWritingStyle } from "./suggest";
import { current } from "./fresh";
import { withAbout } from "./summaries";
import { sendToAll } from "./webpush";
import { checkinPush } from "./pushtext";
import { availabilityOn, getPrefs, localNow, type Prefs } from "./prefs";
import { planIdea, type PlanIdea } from "./plans";

/** At most this many "let's make a plan" check-ins a week (visits / their team playing), so it stays useful, not naggy. */
const PLANS_PER_WEEK = 3;

/** Check-ins a week for people who aren't in any group (they're only asked about once overdue). */
const UNGROUPED_PER_WEEK = 1;
const WEEK_MS = 7 * 86_400_000;
/** "How did it go?" is asked about events from the last few days; heads-ups go out for ones in the next 2 days. */
const EVENT_LOOKBACK_DAYS = 5;
const EVENT_LOOKAHEAD_DAYS = 2;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const first = (c: Pick<Contact, "name">) => c.name.split(/\s+/)[0];

/** "today", "tomorrow", "yesterday", "on Saturday" … relative to `today`. */
function when(date: string, today: string) {
  const d = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return d < 0 ? `last ${day}` : `on ${day}`;
}

type Chosen = {
  contact: Contact;
  score: number;
  reason: string;
  kind: "birthday" | "after" | "before" | "plan" | "regular";
  noteId?: number;
  plan?: PlanIdea;
  event?: { content: string; when: string };
};

/** At most one tip per person every 3 days. */

/**
 * Picks who it's worth reaching out to, most important first. Every tip needs a REASON (owner: "it should not feel like a
 * chore") — MeRM never posts "any news about X?". People you're physically with, and events you were at together, are skipped.
 *  1. Birthdays within the heads-up window.
 *  2. "How did it go?" — something dated (trip, wedding, interview…) happened in the last few days and you haven't
 *     logged an update since.
 *  3. Heads-up — something dated is coming up in the next 2 days (wish them luck / have fun).
 *  4. Plan idea — they're in town soon and/or their team plays (real schedules): nudge the user to make a plan
 *     (at most PLANS_PER_WEEK a week, each idea once).
 *  5. Otherwise people past their follow-up goal, within each group's weekly number, most overdue first; each of
 *     these also carries a low-key hangout idea (beer, coffee, golf…) that fits the person's interests.
 * Each event is asked about once; nobody is asked about twice within 3 days; at most `nudges_per_day` per run.
 */
async function pickPeople(
  contacts: Contact[],
  prefs: Prefs,
  groups: Group[],
  memberships: Map<number, number[]>,
  today: string,
  opts: { ignoreQuotas?: boolean; max?: number } = {},
): Promise<Chosen[]> {
  const now = new Date();
  const [recent, events, asked, askedPlans] = await Promise.all([
    recentCheckins(new Date(now.getTime() - WEEK_MS).toISOString()),
    datedNotes(addDays(today, -EVENT_LOOKBACK_DAYS), addDays(today, EVENT_LOOKAHEAD_DAYS)),
    getSettingsByPrefix("asked_note:"),
    getSettingsByPrefix("asked_plan:"),
  ]);
  // Plan check-ins already sent in the last 7 days
  const weekAgo = addDays(today, -6);
  let plansLeft = PLANS_PER_WEEK - [...askedPlans.values()].filter((d) => d >= weekAgo).length;
  const recentByContact = new Map<number, number>(); // contact → newest check-in time
  for (const r of recent) recentByContact.set(r.contact_id, Math.max(recentByContact.get(r.contact_id) ?? 0, Date.parse(r.created_at)));

  // How many check-ins each group still has left this week
  const remaining = new Map<number, number>(groups.map((g) => [g.id, g.checkins_per_week]));
  let ungroupedLeft = UNGROUPED_PER_WEEK;
  for (const r of recent) {
    const ids = memberships.get(r.contact_id) ?? [];
    if (!ids.length) ungroupedLeft--;
    for (const id of ids) remaining.set(id, (remaining.get(id) ?? 0) - 1);
  }

  const scored: Chosen[] = [];
  for (const c of contacts) {
    if (c.with_until || c.no_checkins) continue; // you're with them right now, or they're in the "No Check-Ins" column
    const lastAsked = recentByContact.get(c.id);
    if (lastAsked && now.getTime() - lastAsked < 3 * 86_400_000) continue; // asked recently
    const bday = daysUntilBirthday(c.birthday, now);
    const since = daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0;
    const goal = goalOf(c);
    const mine = events.filter((e) => e.contact_id === c.id && e.kind !== "reminder" && e.in_person !== 1 && !asked.has(`asked_note:${e.id}`));
    const lastUpdate = (c.last_contacted_at ?? "").slice(0, 10);
    const past = mine.filter((e) => e.event_date < today && lastUpdate <= e.event_date).pop(); // nothing logged since
    const soon = mine.find((e) => e.event_date >= today);

    if (bday !== null && bday <= prefs.birthday_lead_days) {
      if (lastAsked) continue; // already asked about them this week — don't repeat the birthday reminder
      const day = new Date(Date.parse(`${today}T12:00:00Z`) + bday * 86_400_000).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
      scored.push({ contact: c, score: 1000 - bday, kind: "birthday", reason: bday === 0 ? "birthday is TODAY" : bday === 1 ? "birthday tomorrow" : `birthday in ${bday} days (${day}) — suggest planning a message or gift` });
    } else if (justInTouch(c, now)) {
      continue; // you just talked: nothing to follow up on (heads-ups for today/tomorrow still come separately)
    } else if (past) {
      const w = when(past.event_date, today);
      scored.push({ contact: c, score: 900, kind: "after", noteId: past.id, event: { content: past.content, when: w },
        reason: `This happened ${w} (${past.event_date}): "${past.content}". The user hasn't been in touch since, so it's a natural moment to ask ${first(c)} about it.` });
    } else if (soon) {
      const w = when(soon.event_date, today);
      scored.push({ contact: c, score: 800, kind: "before", noteId: soon.id, event: { content: soon.content, when: w },
        reason: `Coming up ${w} (${soon.event_date}): "${soon.content}". Suggest the user reach out before it (good luck / have fun / safe travels).` });
    } else {
      // A real reason to get together soon (they're visiting / their team plays) beats a plain check-in
      const notes = await listNotes(c.id, 25);
      const idea = await planIdea(c, notes, prefs, today, { web: "cached" }).catch(() => null);
      if (idea?.meet && !["casual", "event", "web", "show", "movie"].includes(idea.kind) && !askedPlans.has(`asked_plan:${idea.key}`) && plansLeft > 0) {
        scored.push({ contact: c, score: 850 + Math.min(40, since / goal), kind: "plan", plan: idea,
          reason: `MAKE A PLAN: ${idea.context}\nNudge the user to invite ${c.name.split(/\s+/)[0]} — lead with the plan (who, what, when), e.g. "${idea.headline}". End by offering the ready-made text in the chat.` });
      } else if (since >= goal) {
        const base = `${since} days since they were in touch (the user's goal: every ${goal} days). Find the best opening in what you know about ${first(c)}`;
        const hangout = idea?.kind === "casual" ? ` A good way to connect, if it fits them: ${idea.context.replace(/^Nothing special is coming up, so suggest a simple, low-key way to get together: /, "")}` : "";
        scored.push({ contact: c, score: since / goal, kind: "regular", plan: idea ?? undefined, reason: base + hangout });
      }
    }
  }
  scored.sort((a, b) => b.score - a.score);

  const max = opts.max ?? prefs.nudges_per_day;
  const picked: Chosen[] = [];
  for (const s of scored) {
    if (picked.length >= max) break;
    const last = (await listMessages(s.contact.id, 1))[0];
    if (last?.role === "assistant" && daysSince(last.created_at, now)! < 3) continue; // unanswered question waiting
    const ids = memberships.get(s.contact.id) ?? [];
    if (s.kind === "plan") { if (plansLeft <= 0) continue; plansLeft--; }
    if (s.kind === "regular" && !opts.ignoreQuotas) {
      // Needs room in at least one of their groups' weekly numbers
      const open = ids.length ? ids.some((id) => (remaining.get(id) ?? 0) > 0) : ungroupedLeft > 0;
      if (!open) continue;
    }
    if (ids.length) for (const id of ids) remaining.set(id, (remaining.get(id) ?? 0) - 1);
    else ungroupedLeft--;
    picked.push(s);
  }
  return picked;
}

const trim = (t: string) => t.replace(/[.!]+$/, "");

/** Used when the AI isn't available — still specific, using what MeRM knows. A tip, never a request for news. */
function templateNudge(p: Chosen, notes: Note[]): string {
  const c = p.contact, n = first(c);
  if (p.kind === "birthday") {
    if (p.reason === "birthday is TODAY") return `It's ${n}'s birthday today.`;
    if (p.reason === "birthday tomorrow") return `${n}'s birthday is tomorrow.`;
    return `${n}'s birthday is ${p.reason.replace(/^birthday in (\d+ days) \((.+?)\).*$/, "on $2 (in $1)")}. Good time to plan something.`;
  }
  if (p.kind === "after" && p.event) return `${n}: “${trim(p.event.content)}” was ${p.event.when}. Good time to ask how it went.`;
  if (p.kind === "before" && p.event) return `Heads-up: ${n} — “${trim(p.event.content)}” ${p.event.when}. A quick text before would land well.`;
  if (p.plan && (p.kind === "plan" || p.plan.kind === "casual")) return `${trim(p.plan.headline).replace(/\?$/, "")}. Your invite to ${n} is ready.`;
  const latest = notes.find((x) => x.kind !== "reminder");
  if (latest) return `Good time to reach out to ${n}. Last you heard: “${trim(latest.content)}”.`;
  return `It's been a while since you and ${n} talked.`;
}
/** The matching ready-to-send text when there's no AI. */
function templateDraft(p: Chosen): string {
  const n = first(p.contact);
  if (p.kind === "birthday") return p.reason === "birthday is TODAY" ? `Happy birthday ${n}!!` : "";
  if (p.kind === "after") return `Hey ${n}, how'd it go?`;
  if (p.kind === "before") return `Good luck ${p.event?.when === "today" ? "today" : p.event?.when ?? ""}, thinking of you`.replace(/\s+,/, ",");
  if (p.plan?.invite) return p.plan.invite[0].toUpperCase() + p.plan.invite.slice(1);
  return `${n}! It's been too long, how are things?`;
}

/** Writes and saves the check-in messages for the picked people. Returns them. */
async function createCheckins(picked: Chosen[], groups: Group[], memberships: Map<number, number[]>, today: string) {
  const out: { contact: Contact; message: string }[] = [];
  const style = picked.length && hasAI() ? await learnWritingStyle() : undefined;
  for (const p of picked) {
    const ids = memberships.get(p.contact.id) ?? [];
    // Only what still matters today, plus the event this check-in is about
    const all = await listNotes(p.contact.id, 40);
    const live = current(await withAbout(p.contact), all, today);
    const notes = all.filter((n) => live.notes.includes(n) || n.id === p.noteId).slice(0, 15);
    let message = "", draft = "";
    if (hasAI()) {
      try {
        const input = { contact: live.c, notes, style, reason: p.reason, groups: groups.filter((g) => ids.includes(g.id)).map((g) => g.name), cadence: goalOf(p.contact) };
        // Two tries: the quality gate in writeNudge rejects vague or nameless messages
        for (let i = 0; i < 2 && !message; i++) {
          try {
            const w = await writeNudge(input, today);
            // Never bring up something that's over, unless this check-in is about an event (then its date was checked)
            if (!p.event && (live.isStale(w.message) || live.isStale(w.draft))) throw new Error(`Brings up something that's over: ${w.message}`);
            ({ message, draft } = w);
          } catch (err) {
            console.error("AI check-in rejected/failed", err);
          }
        }
      } catch (err) {
        console.error("AI check-in failed, using a template", err);
      }
    }
    if (!message) { message = templateNudge(p, notes); draft = templateDraft(p); }
    await addMessage(p.contact.id, "assistant", message, false, "checkin");
    if (draft) await addMessage(p.contact.id, "assistant", draft, true, `draft:${p.contact.id}`); // Send is one tap away
    if (p.noteId) await setSetting(`asked_note:${p.noteId}`, today); // ask about each event only once
    if (p.kind === "plan" && p.plan) await setSetting(`asked_plan:${p.plan.key}`, today); // each plan idea once
    out.push({ contact: p.contact, message });
  }
  return out;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Creates the bot's check-in messages, at most once per "nudge_interval_days" (Settings → Check-ins and notifications).
 * Runs when the app opens and from the hourly scheduled job. Returns how many were created.
 */
export async function runDailyNudges(force = false): Promise<number> {
  const prefs = await getPrefs();
  const today = localNow(prefs.timezone).date;
  if (!force) {
    if (!prefs.nudges_enabled) return 0;
    if (availabilityOn(prefs, today) === 0) return 0; // marked "Busy" today in Settings → Your schedule
    const last = await getSetting("last_nudge_date");
    if (last && daysBetween(last, today) < prefs.nudge_interval_days) return 0;
  }
  await setSetting("last_nudge_date", today);

  const [contacts, groups, memberships] = await Promise.all([listContacts(), listGroups(), contactGroupMap()]);
  const picked = await pickPeople(contacts, prefs, groups, memberships, today);
  return (await createCheckins(picked, groups, memberships, today)).length;
}

/**
 * "Send me a sample check-in" (Settings → Check-ins and notifications, or the `send_sample_push` flag picked up by the hourly job):
 * writes ONE real check-in for the best person right now (ignoring weekly numbers), saves it in their chat and
 * pushes it to every device.
 */
export async function sendSampleCheckin() {
  const prefs = await getPrefs();
  const today = localNow(prefs.timezone).date;
  const [contacts, groups, memberships] = await Promise.all([listContacts(), listGroups(), contactGroupMap()]);
  let picked = await pickPeople(contacts, prefs, groups, memberships, today, { ignoreQuotas: true, max: 1 });
  if (!picked.length) {
    // Everyone was asked about recently — use whoever you've gone longest without an update on
    const c = contacts.filter((x) => !x.no_checkins).sort((a, b) => (a.last_contacted_at ?? "").localeCompare(b.last_contacted_at ?? ""))[0];
    if (!c) return { sent: 0, failed: 0, name: null, message: null };
    picked = [{ contact: c, score: 0, kind: "regular", reason: `no update logged in ${daysSince(c.last_contacted_at ?? c.created_at) ?? 0} days` }];
  }
  const [made] = await createCheckins(picked, groups, memberships, today);
  const push = checkinPush(made.contact, made.message);
  const result = await sendToAll({ ...push, url: "/", tag: `sample-${Date.now()}` });
  return { ...result, name: made.contact.name, message: made.message };
}

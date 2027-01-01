import type { APIRoute } from "astro";
import {
  activityCounts,
  contactGroupMap,
  daysSince,
  daysUntilBirthday,
  listContacts,
  listGroups,
  listThreads,
  staleness,
  upcomingEvents,
} from "../../lib/db";
import { cachedSummaries } from "../../lib/summaries";
import { aiProvider, hasAI } from "../../lib/ai";
import { json } from "../../lib/http";
import { ringStatus } from "../../lib/rings";
import { getSetting } from "../../lib/db";

const ACTIVITY_WINDOW_DAYS = 90;

/** Everything the home screen needs: groups, people on the circle, and the conversation list. */
export const GET: APIRoute = async () => {
  const since = new Date(Date.now() - ACTIVITY_WINDOW_DAYS * 86_400_000).toISOString();
  const today = new Date().toISOString().slice(0, 10);
  const [contacts, threads, groups, memberships, activity, summaries, upcoming] = await Promise.all([
    listContacts(),
    listThreads(),
    listGroups(),
    contactGroupMap(),
    activityCounts(since),
    cachedSummaries(),
    upcomingEvents(today),
  ]);
  const homeCity = (await getSetting("home_city")) ?? "";
  const tutorialDone = !!(await getSetting("tutorial_done"));
  const rings = await ringStatus().catch((err) => { console.error("ringStatus failed", err); return []; });
  return json({
    rings, // goal rings around the circle (rings.ts)
    tutorialDone, // first-use tutorial seen (once per account)
    homeCity, // the owner's city (Settings → Your schedule); new people default to it
    aiEnabled: hasAI(),
    aiProvider: await aiProvider(),
    groups,
    contacts: contacts.map((c) => {
      const group_ids = memberships.get(c.id) ?? [];
      return {
        ...c,
        group_ids,
        staleness: staleness(c, c.follow_up_goal),
        days_until_birthday: daysUntilBirthday(c.birthday),
        days_since_contact: daysSince(c.last_contacted_at),
        // Days since the last update (or since they were added) — drives how far from "Me" they sit.
        days_apart: daysSince(c.last_contacted_at ?? c.created_at) ?? 0,
        // Notes saved in the last 90 days — "how much is going on in their life" → bubble size.
        activity: activity.get(c.id) ?? 0,
        // Conversation-list preview: AI one-liner of what's going on + their soonest upcoming plan
        summary: summaries.text.get(c.id) ?? null,
        summary_stale: summaries.stale.has(c.id),
        upcoming: upcoming.get(c.id) ?? null,
      };
    }),
    threads,
  });
};

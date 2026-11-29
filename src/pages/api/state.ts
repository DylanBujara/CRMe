import type { APIRoute } from "astro";
import {
  activityCounts,
  cadenceFor,
  contactGroupMap,
  daysSince,
  daysUntilBirthday,
  listContacts,
  listGroups,
  listThreads,
  staleness,
} from "../../lib/db";
import { aiProvider, hasAI } from "../../lib/ai";
import { json } from "../../lib/http";

const ACTIVITY_WINDOW_DAYS = 90;

/** Everything the home screen needs: groups, people on the circle, and the conversation list. */
export const GET: APIRoute = async () => {
  const since = new Date(Date.now() - ACTIVITY_WINDOW_DAYS * 86_400_000).toISOString();
  const [contacts, threads, groups, memberships, activity] = await Promise.all([
    listContacts(),
    listThreads(),
    listGroups(),
    contactGroupMap(),
    activityCounts(since),
  ]);
  return json({
    aiEnabled: hasAI(),
    aiProvider: aiProvider(),
    groups,
    contacts: contacts.map((c) => {
      const group_ids = memberships.get(c.id) ?? [];
      return {
        ...c,
        group_ids,
        staleness: staleness(c, cadenceFor(group_ids, groups)),
        days_until_birthday: daysUntilBirthday(c.birthday),
        days_since_contact: daysSince(c.last_contacted_at),
        // Days since the last update (or since they were added) — drives how far from "Me" they sit.
        days_apart: daysSince(c.last_contacted_at ?? c.created_at) ?? 0,
        // Notes saved in the last 90 days — "how much is going on in their life" → bubble size.
        activity: activity.get(c.id) ?? 0,
      };
    }),
    threads,
  });
};

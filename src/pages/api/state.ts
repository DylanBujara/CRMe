import type { APIRoute } from "astro";
import { daysSince, daysUntilBirthday, listContacts, listThreads, staleness } from "../../lib/db";
import { aiProvider, hasAI } from "../../lib/ai";
import { cadences, getPrefs } from "../../lib/prefs";
import { json } from "../../lib/http";

/** Everything the home screen needs: people on the circle + the conversation list. */
export const GET: APIRoute = async () => {
  const [contacts, threads, prefs] = await Promise.all([listContacts(), listThreads(), getPrefs()]);
  const cadence = cadences(prefs);
  return json({
    aiEnabled: hasAI(),
    aiProvider: aiProvider(),
    contacts: contacts.map((c) => ({
      ...c,
      staleness: staleness(c, cadence),
      days_until_birthday: daysUntilBirthday(c.birthday),
      days_since_contact: daysSince(c.last_contacted_at),
      // 0 = just caught up … 1 = at the catch-up goal … 2+ = long overdue. Drives how far from "Me" they sit.
      distance: Math.min(2, (daysSince(c.last_contacted_at ?? c.created_at) ?? 0) / cadence[c.ring]),
    })),
    threads,
  });
};

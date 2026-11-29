import type { APIRoute } from "astro";
import { daysSince, daysUntilBirthday, listContacts, listThreads, staleness } from "../../lib/db";
import { hasAI } from "../../lib/ai";
import { json } from "../../lib/http";

/** Everything the home screen needs: people on the circle + the conversation list. */
export const GET: APIRoute = async () => {
  const [contacts, threads] = await Promise.all([listContacts(), listThreads()]);
  return json({
    aiEnabled: hasAI(),
    contacts: contacts.map((c) => ({
      ...c,
      staleness: staleness(c),
      days_until_birthday: daysUntilBirthday(c.birthday),
      days_since_contact: daysSince(c.last_contacted_at),
    })),
    threads,
  });
};

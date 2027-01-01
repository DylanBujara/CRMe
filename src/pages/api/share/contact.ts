import type { APIRoute } from "astro";
import { findGroupByName } from "../../../lib/db";
import { importContacts, type IncomingContact } from "../../../lib/importer";
import { userForKey } from "../../../lib/share";
import { asUser } from "../../../lib/user";
import { parseVCards } from "../../../lib/vcard";

const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

/**
 * Receives contacts from the iPhone Shortcut "Add to MeRM" (POST /api/share/contact?key=…).
 * Accepts a raw .vcf contact card (what Shortcuts sends for "Shortcut Input"), a multipart form with
 * .vcf files, or JSON { name, phone, email, birthday }. Replies with a short sentence the Shortcut shows.
 * Public route (no login cookie in Shortcuts) — protected by the private share key instead.
 */
export const POST: APIRoute = async ({ request, url }) => {
  const user = await userForKey("share_key", url.searchParams.get("key"));
  if (!user) {
    return text("This Add to MeRM shortcut isn't connected. In MeRM open Settings → Your account → Add from iPhone Contacts and copy the new link.", 401);
  }
  return asUser(user, () => receive(request));
};

async function receive(request: Request): Promise<Response> {
  const type = request.headers.get("content-type") ?? "";
  let people: IncomingContact[] = [];
  try {
    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      for (const v of form.values()) {
        const raw = typeof v === "string" ? v : await (v as File).text();
        people.push(...parseVCards(raw));
      }
    } else {
      const raw = await request.text();
      if (raw.trim().startsWith("{") || raw.trim().startsWith("[")) {
        const data = JSON.parse(raw);
        people = (Array.isArray(data) ? data : [data]).map((d) => ({ name: d.name, phone: d.phone, email: d.email, birthday: d.birthday }));
      } else people = parseVCards(raw);
    }
  } catch {
    return text("Sorry — MeRM couldn't read that contact.", 400);
  }
  if (!people.length) return text("No contact found. Share a contact from the Contacts app.", 400);

  const friends = await findGroupByName("Friends");
  const { added, updated, unchanged } = await importContacts(people, friends?.id);
  const parts: string[] = [];
  if (added.length) parts.push(`✅ Added ${added.join(", ")} to MeRM${friends ? " (Friends)" : ""}.`);
  if (updated.length) parts.push(`📝 Updated ${updated.join(", ")}.`);
  if (unchanged.length) parts.push(`👍 ${unchanged.join(", ")} ${unchanged.length === 1 ? "is" : "are"} already in MeRM.`);
  return text(parts.join(" "));
}

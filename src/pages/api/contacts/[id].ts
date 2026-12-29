import type { APIRoute } from "astro";
import { deleteContact, getContact, getContactGroupIds, listNotes, setContactGroups, setNoCheckins, updateContact } from "../../../lib/db";
import { getAbout } from "../../../lib/summaries";
import { ABOUT_TOPICS } from "../../../lib/ai";
import { json } from "../../../lib/http";

export const GET: APIRoute = async ({ params }) => {
  const id = Number(params.id);
  const contact = await getContact(id);
  if (!contact) return json({ error: "Not found" }, 404);
  const about = await getAbout(id);
  return json({
    contact: { ...contact, group_ids: await getContactGroupIds(id) },
    notes: await listNotes(id),
    about: ABOUT_TOPICS.filter((t) => about?.[t.key]).map((t) => ({ label: t.label, text: about![t.key] })), // what MeRM has learned
  });
};

export const PUT: APIRoute = async ({ params, request }) => {
  const id = Number(params.id);
  const body = (await request.json()) as Record<string, unknown>;
  await updateContact(id, body as never);
  // "No Check-Ins" column: dropped in / taken out. Picking a goal on the chat's wheel also takes them out.
  const c = await getContact(id);
  if (!c) return json({ error: "Not found" }, 404);
  if (typeof body.no_checkins === "boolean") await setNoCheckins(c, body.no_checkins);
  else if (Number(body.follow_up_goal) >= 1) await setNoCheckins(c, false);
  if (Array.isArray(body.group_ids)) await setContactGroups(id, body.group_ids as number[]);
  return json({ contact: await getContact(id) });
};

export const DELETE: APIRoute = async ({ params }) => {
  await deleteContact(Number(params.id));
  return json({ ok: true });
};
